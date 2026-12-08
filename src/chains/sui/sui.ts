import fse from 'fs-extra';
import path from 'path';

import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, normalizeStructTag } from '@mysten/sui/utils';

import { balanceResponse, WalletTokenBalance } from '../wallet-balances';
import { BalanceResponseType, TransactionStatusCode } from '../../schemas/chain-schema';
import { ConfigManagerCertPassphrase } from '../../services/config-manager-cert-passphrase';
import { encryptSecret, decryptSecret, isLegacyKeystore } from '../../services/secure-keystore';
import { logger } from '../../services/logger';

import { getNetworkConfig, SuiNetworkConfig, suiNetworks } from './sui.config';

export interface SuiTokenInfo {
  chainId: number;
  address: string;
  name: string;
  symbol: string;
  decimals: number;
}

/** 1 SUI = 1_000_000_000 MIST. */
export const MIST_PER_SUI = 1_000_000_000n;

const FULL_INCLUDE = {
  effects: true,
  balanceChanges: true,
  events: true,
  objectTypes: true,
  transaction: true,
} as const;

/**
 * Sui chain adapter for Hummingbot Gateway.
 *
 * Sui has no JSON-RPC on public full nodes (removed 2026), so this adapter is built on
 * `@mysten/sui` v3 GraphQL (reads) and gRPC (reads + writes). The chain's object model also
 * differs from EVM/Solana in ways that shape every method here:
 *
 *  - a balance is the sum of many `Coin<T>` objects, not one account field
 *  - there is no allowance/approve concept, so no approve route is registered
 *  - an address is Ed25519 + Blake2b, unlike Solana's Base58 derivation
 *  - a transaction is identified by a `digest`, not a `signature`
 */
export class Sui {
  private static _instances: Record<string, Sui> = {};

  public network: string;
  public config: SuiNetworkConfig;
  public graphql: SuiGraphQLClient;
  public grpc: SuiGrpcClient;
  public nativeTokenSymbol = 'SUI';

  private tokenCache: SuiTokenInfo[] | null = null;

  private constructor(network: string) {
    if (!(suiNetworks as readonly string[]).includes(network)) {
      throw new Error(`Unsupported Sui network: ${network}`);
    }
    this.network = network;
    this.config = getNetworkConfig(network);
    const typedNetwork = network as 'mainnet' | 'testnet' | 'devnet';
    this.graphql = new SuiGraphQLClient({ network: typedNetwork, url: this.config.graphqlUrl });
    this.grpc = new SuiGrpcClient({ network: typedNetwork, baseUrl: this.config.grpcUrl });
  }

  public static getInstance(network: string): Sui {
    if (!Sui._instances[network]) {
      Sui._instances[network] = new Sui(network);
    }
    return Sui._instances[network];
  }

  // ---------------------------------------------------------------- address

  public static validateAddress(address: string): string {
    if (!/^0x[0-9a-fA-F]{1,64}$/.test(address)) {
      throw new Error(`Invalid Sui address: ${address}`);
    }
    // Sui canonical form pads to 32 bytes.
    return normalizeStructTag(`${address}::x::X`).split('::')[0];
  }

  // ---------------------------------------------------------------- wallet

  public getKeypairFromPrivateKey(privateKey: string): Ed25519Keypair {
    return Ed25519Keypair.fromSecretKey(privateKey);
  }

  public async getWallet(address: string): Promise<Ed25519Keypair> {
    const safePath = path.join('./conf/wallets/sui', `${Sui.validateAddress(address)}.json`);
    if (!(await fse.pathExists(safePath))) {
      throw new Error(`No Sui wallet found for address ${address}`);
    }
    const walletKey = ConfigManagerCertPassphrase.readWalletKey();
    if (!walletKey) {
      throw new Error('missing wallet encryption key');
    }
    const encrypted = await fse.readFile(safePath, 'utf8');
    const decrypted = await this.decrypt(encrypted, walletKey);
    return this.getKeypairFromPrivateKey(decrypted);
  }

