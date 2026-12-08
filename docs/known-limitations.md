# Known limitations

This is `v0.1.0-alpha`, not a production release.

## Correctness and reporting

- BUY execution uses exact-out, but `amountIn` and balance changes are estimates from current pool price rather than parsed on-chain balance changes.
- SELL execution does not parse actual output and returns `amountOut: 0`.
- Some add/remove/close liquidity paths do not yet expose complete slippage and minimum-output controls. Close responses still contain hard-coded zero amount/fee fields, and quote `priceImpactPct` is currently zero.
- Floating-point arithmetic is used for some estimates and limits. Extreme values, rounding, and low-liquidity pools need additional validation.

## Transaction safety

- Configured notional limits are not comprehensively enforced.
- Concurrency, replay, and stale-index protections are incomplete.
- Gas coin selection and fixed gas budgets need broader testing.
- Some transaction lookup errors are collapsed into a null result, which can make failure diagnosis harder.
- The newest BUY exact-out execute PTB has unit tests only. It has not been broadcast in a mainnet write transaction.

## Compatibility and operations

- No security audit has been performed.
- Hummingbot client end-to-end integration has not been validated.
- Mainnet write evidence covers specific historical development transactions only; it does not prove every current code path or response field.
- The CI regression subset is not the complete upstream test suite, and most Sui/Cetus tests use mocks.
- Sui and Cetus are not accepted upstream Hummingbot core networks/connectors. This fork is maintained independently.

Use read-only routes first, then test writes only with a dedicated wallet and amounts you can afford to lose.
