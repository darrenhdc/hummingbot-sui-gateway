import { Transaction } from '@mysten/sui/transactions';

import { Sui } from '../../../chains/sui/sui';
import { httpErrors } from '../../../services/error-handler';
import { Cetus } from '../cetus';
import { CetusConfigDefaults } from '../cetus.config';
import { getSharedObjectRef } from '../core/refs';
import type { NetworkConfig, OwnedPosition, PoolSnapshot, SuiSharedRef } from '../core/types';

/** Resolve the shared Cetus global config and vault refs for PTB inputs. */
export async function getCetusSharedRefs(cetus: Cetus): Promise<{
  globalConfig: SuiSharedRef;
  globalVault: SuiSharedRef;
}> {
  const [globalConfig, globalVault] = await Promise.all([
    getSharedObjectRef(cetus.sui.graphql, cetus.core.clmmPool.globalConfigId, true),
    getSharedObjectRef(cetus.sui.graphql, cetus.core.clmmPool.globalVaultId, true),
  ]);
  return { globalConfig, globalVault };
}

/** Human units -> on-chain integer units for a coin with `decimals` decimal places. */
export function toRawAmount(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount < 0) throw httpErrors.badRequest(`Invalid amount: ${amount}`);
  return BigInt(Math.round(amount * 10 ** decimals));
}

export function fromRawAmount(raw: bigint | string | number, decimals: number): number {
  return Number(BigInt(raw)) / 10 ** decimals;
}

export async function resolveCetus(network: string): Promise<Cetus> {
  try {
    return Cetus.getInstance(network);
  } catch (error: any) {
    throw httpErrors.badRequest(error.message);
  }
}

export function assertPoolAllowed(cetus: Cetus, poolAddress: string): string {
  const normalized = Cetus.normalizeObjectId(poolAddress);
  if (!cetus.isPoolAllowed(normalized)) {
    throw httpErrors.badRequest(
      `Pool ${normalized} is not whitelisted for cetus/${cetus.network}. ` +
        `Configured: ${CetusConfigDefaults.networks[cetus.network]?.allowedPools.join(', ') ?? '(none)'}`,
    );
  }
  return normalized;
}

export async function readPoolSnapshot(cetus: Cetus, poolAddress: string): Promise<PoolSnapshot> {
  const normalized = assertPoolAllowed(cetus, poolAddress);
  try {
    return await cetus.getPoolSnapshot(normalized);
  } catch (error: any) {
    throw httpErrors.notFound(`Pool not found for address: ${normalized} (${error.message})`);
  }
}

export async function readPosition(cetus: Cetus, positionAddress: string): Promise<OwnedPosition> {
  let position: OwnedPosition | null = null;
  try {
    position = await cetus.getPosition(positionAddress);
  } catch (error: any) {
    throw httpErrors.notFound(`Position not found: ${positionAddress} (${error.message})`);
  }
  if (!position) throw httpErrors.notFound(`Position not found: ${positionAddress}`);
  return position;
}

/**
 * Read the raw `liquidity` field off a Position object. Cetus stores it as a u128 whose JSON
 * form can be a decimal string or `{ bits: "..." }` depending on the GraphQL encoder.
 */
export function positionLiquidity(position: OwnedPosition): bigint {
  const raw = (position.fields as any)?.liquidity;
  if (raw === undefined || raw === null) return 0n;
  if (typeof raw === 'string' || typeof raw === 'number') return BigInt(raw);
  if (typeof raw === 'object' && raw.bits !== undefined) return BigInt(raw.bits);
  return BigInt(String(raw));
}

/** Coin decimals for a Cetus pool side, resolved from the chain token list. */
export async function coinDecimals(sui: Sui, coinType: string): Promise<number> {
  const token = await sui.getToken(coinType);
  return token?.decimals ?? 9;
}

export interface SubmitResult {
  signature: string;
  status: number;
  fee: number;
}

/**
 * Simulate + sign + submit. Sui identifies a transaction by `digest`; it is surfaced as
 * `signature` so Hummingbot's shared order tracking consumes it unchanged.
 */
export async function submitTransaction(cetus: Cetus, tx: Transaction, walletAddress: string): Promise<SubmitResult> {
  const address = Sui.validateAddress(walletAddress);
  try {
    const { signature, fee } = await cetus.sui.sendAndConfirmTransactionForWallet(tx, address);
    return { signature, status: 1, fee };
  } catch (error: any) {
    throw httpErrors.internalServerError(`Cetus transaction failed: ${error.message}`);
  }
}

export { Cetus, Sui, NetworkConfig };

// ---------------------------------------------------------------------------
// Coin selection
//
// Sui has no account-level balance: a wallet's holding of `Coin<T>` is a set of owned
// objects. Funding a PTB input therefore means merging owned coins and splitting the exact
// amount out of one of them. `tx.gas` is always SUI, so it can only be used when the coin
// being spent is the native gas coin.
// ---------------------------------------------------------------------------

