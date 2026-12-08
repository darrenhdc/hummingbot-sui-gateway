import { FastifyInstance } from 'fastify';

import { PoolInfo } from '../../../schemas/clmm-schema';
import { httpErrors } from '../../../services/error-handler';
import { getCoinAmountFromLiquidity } from '../core/math/liquidity';
import { tickIndexToSqrtPriceX64 } from '../core/math/sqrt-price';
import type { PoolSnapshot } from '../core/types';

import { coinDecimals, fromRawAmount, readPoolSnapshot, resolveCetus } from './utils';

/** Q64.64 sqrt price -> quote token per base token, decimal-adjusted. */
export function sqrtPriceToPrice(sqrtPriceX64: bigint, decimalsA: number, decimalsB: number): number {
  const scaled = Number(sqrtPriceX64) / 2 ** 64;
  return scaled * scaled * 10 ** (decimalsA - decimalsB);
}

export function poolPrice(snapshot: PoolSnapshot, decimalsA: number, decimalsB: number): number {
  return sqrtPriceToPrice(snapshot.currentSqrtPrice, decimalsA, decimalsB);
}

export async function getPoolInfo(
  fastify: FastifyInstance,
  network: string,
  poolAddress: string,
  _binCount: number = 0,
): Promise<PoolInfo> {
  if (!poolAddress) throw fastify.httpErrors.badRequest('Pool address is required');

  const cetus = await resolveCetus(network);
  const snapshot = await readPoolSnapshot(cetus, poolAddress);
  const sui = cetus.sui;

  const decimalsA = await coinDecimals(sui, snapshot.coinTypeA);
  const decimalsB = await coinDecimals(sui, snapshot.coinTypeB);

  // Cetus tracks pool inventory as a single `liquidity` value rather than vault balances;
  // converting it at the active tick bounds gives the amounts held across all ranges.
  const lower = tickIndexToSqrtPriceX64(-443636);
  const upper = tickIndexToSqrtPriceX64(443636);
  const { coinA, coinB } = getCoinAmountFromLiquidity(
    snapshot.liquidity,
    snapshot.currentSqrtPrice,
    lower,
    upper,
    false,
  );

  return {
    address: snapshot.objectId,
    baseTokenAddress: snapshot.coinTypeA,
    quoteTokenAddress: snapshot.coinTypeB,
    feePct: snapshot.feeRate / 10_000,
    price: poolPrice(snapshot, decimalsA, decimalsB),
    baseTokenAmount: fromRawAmount(coinA, decimalsA),
    quoteTokenAmount: fromRawAmount(coinB, decimalsB),
    activeBinId: snapshot.currentTick,
  };
}
