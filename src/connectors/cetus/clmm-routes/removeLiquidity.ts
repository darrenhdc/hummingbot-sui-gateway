import { Transaction } from '@mysten/sui/transactions';

import { RemoveLiquidityResponseType } from '../../../schemas/clmm-schema';
import { buildRemoveLiquidity } from '../core/ptb/liquidity';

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

export async function removeLiquidity(
  network: string,
  walletAddress: string,
  positionAddress: string,
  percentageToRemove: number,
  closePosition: boolean = false,
): Promise<RemoveLiquidityResponseType> {
  void closePosition; // handled by the dedicated close route; kept for API parity
  const cetus = await resolveCetus(network);
  return withStaleObjectRetry(
    async () => {
      const position = await readPosition(cetus, positionAddress);
      const fields = position.fields as any;

      const poolId = String(fields?.pool ?? fields?.pool_address ?? '');
      const snapshot = await readPoolSnapshot(cetus, poolId);
      const decimalsA = await coinDecimals(cetus.sui, snapshot.coinTypeA);
      const decimalsB = await coinDecimals(cetus.sui, snapshot.coinTypeB);

      const totalLiquidity = positionLiquidity(position);
      const fraction = Math.max(0, Math.min(100, percentageToRemove)) / 100;
      const liquidityDelta = BigInt(Math.floor(Number(totalLiquidity) * fraction));
      if (liquidityDelta <= 0n) {
        return {
          signature: '',
          status: 1,
          data: { fee: 0, poolAddress: snapshot.objectId, positionAddress: position.objectId },
        } as any;
      }

      const tx = new Transaction();
      const { globalConfig } = await getCetusSharedRefs(cetus);
      buildRemoveLiquidity({
        integrate: cetus.core.integrate,
        globalConfig,
        pool: snapshot,
        position,
        liquidity: liquidityDelta,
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
          baseTokenAmountRemoved: 0,
          quoteTokenAmountRemoved: 0,
        },
      } as any;
    },
    { cetus, positionAddress },
  );
}
