import { Transaction } from '@mysten/sui/transactions';

import { OpenPositionResponseType } from '../../../schemas/clmm-schema';
import { httpErrors } from '../../../services/error-handler';
import { CetusConfigDefaults } from '../cetus.config';
import { buildOpenPositionWithLiquidityByFixCoin } from '../core/ptb/position';
import { planTicks, quotePosition } from './quotePosition';
import {
  coinDecimals,
  fromRawAmount,
  getCetusSharedRefs,
  readPoolSnapshot,
  resolveCetus,
  spendCoin,
  submitTransaction,
  toRawAmount,
} from './utils';

/**
 * Pull the created Position object id out of a Sui execution result.
 *
 * The gRPC effects encode `ChangedObject.idOperation` as the numeric enum
 * (`ChangedObject_IdOperation.CREATED = 2`) and `Owner` as `{ kind, address, version }`
 * (`Owner_OwnerKind.ADDRESS = 1`), not the string tags the GraphQL/JSON-RPC schemas use.
 */
function extractCreatedPosition(execution: any, owner: string): string {
  const transaction = execution?.Transaction ?? execution;
  const changed: any[] = transaction?.effects?.changedObjects ?? [];
  const isCreated = (object: any) =>
    object?.idOperation === 2 || object?.idOperation === 'CREATED' || object?.idOperation === 'Created';
  const ownerAddress = (object: any) => object?.outputOwner?.address ?? object?.outputOwner?.AddressOwner;
  const ownerLower = owner.toLowerCase();

  // Prefer an address-owned object whose type is the Cetus Position NFT.
  for (const object of changed) {
    if (!isCreated(object)) continue;
    const type = String(object.objectType ?? '').toLowerCase();
    const address = ownerAddress(object);
    if (type.includes('::position::position') && address?.toLowerCase() === ownerLower) return object.objectId;
  }
  // Then any address-owned created object.
  for (const object of changed) {
    if (!isCreated(object)) continue;
    const address = ownerAddress(object);
    if (address?.toLowerCase() === ownerLower) return object.objectId;
  }
  // Last resort: the first created object.
  for (const object of changed) {
    if (isCreated(object)) return object.objectId;
  }
  return '';
}

export async function openPosition(
  network: string,
  walletAddress: string,
  lowerPrice: number,
  upperPrice: number,
  poolAddress: string,
  baseTokenAmount?: number,
  quoteTokenAmount?: number,
  slippagePct: number = CetusConfigDefaults.slippagePct,
): Promise<OpenPositionResponseType> {
  const cetus = await resolveCetus(network);
  const snapshot = await readPoolSnapshot(cetus, poolAddress);
  const owner = walletAddress;

  const plan = await quotePosition(
    network,
    lowerPrice,
    upperPrice,
    poolAddress,
    baseTokenAmount,
    quoteTokenAmount,
    slippagePct,
  );

  const decimalsA = await coinDecimals(cetus.sui, snapshot.coinTypeA);
  const decimalsB = await coinDecimals(cetus.sui, snapshot.coinTypeB);
  const amountA = toRawAmount(baseTokenAmount ?? plan.baseTokenAmount ?? 0, decimalsA);
  const amountB = toRawAmount(quoteTokenAmount ?? plan.quoteTokenAmount ?? 0, decimalsB);
  const useA = (baseTokenAmount ?? 0) > 0;
  const { lowerTick, upperTick } = planTicks(lowerPrice, upperPrice, decimalsA, decimalsB, snapshot.tickSpacing);
  const liquidity = BigInt(Math.floor(plan.liquidity ?? 0));
  void liquidity;

  const tx = new Transaction();
  const { globalConfig } = await getCetusSharedRefs(cetus);
  const coinA = await spendCoin(cetus, tx, owner, snapshot.coinTypeA, amountA);
  const coinB = await spendCoin(cetus, tx, owner, snapshot.coinTypeB, amountB);

  buildOpenPositionWithLiquidityByFixCoin({
    integrate: cetus.core.integrate,
    globalConfig,
    pool: snapshot,
    tickLower: lowerTick,
    tickUpper: upperTick,
    coinA,
    coinB,
    amountA,
    amountB,
    fixAmountA: useA,
    transaction: tx,
  });

  const { signature, fee } = await submitTransaction(cetus, tx, owner);
  const execution = await cetus.sui.getTransaction(signature);
  const positionAddress = extractCreatedPosition(execution, owner);

  return {
    signature,
    status: 1,
    data: {
      fee,
      poolAddress: snapshot.objectId,
      positionAddress,
      positionRent: 0,
      baseTokenAmountAdded: fromRawAmount(amountA, decimalsA),
      quoteTokenAmountAdded: fromRawAmount(amountB, decimalsB),
    },
  } as OpenPositionResponseType;
}
