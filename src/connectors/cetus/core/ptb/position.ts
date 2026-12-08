import { Transaction } from '@mysten/sui/transactions';
import type { TransactionArgument } from '@mysten/sui/transactions';
import { CLOCK_OBJECT_ID } from '../config';
import { tickToU32 } from '../math/tick';
import type { PackageConfig, PoolSnapshot, SuiObjectRef, SuiSharedRef } from '../types';

export interface PositionTransactionBase {
  integrate: PackageConfig;
  globalConfig: SuiSharedRef;
  pool: PoolSnapshot;
  transaction?: Transaction;
}

function clockArg(tx: Transaction): TransactionArgument {
  return tx.sharedObjectRef({ objectId: CLOCK_OBJECT_ID, initialSharedVersion: 1, mutable: false });
}

export interface OpenPositionParams extends PositionTransactionBase {
  tickLower: number;
  tickUpper: number;
  coinA: TransactionArgument;
  coinB: TransactionArgument;
  amountA: bigint;
  amountB: bigint;
  fixAmountA: boolean;
}

export function buildOpenPositionWithLiquidityByFixCoin(params: OpenPositionParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  if (params.tickLower >= params.tickUpper) throw new Error('tickLower must be below tickUpper');
  if (params.tickLower % params.pool.tickSpacing !== 0 || params.tickUpper % params.pool.tickSpacing !== 0) {
    throw new Error('Position ticks must be aligned to the pool tick spacing');
  }
  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script_v2::open_position_with_liquidity_by_fix_coin`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB],
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.pure.u32(tickToU32(params.tickLower)),
      tx.pure.u32(tickToU32(params.tickUpper)),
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

export interface ClosePositionParams extends PositionTransactionBase {
  position: SuiObjectRef;
  minAmountA?: bigint;
  minAmountB?: bigint;
}

export function buildClosePosition(params: ClosePositionParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script::close_position`,
    typeArguments: [params.pool.coinTypeA, params.pool.coinTypeB],
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.objectRef(params.position),
      tx.pure.u64(params.minAmountA ?? 0n),
      tx.pure.u64(params.minAmountB ?? 0n),
      clockArg(tx),
    ],
  });
  return tx;
}

/** Build a zero-value `Coin<T>` (used as the changemaker argument of collect calls). */
function zeroCoin(tx: Transaction, coinType: string): TransactionArgument {
  return tx.moveCall({ target: '0x2::coin::zero', typeArguments: [coinType] });
}

export interface ClosePositionFullParams extends PositionTransactionBase {
  position: SuiObjectRef;
  /** Full position liquidity; removed first so the position can be closed. */
  liquidity: bigint;
  /** Rewarder coin types configured on the pool (from `rewarder_manager.rewarders`). */
  rewardCoinTypes: string[];
  /** Testnet/mainnet `global_vault_id` from the Cetus clmm config. */
  globalVault: SuiSharedRef;
  minAmountA?: bigint;
  minAmountB?: bigint;
}

/**
 * Build the complete close sequence.
 *
 * `pool_script::close_position` aborts with code 7 unless the pool's `PositionInfo` is
 * completely empty: liquidity == 0, fee_owned_a == 0, fee_owned_b == 0 and every rewarder's
 * amount_owned == 0 (verified from the on-chain `position::is_empty` disassembly). Therefore a
 * real close must, in order:
 *
 *   1. `pool_script::remove_liquidity` with the position's full liquidity (recomputes fees)
 *   2. `pool_script_v2::collect_fee`          (settles fee_owned_a/b to zero)
 *   3. `pool_script_v2::collect_reward` per rewarder (settles each amount_owned to zero)
 *   4. `pool_script::close_position`          (consumes the Position by value)
 */
export function buildClosePositionFull(params: ClosePositionFullParams): Transaction {
  const tx = params.transaction ?? new Transaction();
  if (params.liquidity <= 0n) throw new Error('liquidity must be positive');
  const typeArguments = [params.pool.coinTypeA, params.pool.coinTypeB];

  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script::remove_liquidity`,
    typeArguments,
    arguments: [
      tx.sharedObjectRef(params.globalConfig),
      tx.sharedObjectRef({
        objectId: params.pool.objectId,
        initialSharedVersion: params.pool.initialSharedVersion,
        mutable: true,
      }),
      tx.objectRef(params.position),
      tx.pure.u128(params.liquidity),
      tx.pure.u64(0),
      tx.pure.u64(0),
      clockArg(tx),
    ],
  });

  tx.moveCall({
    target: `${params.integrate.publishedAt}::pool_script_v2::collect_fee`,
    typeArguments,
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

  for (const rewardCoinType of params.rewardCoinTypes) {
    tx.moveCall({
      target: `${params.integrate.publishedAt}::pool_script_v2::collect_reward`,
      typeArguments: [...typeArguments, rewardCoinType],
      arguments: [
        tx.sharedObjectRef(params.globalConfig),
        tx.sharedObjectRef({
          objectId: params.pool.objectId,
          initialSharedVersion: params.pool.initialSharedVersion,
          mutable: true,
        }),
        tx.objectRef(params.position),
        tx.sharedObjectRef(params.globalVault),
        zeroCoin(tx, rewardCoinType),
        clockArg(tx),
      ],
    });
  }

  return buildClosePosition({ ...params, transaction: tx });
}
