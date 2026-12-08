import { Transaction } from '@mysten/sui/transactions';
import type { TransactionArgument } from '@mysten/sui/transactions';

import { CLOCK_OBJECT_ID } from '../config';
import type { PackageConfig, PoolSnapshot, SuiSharedRef } from '../types';

export interface QuoteParams {
  integrate: PackageConfig;
  pool: PoolSnapshot;
  a2b: boolean;
  byAmountIn: boolean;
  amount: bigint;
  transaction?: Transaction;
}

export function buildCalculateSwapResult(params: QuoteParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  tx.moveCall({
    target: `${params.integrate.publishedAt}::fetcher_script::calculate_swap_result`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB],
    arguments: [
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.pure.bool(params.a2b),
      tx.pure.bool(params.byAmountIn),
      tx.pure.u64(params.amount),
    ],
  });
  return tx;
}

export interface ExecuteSwapParams {
  integrate: PackageConfig;
  globalConfig: SuiSharedRef;
  pool: PoolSnapshot;
  a2b: boolean;
  byAmountIn: boolean;
  amount: bigint;
  amountLimit: bigint;
  sqrtPriceLimit: bigint;
  coinA: TransactionArgument;
  coinB: TransactionArgument;
  transaction?: Transaction;
}

/**
 * `pool_script_v2::swap_a2b` / `swap_b2a`.
 *
 * The direction is chosen by the function name, not by a bool argument; `typeArguments` stays
 * `[coinTypeA, coinTypeB]` regardless of direction. The in-side coin carries the input amount,
 * the out-side coin is a zero coin acting as the changemaker.
 */
export function buildSwap(params: ExecuteSwapParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  const fn = params.a2b ? 'swap_a2b' : 'swap_b2a';
  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script_v2::${fn}`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB],
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      params.coinA,
      params.coinB,
      tx.pure.bool(params.byAmountIn),
      tx.pure.u64(params.amount),
      tx.pure.u64(params.amountLimit),
      tx.pure.u128(params.sqrtPriceLimit),
      tx.sharedObjectRef({ objectId: CLOCK_OBJECT_ID, initialSharedVersion: 1, mutable: false }),
    ],
  });
  return tx;
}
