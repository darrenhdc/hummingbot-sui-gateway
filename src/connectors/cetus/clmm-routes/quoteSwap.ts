import { normalizeStructTag } from '@mysten/sui/utils';

import { QuoteSwapResponseType } from '../../../schemas/clmm-schema';
import { ConfigManagerV2 } from '../../../services/config-manager-v2';
import { httpErrors } from '../../../services/error-handler';
import { CetusConfigDefaults } from '../cetus.config';
import { buildCalculateSwapResult } from '../core/ptb/swap';

import { coinDecimals, fromRawAmount, readPoolSnapshot, resolveCetus, toRawAmount } from './utils';

/** Read the quote event payload produced by `fetcher_script::calculate_swap_result`. */
/** Convert a protobuf `Struct` (kind/structValue) into a plain JS object. */
function structToPlain(value: any): any {
  if (value == null) return value;
  if (value.kind) {
    const kind = value.kind;
    if (kind.oneofKind === 'structValue') return structToPlain(kind.structValue);
    if (kind.oneofKind === 'listValue') return kind.listValue.values.map(structToPlain);
    if (kind.oneofKind === 'stringValue') return kind.stringValue;
    if (kind.oneofKind === 'numberValue') return kind.numberValue;
    if (kind.oneofKind === 'boolValue') return kind.boolValue;
    if (kind.oneofKind === 'nullValue') return null;
    return undefined;
  }
  if (value.fields) {
    const out: Record<string, any> = {};
    for (const [key, field] of Object.entries(value.fields)) out[key] = structToPlain(field);
    return out;
  }
  return value;
}

function parseQuoteEvents(simulation: any): { amountIn: bigint; amountOut: bigint; fee: bigint } {
  const transaction = simulation?.Transaction ?? simulation;
  const events = transaction?.events?.events ?? [];
  for (const event of events) {
    const json = structToPlain(event?.json ?? {});
    const payload = json?.data ?? json;
    if (payload.amount_in !== undefined && payload.amount_out !== undefined) {
      return {
        amountIn: BigInt(payload.amount_in),
        amountOut: BigInt(payload.amount_out),
        fee: BigInt(payload.fee_amount ?? 0),
      };
    }
  }
  throw new Error('Cetus quote produced no calculate_swap_result event');
}

/**
 * Quote a swap through `fetcher_script::calculate_swap_result` in simulation only — no
 * signature, no state change. The Move entry was verified in Phase 0 against testnet.
 */
export async function getSwapQuote(
  network: string,
  baseTokenSymbol: string,
  quoteTokenSymbol: string,
  amount: number,
  side: 'BUY' | 'SELL',
  poolAddress: string,
  slippagePct: number = CetusConfigDefaults.slippagePct,
): Promise<QuoteSwapResponseType> {
  const cetus = await resolveCetus(network);
  const snapshot = await readPoolSnapshot(cetus, poolAddress);

  const [baseToken, quoteToken, decimalsA, decimalsB] = await Promise.all([
    cetus.sui.getToken(baseTokenSymbol),
    cetus.sui.getToken(quoteTokenSymbol),
    coinDecimals(cetus.sui, snapshot.coinTypeA),
    coinDecimals(cetus.sui, snapshot.coinTypeB),
  ]);
  const normalize = (coinType: string): string | null => {
    try {
      return normalizeStructTag(coinType);
    } catch {
      return null;
    }
  };
  const baseCoinType = normalize(baseToken?.address ?? baseTokenSymbol);
  const quoteCoinType = normalize(quoteToken?.address ?? quoteTokenSymbol);
  if (!baseCoinType) throw httpErrors.notFound(`Token not found: ${baseTokenSymbol}`);
  if (!quoteCoinType) throw httpErrors.notFound(`Token not found: ${quoteTokenSymbol}`);

  const coinTypeA = normalizeStructTag(snapshot.coinTypeA);
  const coinTypeB = normalizeStructTag(snapshot.coinTypeB);
  const baseIsA = baseCoinType === coinTypeA && quoteCoinType === coinTypeB;
  const baseIsB = baseCoinType === coinTypeB && quoteCoinType === coinTypeA;
  if (!baseIsA && !baseIsB) {
    throw httpErrors.badRequest(
      `Token pair ${baseTokenSymbol}-${quoteTokenSymbol} does not match pool ${snapshot.objectId}`,
    );
  }

  // SELL spends base; BUY spends quote to obtain an exact amount of base.
  const a2b = (side === 'SELL') === baseIsA;
  const byAmountIn = side === 'SELL';
  const amountDecimals = baseIsA ? decimalsA : decimalsB;
  const rawAmount = toRawAmount(amount, amountDecimals);

  const tx = buildCalculateSwapResult({
    integrate: cetus.core.integrate,
    pool: snapshot,
    a2b,
    byAmountIn,
    amount: rawAmount,
  });

  let simulation: any;
  try {
    const sender = ConfigManagerV2.getInstance().get('sui.defaultWallet');
    if (!sender) {
      throw httpErrors.badRequest('No default Sui wallet configured for quote simulation');
    }
    simulation = await cetus.sui.simulateTransaction(tx, sender);
  } catch (error: any) {
    throw httpErrors.badRequest(`Cetus quote simulation failed: ${error.message}`);
  }

  let quote;
  try {
    quote = parseQuoteEvents(simulation);
  } catch (error: any) {
    throw httpErrors.internalServerError(error.message);
  }

  const inDecimals = a2b ? decimalsA : decimalsB;
  const outDecimals = a2b ? decimalsB : decimalsA;
  // Cetus amount_in is net of fee_amount. Report the user's gross input: the requested
  // amount for exact-in SELL, or net input plus fee for exact-out BUY.
  const expectedIn = byAmountIn
    ? fromRawAmount(rawAmount, inDecimals)
    : fromRawAmount(quote.amountIn + quote.fee, inDecimals);
  const expectedOut = fromRawAmount(quote.amountOut, outDecimals);
  // Price is always quote per base, regardless of which side is coin A.
  const price =
    side === 'SELL' ? (expectedIn > 0 ? expectedOut / expectedIn : 0) : expectedOut > 0 ? expectedIn / expectedOut : 0;
  const minOut = side === 'SELL' ? expectedOut * (1 - slippagePct / 100) : expectedOut;
  const maxIn = side === 'SELL' ? expectedIn : expectedIn * (1 + slippagePct / 100);

  return {
    tokenIn: a2b ? snapshot.coinTypeA : snapshot.coinTypeB,
    tokenOut: a2b ? snapshot.coinTypeB : snapshot.coinTypeA,
    amountIn: expectedIn,
    amountOut: expectedOut,
    price,
    priceImpactPct: 0,
    minAmountOut: minOut,
    maxAmountIn: maxIn,
    poolAddress: snapshot.objectId,
    slippagePct,
  } as any;
}
