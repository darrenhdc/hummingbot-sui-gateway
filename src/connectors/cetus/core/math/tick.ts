export function assertTickSpacing(tickSpacing: number): void {
  if (!Number.isSafeInteger(tickSpacing) || tickSpacing <= 0) {
    throw new Error(`Invalid tick spacing: ${tickSpacing}`);
  }
}

export function alignTickDown(tick: number, tickSpacing: number): number {
  assertTickSpacing(tickSpacing);
  return Math.floor(tick / tickSpacing) * tickSpacing || 0;
}

export function alignTickUp(tick: number, tickSpacing: number): number {
  assertTickSpacing(tickSpacing);
  return Math.ceil(tick / tickSpacing) * tickSpacing || 0;
}

export function tickToU32(tick: number): number {
  if (!Number.isSafeInteger(tick)) throw new Error(`Tick must be a safe integer: ${tick}`);
  return Number(BigInt.asUintN(32, BigInt(tick)));
}

export function u32ToTick(value: number | bigint): number {
  return Number(BigInt.asIntN(32, BigInt(value)));
}