  public async encrypt(secret: string, password: string): Promise<string> {
    return encryptSecret(secret, password);
  }

  public async decrypt(encryptedSecret: string, password: string): Promise<string> {
    return decryptSecret(encryptedSecret, password);
  }

  /** True when the keystore entry was written by an older Gateway and needs re-encrypting. */
  public isLegacyKeystore(payload: string): boolean {
    return isLegacyKeystore(payload);
  }

  // ---------------------------------------------------------------- tokens

  public async getTokenList(): Promise<SuiTokenInfo[]> {
    if (this.tokenCache) return this.tokenCache;
    const file = path.join(`./conf/tokens/sui/${this.network}.json`);
    try {
      const raw = await fse.readJson(file);
      this.tokenCache = Array.isArray(raw) ? raw : [];
    } catch (error: any) {
      logger.warn(`Sui token list unavailable for ${this.network}: ${error.message}`);
      this.tokenCache = [];
    }
    return this.tokenCache;
  }

  public async getToken(addressOrSymbol: string): Promise<SuiTokenInfo | null> {
    const list = await this.getTokenList();
    const needle = addressOrSymbol.toLowerCase();
    return (
      list.find((token) => token.address.toLowerCase() === needle) ??
      list.find((token) => token.symbol.toLowerCase() === needle) ??
      null
    );
  }

  // ---------------------------------------------------------------- reads

  public async getBalances(address: string, tokens?: string[]): Promise<BalanceResponseType> {
    return balanceResponse(await this.getTokenBalances(address, tokens));
  }

  /**
   * Sui balances are the sum of every `Coin<T>` object owned by the address. The GraphQL
   * `balance { totalBalance }` aggregate does that work server-side, which is why this is a
   * single query per token rather than an object walk.
   */
  public async getTokenBalances(address: string, tokens?: string[]): Promise<WalletTokenBalance[]> {
    const owner = Sui.validateAddress(address);
    const all = await this.getTokenList();
    const requested = tokens?.length ? all.filter((t) => tokens.includes(t.address) || tokens.includes(t.symbol)) : all;

    const query = `
      query Balances($owner: SuiAddress!) {
        address(address: $owner) {
          balances(first: 50) {
            nodes { coinType { repr } totalBalance }
          }
        }
      }
    `;
    const types = requested.map((t) => normalizeStructTag(t.address));
    const response = await this.graphql.query<any>({ query, variables: { owner } });
    if (response.errors?.length) {
      throw new Error(`Sui balance query failed: ${JSON.stringify(response.errors)}`);
    }
    const nodes: Array<{ coinType: { repr: string }; totalBalance: string }> =
      response.data?.address?.balances?.nodes ?? [];
    const byType = new Map(nodes.map((node) => [normalizeStructTag(node.coinType.repr), node.totalBalance]));

    return requested.map((token) => {
      const raw = byType.get(normalizeStructTag(token.address)) ?? '0';
      return {
        key: token.symbol,
        symbol: token.symbol,
        address: token.address,
        balance: Number(BigInt(raw)) / 10 ** token.decimals,
      };
    });
  }

  /** Native SUI balance in whole units, backed by the same `Coin<T>` aggregate. */
  public async getSuiBalance(address: string): Promise<number> {
    const entries = await this.getTokenBalances(address, ['SUI']);
    return entries[0]?.balance ?? 0;
  }

  public async getStatus(): Promise<{
    chain: string;
    network: string;
    rpcUrl: string;
    rpcProvider: string;
    currentBlockNumber: number;
    nativeCurrency: string;
    swapProvider: string;
  }> {
    return {
      chain: 'sui',
      network: this.network,
      rpcUrl: this.config.graphqlUrl,
      rpcProvider: 'sui-graphql',
      currentBlockNumber: await this.getCurrentBlockNumber(),
      nativeCurrency: this.nativeTokenSymbol,
      swapProvider: 'cetus',
    };
  }

