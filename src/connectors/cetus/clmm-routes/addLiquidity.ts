import { Transaction } from '@mysten/sui/transactions';

import { AddLiquidityResponseType } from '../../../schemas/clmm-schema';
import { CetusConfigDefaults } from '../cetus.config';
import { buildAddLiquidity } from '../core/ptb/liquidity';

import {
  coinDecimals,
  fromRawAmount,
  getCetusSharedRefs,
  positionLiquidity,
  readPoolSnapshot,
  readPosition,
  resolveCetus,
  spendCoin,
  submitTransaction,
  toRawAmount,
  withStaleObjectRetry,
} from './utils';

export async function addLiquidity(
  network: string,
  walletAddress: string,
  positionAddress: string,
  baseTokenAmount: number,
  quoteTokenAmount: number,
  slippagePct: number = CetusConfigDefaults.slippagePct,
): Promise<AddLiquidityResponseType> {
  void slippagePct; // accepted for contract parity; Cetus add_liquidity has no per-call slippage bound
  const cetus = await resolveCetus(network);
  return withStaleObjectRetry(
    async () => {
      const position = await readPosition(cetus, positionAddress);
      const fields = position.fields as any;

      const poolId = String(fields?.pool ?? fields?.pool_address ?? '');
      const snapshot = await readPoolSnapshot(cetus, poolId);
      const decimalsA = await coinDecimals(cetus.sui, snapshot.coinTypeA);
      const decimalsB = await coinDecimals(cetus.sui, snapshot.coinTypeB);

      const amountA = toRawAmount(baseTokenAmount, decimalsA);
      const amountB = toRawAmount(quoteTokenAmount, decimalsB);
      const useA = baseTokenAmount > 0;

      const tx = new Transaction();
      const { globalConfig } = await getCetusSharedRefs(cetus);
      const coinA = await spendCoin(cetus, tx, walletAddress, snapshot.coinTypeA, amountA);
      const coinB = await spendCoin(cetus, tx, walletAddress, snapshot.coinTypeB, amountB);

      buildAddLiquidity({
        integrate: cetus.core.integrate,
        globalConfig,
        pool: snapshot,
        position,
        coinA,
        coinB,
        amountA,
        amountB,
        fixAmountA: useA,
        transaction: tx,
      });

      const { signature, fee } = await submitTransaction(cetus, tx, walletAddress);
      void positionLiquidity(position);
      return {
        signature,
        status: 1,
        data: {
          fee,
          poolAddress: snapshot.objectId,
          positionAddress: position.objectId,
          baseTokenAmountAdded: fromRawAmount(amountA, decimalsA),
          quoteTokenAmountAdded: fromRawAmount(amountB, decimalsB),
        },
      } as AddLiquidityResponseType;
    },
    { cetus, positionAddress },
  );
}
