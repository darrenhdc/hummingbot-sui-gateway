import { FastifyInstance } from 'fastify';

import { PositionInfo } from '../../../schemas/clmm-schema';
import { httpErrors } from '../../../services/error-handler';
import { getCoinAmountFromLiquidity } from '../core/math/liquidity';
import { tickIndexToSqrtPriceX64 } from '../core/math/sqrt-price';
import { u32ToTick } from '../core/math/tick';
import type { OwnedPosition, PoolSnapshot } from '../core/types';

import { coinDecimals, fromRawAmount, positionLiquidity, readPoolSnapshot, readPosition, resolveCetus } from './utils';
import { poolPrice } from './poolInfo';

/** Convert a Position object's raw Move fields into the shared CLMM PositionInfo shape. */
export async function toPositionInfo(
  position: OwnedPosition,
  snapshot: PoolSnapshot,
  decimalsA: number,
  decimalsB: number,
): Promise<PositionInfo> {
  const fields = position.fields as any;
  const tickLower = u32ToTick(
    BigInt(fields?.tick_lower_index?.bits ?? fields?.tick_lower_index ?? fields?.tick_lower?.bits ?? 0),
  );
  const tickUpper = u32ToTick(
    BigInt(fields?.tick_upper_index?.bits ?? fields?.tick_upper_index ?? fields?.tick_upper?.bits ?? 0),
  );
  const liquidity = positionLiquidity(position);

  const { coinA, coinB } = getCoinAmountFromLiquidity(
    liquidity,
    snapshot.currentSqrtPrice,
    tickIndexToSqrtPriceX64(tickLower),
    tickIndexToSqrtPriceX64(tickUpper),
    true,
  );

  return {
    address: position.objectId,
    poolAddress: snapshot.objectId,
    baseTokenAddress: snapshot.coinTypeA,
    quoteTokenAddress: snapshot.coinTypeB,
    baseTokenAmount: fromRawAmount(coinA, decimalsA),
    quoteTokenAmount: fromRawAmount(coinB, decimalsB),
    baseFeeAmount: fromRawAmount(BigInt(fields?.fee_owned_a?.bits ?? fields?.fee_owned_a ?? 0), decimalsA),
    quoteFeeAmount: fromRawAmount(BigInt(fields?.fee_owned_b?.bits ?? fields?.fee_owned_b ?? 0), decimalsB),
    lowerBinId: tickLower,
    upperBinId: tickUpper,
    lowerPrice: poolPriceForTick(tickLower, decimalsA, decimalsB),
    upperPrice: poolPriceForTick(tickUpper, decimalsA, decimalsB),
    price: poolPrice(snapshot, decimalsA, decimalsB),
  };
}

function poolPriceForTick(tick: number, decimalsA: number, decimalsB: number): number {
  const scaled = Number(tickIndexToSqrtPriceX64(tick)) / 2 ** 64;
  return scaled * scaled * 10 ** (decimalsA - decimalsB);
}

export async function getPositionInfo(
  fastify: FastifyInstance,
  network: string,
  positionAddress: string,
): Promise<PositionInfo> {
  if (!positionAddress) throw fastify.httpErrors.badRequest('Position address is required');

  const cetus = await resolveCetus(network);
  const position = await readPosition(cetus, positionAddress);

  const poolId = (position.fields as any)?.pool ?? (position.fields as any)?.pool_address;
  if (!poolId) throw httpErrors.badRequest(`Position ${positionAddress} has no pool reference`);

  const snapshot = await readPoolSnapshot(cetus, String(poolId));
  const decimalsA = await coinDecimals(cetus.sui, snapshot.coinTypeA);
  const decimalsB = await coinDecimals(cetus.sui, snapshot.coinTypeB);
  return toPositionInfo(position, snapshot, decimalsA, decimalsB);
}
