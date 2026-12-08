import { Transaction } from '@mysten/sui/transactions';
import { normalizeStructTag } from '@mysten/sui/utils';

import { ExecuteSwapResponseType } from '../../../schemas/clmm-schema';
import { httpErrors } from '../../../services/error-handler';
import { CetusConfigDefaults } from '../cetus.config';
import { MAX_SQRT_PRICE, MIN_SQRT_PRICE } from '../core/math/sqrt-price';
import { buildSwap } from '../core/ptb/swap';
import type { PoolSnapshot } from '../core/types';

import { sqrtPriceToPrice } from './poolInfo';
import {
  coinDecimals,
  fromRawAmount,
  getCetusSharedRefs,
  readPoolSnapshot,
  resolveCetus,
  spendCoin,
  submitTransaction,
  toRawAmount,
  zeroCoinArg,
} from './utils';

export async function executeSwap(
  network: string,
  walletAddress: string,
  poolAddress: string,
  baseToken: string,
  side: 'BUY' | 'SELL',
  amount: number,
  slippagePct: number = CetusConfigDefaults.slippagePct,
): Promise<ExecuteSwapResponseType> {
  const cetus = await resolveCetus(network);
  const snapshot = await readPoolSnapshot(cetus, poolAddress);

  const [baseTokenInfo, decimalsA, decimalsB] = await Promise.all([
    cetus.sui.getToken(baseToken),
    coinDecimals(cetus.sui, snapshot.coinTypeA),
    coinDecimals(cetus.sui, snapshot.coinTypeB),
  ]);
  let baseCoinType: string;
  try {
    baseCoinType = normalizeStructTag(baseTokenInfo?.address ?? baseToken);
  } catch {
    throw httpErrors.notFound(`Token not found: ${baseToken}`);
  }
  const coinTypeA = normalizeStructTag(snapshot.coinTypeA);
  const coinTypeB = normalizeStructTag(snapshot.coinTypeB);
  if (baseCoinType !== coinTypeA && baseCoinType !== coinTypeB) {
    throw httpErrors.badRequest(`Token ${baseToken} is not part of pool ${snapshot.objectId}`);
  }

  const baseIsA = baseCoinType === coinTypeA;
  const a2b = (side === 'SELL') === baseIsA;
  const byAmountIn = side === 'SELL';
  const inDecimals = a2b ? decimalsA : decimalsB;
  const amountDecimals = baseIsA ? decimalsA : decimalsB;
  const rawAmount = toRawAmount(amount, amountDecimals);
  if (rawAmount <= 0n) throw httpErrors.badRequest('amount must be greater than 0');

  // Exact-in limits the worst output; exact-out limits the worst input. Both use the pool's
  // current price rather than a 1:1 assumption.
  const { amountLimit, expectedIn } = computeAmountLimit(
    snapshot,
    decimalsA,
    decimalsB,
    a2b,
    amount,
    slippagePct,
    byAmountIn,
  );
  const spendAmount = byAmountIn ? rawAmount : amountLimit;

  const tx = new Transaction();
  const { globalConfig } = await getCetusSharedRefs(cetus);
  const coinA = a2b
    ? await spendCoin(cetus, tx, walletAddress, snapshot.coinTypeA, spendAmount)
    : zeroCoinArg(tx, snapshot.coinTypeA);
  const coinB = a2b
    ? zeroCoinArg(tx, snapshot.coinTypeB)
    : await spendCoin(cetus, tx, walletAddress, snapshot.coinTypeB, spendAmount);

  buildSwap({
    integrate: cetus.core.integrate,
    globalConfig,
    pool: snapshot,
    a2b,
    byAmountIn,
    amount: rawAmount,
    amountLimit,
    // Cetus requires a real bound here; 0 is outside the sqrt-price range and aborts.
    sqrtPriceLimit: a2b ? MIN_SQRT_PRICE : MAX_SQRT_PRICE,
    coinA,
    coinB,
    transaction: tx,
  });

  const { signature, fee } = await submitTransaction(cetus, tx, walletAddress);
  const amountIn = byAmountIn ? fromRawAmount(rawAmount, inDecimals) : expectedIn;
  const amountOut = byAmountIn ? 0 : fromRawAmount(rawAmount, amountDecimals);
  return {
    signature,
    status: 1,
    data: {
      tokenIn: a2b ? snapshot.coinTypeA : snapshot.coinTypeB,
      tokenOut: a2b ? snapshot.coinTypeB : snapshot.coinTypeA,
      amountIn,
      // Exact-out BUY returns the requested base amount. Exact-in SELL output is not parsed
      // from transaction effects; callers needing an estimate must use the quote route first.
      // Exact-out amountIn and balance changes are estimates from the current pool price.
      amountOut,
      fee,
      baseTokenBalanceChange: side === 'SELL' ? -amountIn : 0,
      quoteTokenBalanceChange: side === 'BUY' ? -amountIn : 0,
      slippagePct,
    },
  };
}

/**
 * Worst acceptable limit derived from the pool's current price.
 *
 * `sqrtPriceToPrice` returns coin-B human units per coin-A human unit. Exact-in takes
 * an A- or B-side input and bounds the output below; exact-out takes the requested output
 * and bounds the required input above.
 */
export function computeAmountLimit(
  snapshot: PoolSnapshot,
  decimalsA: number,
  decimalsB: number,
  a2b: boolean,
  amount: number,
  slippagePct: number,
  byAmountIn: boolean = true,
): { amountLimit: bigint; expectedIn: number; expectedOut: number } {
  const price = sqrtPriceToPrice(snapshot.currentSqrtPrice, decimalsA, decimalsB);
  // Cetus deducts feeRate (ppm) from the input. Apply it before output/slippage estimates;
  // exact-out instead needs a larger gross input to fund both the net input and pool fee.
  const afterFeeMultiplier = 1 - snapshot.feeRate / 1_000_000;
  if (byAmountIn) {
    const expectedOut = (a2b ? amount * price : amount / price) * afterFeeMultiplier;
    const outDecimals = a2b ? decimalsB : decimalsA;
    return {
      amountLimit: toRawAmount(expectedOut * (1 - slippagePct / 100), outDecimals),
      expectedIn: amount,
      expectedOut,
    };
  }

  const expectedIn = (a2b ? amount / price : amount * price) / afterFeeMultiplier;
  const inDecimals = a2b ? decimalsA : decimalsB;
  return {
    amountLimit: toRawAmount(expectedIn * (1 + slippagePct / 100), inDecimals),
    expectedIn,
    expectedOut: amount,
  };
}
