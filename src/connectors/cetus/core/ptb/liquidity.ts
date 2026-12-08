import { Transaction } from '@mysten/sui/transactions';
import type { TransactionArgument } from '@mysten/sui/transactions';

import { CLOCK_OBJECT_ID } from '../config';
import { tickToU32 } from '../math/tick';
import type { PackageConfig, PoolSnapshot, SuiObjectRef, SuiSharedRef } from '../types';

export interface LiquidityTransactionBase {
  integrate: PackageConfig;
  globalConfig: SuiSharedRef;
  pool: PoolSnapshot;
  transaction?: Transaction;
}

function clockArg(tx: Transaction): TransactionArgument {
  return tx.sharedObjectRef({ objectId: CLOCK_OBJECT_ID, initialSharedVersion: 1, mutable: false });
}

export interface AddLiquidityParams extends LiquidityTransactionBase {
  position: SuiObjectRef;
  coinA: TransactionArgument;
  coinB: TransactionArgument;
  amountA: bigint;
  amountB: bigint;
  fixAmountA: boolean;
}

/**
 * `pool_script_v2::add_liquidity_by_fix_coin` — extend an existing Position's liquidity.
 * The Position NFT is passed by mutable reference; every object input is an explicit ref so
 * the PTB can be built without the 1.45.2 gRPC resolver.
 */
export function buildAddLiquidity(params: AddLiquidityParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script_v2::add_liquidity_by_fix_coin`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB],
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.objectRef(params.position),
      params.coinA,
      params.coinB,
      tx.pure.u64(params.amountA),
      tx.pure.u64(params.amountB),
      tx.pure.bool(params.fixAmountA),
      clockArg(tx),
    ],
  });
  return tx;
}

export interface RemoveLiquidityParams extends LiquidityTransactionBase {
  position: SuiObjectRef;
  /** u128 liquidity delta to withdraw. */
  liquidity: bigint;
  minAmountA?: bigint;
  minAmountB?: bigint;
}

/** `pool_script::remove_liquidity` — withdraw `liquidity` from a Position. */
export function buildRemoveLiquidity(params: RemoveLiquidityParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  if (params.liquidity <= 0n) throw new Error('liquidity must be positive');
  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script::remove_liquidity`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB],
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.objectRef(params.position),
      tx.pure.u128(params.liquidity),
      tx.pure.u64(params.minAmountA ?? 0),
      tx.pure.u64(params.minAmountB ?? 0),
      clockArg(tx),
    ],
  });
  return tx;
}

/** A zero-value `Coin<T>` used as the changemaker argument of the collect calls. */
export function zeroCoin(tx: Transaction, coinType: string): TransactionArgument {
  return tx.moveCall({ target: '0x2::coin::zero', typeArguments: [coinType] });
}

export interface CollectFeeParams extends LiquidityTransactionBase {
  position: SuiObjectRef;
}

/**
 * `pool_script_v2::collect_fee` — settles `fee_owned_a`/`fee_owned_b` to zero and returns the
 * fees to the sender. Required before `close_position` can succeed.
 */
export function buildCollectFee(params: CollectFeeParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script_v2::collect_fee`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB],
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.objectRef(params.position),
      zeroCoin(tx, params.pool.coinTypeA),
      zeroCoin(tx, params.pool.coinTypeB),
    ],
  });
  return tx;
}

export interface CollectRewardParams extends LiquidityTransactionBase {
  position: SuiObjectRef;
  rewardCoinType: string;
  globalVault: SuiSharedRef;
}

/** `pool_script_v2::collect_reward` — settle one rewarder's `amount_owned` to zero. */
export function buildCollectReward(params: CollectRewardParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script_v2::collect_reward`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB, params.rewardCoinType],
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.objectRef(params.position),
      tx.sharedObjectRef(params.globalVault),
      zeroCoin(tx, params.rewardCoinType),
      clockArg(tx),
    ],
  });
  return tx;
}