  /**
   * Latest checkpoint height. The gRPC client in `@mysten/sui` 1.x exposes checkpoints only
   * through the low-level state service, so this reads the GraphQL `checkpoints` connection.
   */
  public async getCurrentBlockNumber(): Promise<number> {
    const response = await this.graphql.query<any>({
      query: `query Height { checkpoints(last: 1) { nodes { sequenceNumber } } }`,
    } as any);
    if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
    const node = response.data?.checkpoints?.nodes?.[0];
    return Number(node?.sequenceNumber ?? 0);
  }

  public async getReferenceGasPrice(): Promise<bigint> {
    const result = await this.grpc.core.getReferenceGasPrice();
    return BigInt((result as any).referenceGasPrice ?? result);
  }

  /** Gas budget for a simple transfer-sized operation, expressed in SUI. */
  public async estimateGas(): Promise<{
    feePerComputeUnit: number;
    denomination: string;
    computeUnits: number;
    feeAsset: string;
    fee: number;
    timestamp: number;
  }> {
    const gasPrice = await this.getReferenceGasPrice();
    const computeUnits = 10_000_000;
    const budgetMist = gasPrice * BigInt(computeUnits);
    return {
      feePerComputeUnit: Number(gasPrice),
      denomination: 'MIST',
      computeUnits,
      feeAsset: this.nativeTokenSymbol,
      fee: Number(budgetMist) / Number(MIST_PER_SUI),
      timestamp: Date.now(),
    };
  }

  // ---------------------------------------------------------------- tx

  /** Pick the largest owned SUI coin to pay for gas. */
  public async getGasCoinRef(
    address: string,
    minBalance = 0n,
  ): Promise<{ objectId: string; version: string; digest: string }> {
    const owner = Sui.validateAddress(address);
    const response = await this.graphql.query<any>({
      query: `
        query GasCoin($owner: SuiAddress!, $type: String!) {
          objects(first: 20, filter: { owner: $owner, type: $type }) {
            nodes {
              address
              version
              digest
              asMoveObject { contents { json } }
            }
          }
        }
      `,
      variables: {
        owner,
        type: '0x0000000000000000000000000000000000000000000000000000000000000002::coin::Coin<0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI>',
      },
    });
    if (response.errors?.length) throw new Error(JSON.stringify(response.errors));
    const nodes: Array<any> = response.data?.objects?.nodes ?? [];
    const coins = nodes
      .map((node) => ({
        objectId: node.address as string,
        version: String(node.version),
        digest: node.digest as string,
        balance: BigInt(String(node.asMoveObject?.contents?.json?.balance ?? '0')),
      }))
      .filter((coin) => coin.balance >= minBalance)
      .sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
    const coin = coins[0];
    if (!coin) throw new Error(`No SUI gas coin with at least ${minBalance} MIST for ${owner}`);
    return { objectId: coin.objectId, version: coin.version, digest: coin.digest };
  }

  /**
   * Resolve gas and serialize a PTB to BCS bytes without a client-side resolver.
   * The 1.45.2 gRPC client cannot resolve object ids, so every object input must already be
   * an explicit ref; this method only fills sender, gas price/budget/payment.
   */
  private async prepareTransaction(tx: Transaction, address: string, minGasBalance = 0n): Promise<Uint8Array> {
    const sender = Sui.validateAddress(address);
    tx.setSender(sender);
    tx.setGasPrice(await this.getReferenceGasPrice());
    // Keep the explicit budget below the test wallet's SUI balance; the node treats this as
    // a cap, not a spend, and the actual gas used is returned in effects.gasUsed.
    tx.setGasBudget(30_000_000n);
    tx.setGasPayment([await this.getGasCoinRef(sender, minGasBalance)]);
    return tx.build();
  }

