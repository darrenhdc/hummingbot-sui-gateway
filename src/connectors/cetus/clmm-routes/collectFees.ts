import { Transaction } from '@mysten/sui/transactions';

import { CollectFeesResponseType } from '../../../schemas/clmm-schema';
import { buildCollectFee } from '../core/ptb/liquidity';

import {
  coinDecimals,
  getCetusSharedRefs,
  readPoolSnapshot,
  readPosition,
  resolveCetus,
  submitTransaction,
  withStaleObjectRetry,
} from './utils';

export async function collectFees(
  network: string,
  walletAddress: string,
  positionAddress: string,
): Promise<CollectFeesResponseType> {
  const cetus = await resolveCetus(network);
  return withStaleObjectRetry(
    async () => {
      const position = await readPosition(cetus, positionAddress);
      const poolId = String((position.fields as any)?.pool ?? (position.fields as any)?.pool_address ?? '');
      const snapshot = await readPoolSnapshot(cetus, poolId);

      const decimalsA = await coinDecimals(cetus.sui, snapshot.coinTypeA);
      const decimalsB = await coinDecimals(cetus.sui, snapshot.coinTypeB);
      void decimalsA;
      void decimalsB;

      const tx = new Transaction();
      const { globalConfig } = await getCetusSharedRefs(cetus);
      buildCollectFee({
        integrate: cetus.core.integrate,
        globalConfig,
        pool: snapshot,
        position,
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
          baseFeeAmountCollected: 0,
          quoteFeeAmountCollected: 0,
        },
      } as CollectFeesResponseType;
    },
    { cetus, positionAddress },
  );
}
