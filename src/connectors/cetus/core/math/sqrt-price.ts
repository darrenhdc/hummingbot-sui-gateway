/**
 * Tick <-> sqrtPrice (Q64.64) math for Cetus CLMM.
 *
 * Ported without dependency changes from the Cetus tick-math reference tables so that tick and
 * sqrt-price values line up bit-for-bit with the on-chain `clmm_pool::tick_math` implementation.
 * The bit-decomposition constants below are the standard CLMM (Uniswap V3-style) tick constants.
 * No `@cetusprotocol/*` package is imported anywhere in this package.
 */

export const MIN_TICK_INDEX = -443636;
export const MAX_TICK_INDEX = 443636;
export const MIN_SQRT_PRICE = 4295048016n;
export const MAX_SQRT_PRICE = 79226673515401279992447579055n;

const LOG_B_2_X32 = 59543866431248n;
const LOG_B_P_ERR_MARGIN_LOWER_X64 = 184467440737095516n;
const LOG_B_P_ERR_MARGIN_UPPER_X64 = 15793534762490258745n;
const BIT_PRECISION = 14;

const ONE_96 = 79228162514264337593543950336n;

// sqrt(1.0001^2^k) constants for the positive-tick path (Q96.96 intermediate; shifted right 96).
const POSITIVE_MULTIPLIERS: Record<number, bigint> = {
  1: 79232123823359799118286999567n,
  2: 79236085330515764027303304731n,
  4: 79244008939048815603706035061n,
  8: 79259858533276714757314932305n,
  16: 79291567232598584799939703904n,
  32: 79355022692464371645785046466n,
  64: 79482085999252804386437311141n,
  128: 79736823300114093921829183326n,
  256: 80248749790819932309965073892n,
  512: 81282483887344747381513967011n,
  1024: 83390072131320151908154831281n,
  2048: 87770609709833776024991924138n,
  4096: 97234110755111693312479820773n,
  8192: 119332217159966728226237229890n,
  16384: 179736315981702064433883588727n,
  32768: 407748233172238350107850275304n,
  65536: 2098478828474011932436660412517n,
  131072: 55581415166113811149459800483533n,
  262144: 38992368544603139932233054999993551n,
};

// sqrt(1.0001^-2^k) constants for the negative-tick path (Q64.64 intermediate; shifted right 64).
const NEGATIVE_MULTIPLIERS: Record<number, bigint> = {
  1: 18445821805675392311n,
  2: 18444899583751176498n,
  4: 18443055278223354162n,
  8: 18439367220385604838n,
  16: 18431993317065449817n,
  32: 18417254355718160513n,
  64: 18387811781193591352n,
  128: 18329067761203520168n,
  256: 18212142134806087854n,
  512: 17980523815641551639n,
  1024: 17526086738831147013n,
  2048: 16651378430235024244n,
  4096: 15030750278693429944n,
  8192: 12247334978882834399n,
  16384: 8131365268884726200n,
  32768: 3584323654723342297n,
  65536: 696457651847595233n,
  131072: 26294789957452057n,
  262144: 37481735321082n,
};

function toTwos(value: bigint, width: number): bigint {
  return value < 0n ? (1n << BigInt(width)) + value : value;
}

function fromTwos(value: bigint, width: number): bigint {
  // Equivalent to bn.js `fromTwos(width)`: if the sign bit (width-1) is set, negate the
  // width-bit masked value; otherwise return the value unchanged.
  const signBit = 1n << BigInt(width - 1);
  if ((value & signBit) !== 0n) {
    const mask = (1n << BigInt(width)) - 1n;
    return -((~value & mask) + 1n);
  }
  return value;
}

function imaskn(value: bigint, bits: number): bigint {
  return value & ((1n << BigInt(bits)) - 1n);
}