  /**
   * Simulate, sign and submit a PTB with the local (encrypted) wallet. The response's
   * transaction identifier is a Sui `digest`; it is returned as `signature` so the shared
   * Gateway/Hummingbot order tracking can consume it unchanged.
   */
  public async sendAndConfirmTransactionForWallet(
    tx: Transaction,
    address: string,
  ): Promise<{ signature: string; fee: number }> {
    const keypair = await this.getWallet(address);
    const bytes = await this.prepareTransaction(tx, address);
    const { signature } = await keypair.signTransaction(bytes);
    // No read mask: the node's field-mask validation is stricter than the SDK's generated
    // types (it rejects `transaction.transaction`), and the full response is what we need
    // anyway (digest + effects + events + balance changes).
    const result: any = await this.grpc.transactionExecutionService.executeTransaction({
      transaction: { bcs: { value: bytes } },
      signatures: [
        {
          bcs: { value: fromBase64(signature) },
          signature: { oneofKind: undefined },
        },
      ],
    });
    const transaction = result.response?.transaction;
    if (!transaction) {
      throw new Error(`Sui execution returned no transaction: ${JSON.stringify(result).slice(0, 400)}`);
    }
    if (transaction.effects?.status?.success !== true) {
      throw new Error(
        `Sui transaction failed: ${JSON.stringify(
          transaction.effects?.status?.error ?? transaction.effects?.status ?? 'unknown error',
          (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
        )}`,
      );
    }
    const digest = transaction.digest ?? transaction.transaction?.digest ?? transaction.effects?.transactionDigest;
    const gasUsed = transaction.effects?.gasUsed;
    const computation = BigInt(gasUsed?.computationCost ?? 0);
    const storage = BigInt(gasUsed?.storageCost ?? 0);
    const rebate = BigInt(gasUsed?.storageRebate ?? 0);
    const feeMist = computation + storage - rebate;
    return { signature: String(digest), fee: Number(feeMist) / Number(MIST_PER_SUI) };
  }

  /** Simulation only — used by pre-flight checks that must not touch the chain. */
  public async simulateTransaction(tx: Transaction, sender: string): Promise<any> {
    if (!sender) throw new Error('sender is required for Sui simulation');
    const bytes = await this.prepareTransaction(tx, sender);
    const result: any = await this.grpc.transactionExecutionService.simulateTransaction({
      transaction: { bcs: { value: bytes } },
      readMask: {
        paths: [
          'transaction.digest',
          'transaction.transaction',
          'transaction.effects',
          'transaction.events',
          'transaction.signatures',
          'transaction.balance_changes',
        ],
      },
    });
    const transaction = result.response?.transaction;
    if (!transaction) {
      throw new Error(`Sui simulation returned no transaction: ${JSON.stringify(result).slice(0, 400)}`);
    }
    if (transaction.effects?.status?.success !== true) {
      throw new Error(
        `Sui simulation failed: ${JSON.stringify(
          transaction.effects?.status?.error ?? transaction.effects?.status ?? 'unknown error',
          (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
        )}`,
      );
    }
    return transaction;
  }

  public async getTransaction(digest: string): Promise<any | null> {
    try {
      const result: any = await this.grpc.ledgerService.getTransaction({
        digest,
        readMask: {
          paths: ['digest', 'transaction', 'effects', 'events', 'checkpoint', 'signatures', 'balance_changes'],
        },
      });
      return result.response?.transaction ?? null;
    } catch {
      return null;
    }
  }

  public getTransactionStatusCode(txData: any | null): TransactionStatusCode {
    if (!txData) return TransactionStatusCode.NOT_FOUND;
    if (txData.effects?.status?.success === true) return TransactionStatusCode.CONFIRMED;
    return TransactionStatusCode.FAILED;
  }

  public async close() {
    /* gRPC/GraphQL clients are stateless over HTTP; nothing to release. */
  }
}
