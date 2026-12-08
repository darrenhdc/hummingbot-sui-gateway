import { QuotePositionResponseType } from '../../../schemas/clmm-schema';
import type { PoolSnapshot } from '../core/types';
import { httpErrors } from '../../../services/error-handler';
import { CetusConfigDefaults } from '../cetus.config';
import { estimateLiquidityAndCoinAmountsFromOneAmount } from '../core/math/liquidity';
import { MAX_TICK_INDEX, MIN_TICK_INDEX } from '../core/math/sqrt-price';

import { coinDecimals, fromRawAmount, readPoolSnapshot, resolveCetus, toRawAmount } from './utils';

const LN_1_0001 = Math.log(1.0001);

/**
 * Price (quote per base, decimal-adjusted) -> Cetus tick index.
 *
 *   price = (sqrtPriceX64 / 2^64)^2 * 10^(decimalsA - decimalsB)
 *   tick  = 2 * ln(sqrtPriceX64 / 2^64) / ln(1.0001)
 */
export function priceToTick(price: number, decimalsA: number, decimalsB: number): number {
  if (!(price > 0)) throw httpErrors.badRequest(`Invalid price: ${price}`);
  const normalized = price / 10 ** (decimalsA - decimalsB);
  const tick = (2 * Math.log(Math.sqrt(normalized))) / LN_1_0001;
  return Math.max(MIN_TICK_INDEX, Math.min(MAX_TICK_INDEX, Math.round(tick)));
}

export function alignDown(tick: number, spacing: number): number {
  return Math.floor(tick / spacing) * spacing;
}

export function alignUp(tick: number, spacing: number): number {
  return Math.ceil(tick / spacing) * spacing;
}

/**
 * Plan the liquidity and coin amounts for a range position, following the same contract as the
 * Raydium/Meteora quote endpoints: either side may be supplied and the counter side is derived
 * from the pool's live price.
 */
/**
 * Map a price range onto pool-aligned ticks. Used by both the quote and the open path so the
 * two can never disagree about which ticks a request implies.
 */
export function planTicks(
  lowerPrice: number,
  upperPrice: number,
  decimalsA: number,
  decimalsB: number,
  spacing: number,
) {
  const lowerTick = alignDown(priceToTick(lowerPrice, decimalsA, decimalsB), spacing);
  const upperTick = alignUp(priceToTick(upperPrice, decimalsA, decimalsB), spacing);
  if (lowerTick >= upperTick) throw new Error('lowerPrice must map to a tick below upperPrice');
  return { lowerTick, upperTick };
}

export async function quotePosition(
  network: string,
  lowerPrice: number,
  upperPrice: number,
  poolAddress: string,
  baseTokenAmount?: number,
  quoteTokenAmount?: number,
  slippagePct: number = CetusConfigDefaults.slippagePct,
): Promise<QuotePositionResponseType> {
  const cetus = await resolveCetus(network);
  const snapshot = await readPoolSnapshot(cetus, poolAddress);

  const decimalsA = await coinDecimals(cetus.sui, snapshot.coinTypeA);
  const decimalsB = await coinDecimals(cetus.sui, snapshot.coinTypeB);

  const spacing = snapshot.tickSpacing;
  const lowerTick = alignDown(priceToTick(lowerPrice, decimalsA, decimalsB), spacing);
  const upperTick = alignUp(priceToTick(upperPrice, decimalsA, decimalsB), spacing);
  if (lowerTick >= upperTick) throw httpErrors.badRequest('lowerPrice must map to a tick below upperPrice');

  const amountA = baseTokenAmount ? toRawAmount(baseTokenAmount, decimalsA) : 0n;
  const amountB = quoteTokenAmount ? toRawAmount(quoteTokenAmount, decimalsB) : 0n;
  if (amountA === 0n && amountB === 0n) {
    throw httpErrors.badRequest('At least one of baseTokenAmount or quoteTokenAmount must be greater than 0');
  }

  const slippage = slippagePct / 100;
  const useA = amountA > 0n;
  const coinAmount = useA ? amountA : amountB;

  let estimate;
  try {
    estimate = estimateLiquidityAndCoinAmountsFromOneAmount(
      lowerTick,
      upperTick,
      coinAmount,
      useA,
      snapshot.currentSqrtPrice,
      slippage,
    );
  } catch (error: any) {
    throw httpErrors.badRequest(`Cannot quote position at this price: ${error.message}`);
  }

  return {
    poolAddress: snapshot.objectId,
    baseLimited: useA,
    baseTokenAmount: fromRawAmount(estimate.coinA, decimalsA),
    quoteTokenAmount: fromRawAmount(estimate.coinB, decimalsB),
    baseTokenAmountMax: fromRawAmount(estimate.tokenMaxA, decimalsA),
    quoteTokenAmountMax: fromRawAmount(estimate.tokenMaxB, decimalsB),
    liquidity: Number(estimate.liquidity),
  } as QuotePositionResponseType;
}
