import { Transaction } from '@mysten/sui/transactions';

import { ClosePositionResponseType } from '../../../schemas/clmm-schema';
import { httpErrors } from '../../../services/error-handler';
import { buildClosePositionFull } from '../core/ptb/position';

import {
  coinDecimals,
  fromRawAmount,
  getCetusSharedRefs,
  positionLiquidity,
  readPoolSnapshot,
  readPosition,
  resolveCetus,
  submitTransaction,
  withStaleObjectRetry,
} from './utils';

/**
 * Close a Position in full.
 *
 * Cetus's `close_position` consumes the Position NFT but aborts (code 7) unless `PositionInfo`
 * is completely empty. The correct sequence is therefore `remove_liquidity` -> `collect_fee` ->
 * `collect_reward` (once per configured rewarder) -> `close_position`; see
 * docs/02-phase2-testnet-lifecycle.md §4 for the on-chain evidence. `buildClosePositionFull`
 * emits exactly that sequence and reads the rewarder coin types from the pool object.
 */
export async function closePosition(
  network: string,
  walletAddress: string,
  positionAddress: string,
): Promise<ClosePositionResponseType> {
  const cetus = await resolveCetus(network);
  return withStaleObjectRetry(
    async () => {
      const position = await readPosition(cetus, positionAddress);
      const poolId = String((position.fields as any)?.pool ?? (position.fields as any)?.pool_address ?? '');
      const snapshot = await readPoolSnapshot(cetus, poolId);

      const liquidity = positionLiquidity(position);
      if (liquidity <= 0n) {
        throw httpErrors.badRequest(`Position ${positionAddress} has no liquidity to remove before closing`);
      }

      const decimalsA = await coinDecimals(cetus.sui, snapshot.coinTypeA);
      const decimalsB = await coinDecimals(cetus.sui, snapshot.coinTypeB);

      const tx = new Transaction();
      const { globalConfig, globalVault } = await getCetusSharedRefs(cetus);
      buildClosePositionFull({
        integrate: cetus.core.integrate,
        globalConfig,
        pool: snapshot,
        position,
        liquidity,
        rewardCoinTypes: snapshot.rewardCoinTypes,
        globalVault,
        transaction: tx,
      });

      const { signature, fee } = await submitTransaction(cetus, tx, walletAddress);
      return {
        signature,
        status: 1,
        data: {
          fee,
          poolAddress: snapshot.objectId,
          positionAddress: position.objectId,
          positionRentRefunded: 0,
          baseTokenAmountRemoved: fromRawAmount(0n, decimalsA),
          quoteTokenAmountRemoved: fromRawAmount(0n, decimalsB),
          baseFeeAmountCollected: 0,
          quoteFeeAmountCollected: 0,
        },
      } as ClosePositionResponseType;
    },
    { cetus, positionAddress },
  );
}