import { normalizeStructTag } from '@mysten/sui/utils';

interface OwnedCoin {
  objectId: string;
  version: string;
  digest: string;
  balance: string;
}

async function queryOwnedCoins(cetus: Cetus, owner: string, coinType: string): Promise<OwnedCoin[]> {
  const query = `
    query Coins($owner: SuiAddress!, $type: String!) {
      objects(first: 50, filter: { owner: $owner, type: $type }) {
        nodes {
          address
          version
          digest
          asMoveObject { contents { json } }
        }
      }
    }
  `;
  const response = await cetus.sui.graphql.query<any>({
    query,
    // The GraphQL filter requires the fully-qualified coin module address; the short
    // `0x2::coin::Coin<...>` form does not match the on-chain object type.
    variables: {
      owner,
      type: `0x0000000000000000000000000000000000000000000000000000000000000002::coin::Coin<${normalizeStructTag(coinType)}>`,
    },
  });
  if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
  const nodes = response.data?.objects?.nodes ?? [];
  return nodes.map((node: any) => ({
    objectId: node.address,
    version: String(node.version),
    digest: node.digest,
    balance: String(node.asMoveObject?.contents?.json?.balance ?? '0'),
  }));
}

/**
 * Return a `TransactionArgument` holding at least `amount` of `coinType`, funded from the
 * wallet's owned coins. Native SUI falls back to the gas coin when no explicit coin object is
 * available, which keeps simple wallets working.
 */
export async function spendCoin(
  cetus: Cetus,
  tx: Transaction,
  owner: string,
  coinType: string,
  amount: bigint,
): Promise<import('@mysten/sui/transactions').TransactionArgument> {
  if (amount < 0n) throw httpErrors.badRequest(`Invalid coin amount: ${amount}`);
  const normalizedType = normalizeStructTag(coinType);
  const isSui = normalizedType === normalizeStructTag('0x2::sui::SUI');

  // Native SUI is paid from the gas coin; using a separate owned coin here would require
  // excluding the gas payment object and complicates gas selection.
  if (isSui) {
    if (amount <= 0n) return tx.gas;
    const [split] = tx.splitCoins(tx.gas, [tx.pure.u64(amount)]);
    return split;
  }

  const coins = await queryOwnedCoins(cetus, owner, normalizedType);
  const usable = coins.filter((coin) => BigInt(coin.balance) > 0n);

  if (usable.length === 0) {
    throw httpErrors.badRequest(`No ${normalizedType} coin objects available to spend`);
  }

  const primary = tx.objectRef({
    objectId: usable[0].objectId,
    version: usable[0].version,
    digest: usable[0].digest,
  });
  if (usable.length > 1) {
    tx.mergeCoins(
      primary,
      usable
        .slice(1)
        .map((coin) => tx.objectRef({ objectId: coin.objectId, version: coin.version, digest: coin.digest })),
    );
  }
  const [split] = tx.splitCoins(primary, [tx.pure.u64(amount)]);
  return split;
}

/** Zero-value `Coin<T>` argument, for changemaker slots that must receive nothing. */
export function zeroCoinArg(tx: Transaction, coinType: string): import('@mysten/sui/transactions').TransactionArgument {
  return tx.moveCall({ target: '0x2::coin::zero', typeArguments: [normalizeStructTag(coinType)] });
}

/**
 * Retry a position-mutating operation when the GraphQL index is behind the chain.
 *
 * Sui GraphQL is eventually consistent: a read issued right after a write can return the
 * pre-write object version, and the node then rejects the next transaction with
 * "object ... is unavailable for consumption, current version: 0x...". The node's error
 * names the authoritative version, so we poll the index until it serves at least that
 * version and only then re-run the operation (which re-reads the position).
 */
export async function withStaleObjectRetry<T>(
  operation: () => Promise<T>,
  options: { cetus?: Cetus; positionAddress?: string; retries?: number } = {},
): Promise<T> {
  const { cetus, positionAddress, retries = 4 } = options;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await operation();
    } catch (error: any) {
      lastError = error;
      // The node URL-encodes the message ("unavailable%20for%20consumption"), so decode
      // it before pattern matching or the stale-read path is never taken.
      let message = String(error?.message ?? '');
      try {
        message = decodeURIComponent(message);
      } catch {
        /* keep the raw message */
      }
      if (attempt === retries || !/unavailable for consumption|current version/i.test(message)) throw error;

      const match = /current version:\s*(0x[0-9a-f]+)/i.exec(message);
      if (match && cetus && positionAddress) {
        await waitForObjectVersion(cetus, positionAddress, BigInt(match[1]), 30_000);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
      }
    }
  }
  throw lastError;
}

/** Poll the eventually-consistent GraphQL index until `objectId` reaches `targetVersion`. */
async function waitForObjectVersion(
  cetus: Cetus,
  objectId: string,
  targetVersion: bigint,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const position = await cetus.getPosition(objectId).catch(() => null);
    if (position && BigInt(position.version) >= targetVersion) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