function signedShiftLeft(value: bigint, shiftBy: number, bitWidth: number): bigint {
  const shifted = toTwos(value, bitWidth) << BigInt(shiftBy);
  return fromTwos(imaskn(shifted, bitWidth + 1), bitWidth);
}

function signedShiftRight(value: bigint, shiftBy: number, bitWidth: number): bigint {
  const shifted = toTwos(value, bitWidth) >> BigInt(shiftBy);
  return fromTwos(imaskn(shifted, bitWidth - shiftBy + 1), bitWidth - shiftBy);
}

function bitLength(value: bigint): number {
  return value === 0n ? 0 : value.toString(2).length;
}

function tickIndexToSqrtPricePositive(tick: number): bigint {
  let ratio = (tick & 1) !== 0 ? POSITIVE_MULTIPLIERS[1] : ONE_96;
  for (const bit of [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144]) {
    if ((tick & bit) !== 0) {
      ratio = signedShiftRight(ratio * POSITIVE_MULTIPLIERS[bit], 96, 256);
    }
  }
  return signedShiftRight(ratio, 32, 256);
}

function tickIndexToSqrtPriceNegative(tickIndex: number): bigint {
  const tick = Math.abs(tickIndex);
  let ratio = (tick & 1) !== 0 ? NEGATIVE_MULTIPLIERS[1] : 18446744073709551616n;
  for (const bit of [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144]) {
    if ((tick & bit) !== 0) {
      ratio = signedShiftRight(ratio * NEGATIVE_MULTIPLIERS[bit], 64, 256);
    }
  }
  return ratio;
}

export function tickIndexToSqrtPriceX64(tickIndex: number): bigint {
  if (!Number.isInteger(tickIndex)) throw new Error(`Tick must be an integer: ${tickIndex}`);
  if (tickIndex > MAX_TICK_INDEX || tickIndex < MIN_TICK_INDEX) {
    throw new Error(`Tick out of range [${MIN_TICK_INDEX}, ${MAX_TICK_INDEX}]: ${tickIndex}`);
  }
  return tickIndex > 0 ? tickIndexToSqrtPricePositive(tickIndex) : tickIndexToSqrtPriceNegative(tickIndex);
}

export function sqrtPriceX64ToTickIndex(sqrtPriceX64: bigint): number {
  if (sqrtPriceX64 > MAX_SQRT_PRICE || sqrtPriceX64 < MIN_SQRT_PRICE) {
    throw new Error('sqrtPrice is outside the supported range');
  }
  const msb = bitLength(sqrtPriceX64) - 1;
  const adjustedMsb = msb - 64;
  const log2pIntegerX32 = signedShiftLeft(BigInt(adjustedMsb), 32, 128);

  let bit = 0x8000000000000000n;
  let precision = 0;
  let log2pFractionX64 = 0n;
  let r = msb >= 64 ? sqrtPriceX64 >> BigInt(msb - 63) : sqrtPriceX64 << BigInt(63 - msb);
  while (bit > 0n && precision < BIT_PRECISION) {
    r = r * r;
    const rMoreThanTwo = r >> 127n;
    r = r >> BigInt(63 + Number(rMoreThanTwo));
    log2pFractionX64 += bit * rMoreThanTwo;
    bit >>= 1n;
    precision += 1;
  }

  const log2pFractionX32 = log2pFractionX64 >> 32n;
  const log2pX32 = log2pIntegerX32 + log2pFractionX32;
  const logbpX64 = log2pX32 * LOG_B_2_X32;
  const tickLow = signedShiftRight(logbpX64 - LOG_B_P_ERR_MARGIN_LOWER_X64, 64, 128);
  const tickHigh = signedShiftRight(logbpX64 + LOG_B_P_ERR_MARGIN_UPPER_X64, 64, 128);
  if (tickLow === tickHigh) return Number(tickLow);
  return tickIndexToSqrtPriceX64(Number(tickHigh)) <= sqrtPriceX64 ? Number(tickHigh) : Number(tickLow);
}
