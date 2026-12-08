# Verified mainnet evidence

## Verification scope

- Network: Sui mainnet.
- Implementation baseline: `1fc9c39`.
- Historical transaction evidence re-verified at `2026-12-08T10:33:06Z` with read-only gRPC ledger lookups.
- No wallet file, private key, signing operation, or broadcast was used for this verification.

Publishing a transaction digest makes its sender wallet publicly linkable through an explorer. Wallet addresses are intentionally not reproduced in this document.

## Historical mainnet writes

All six transactions returned `SUCCESS`. The table lists Cetus Move calls; helper `coin::zero` calls are omitted.

| Operation | UTC timestamp | Checkpoint | Cetus Move calls | Transaction digest |
|---|---:|---:|---|---|
| Open position with liquidity | 2026-12-08 08:53:30.293 | 353656298 | `pool_script_v2::open_position_with_liquidity_by_fix_coin` | [`9oc3XkzBdHPnERn1pdUgWzZbXsNyLwXuqDwFjw9vDNop`](https://suivision.xyz/txblock/9oc3XkzBdHPnERn1pdUgWzZbXsNyLwXuqDwFjw9vDNop) |
| Add liquidity | 2026-12-08 08:53:37.943 | 353656329 | `pool_script_v2::add_liquidity_by_fix_coin` | [`92HZ1utLMRnwxRnvehFSPdHGYBTcEw18g4NzSWdxKvqR`](https://suivision.xyz/txblock/92HZ1utLMRnwxRnvehFSPdHGYBTcEw18g4NzSWdxKvqR) |
| Remove 50% liquidity | 2026-12-08 08:53:44.816 | 353656357 | `pool_script::remove_liquidity` | [`H2uWDGMrZ3DweG3KGXbQncUFog4KFAavTYbTdDcvQeX3`](https://suivision.xyz/txblock/H2uWDGMrZ3DweG3KGXbQncUFog4KFAavTYbTdDcvQeX3) |
| Close position | 2026-12-08 08:53:51.944 | 353656386 | `remove_liquidity`, `collect_fee`, `collect_reward` twice, `close_position` | [`6GEPwkjjm9kgB2quSo3xTg3KhEjiRbRJ62MTzHAGk3Gq`](https://suivision.xyz/txblock/6GEPwkjjm9kgB2quSo3xTg3KhEjiRbRJ62MTzHAGk3Gq) |
| Swap USDC to SUI | 2026-12-08 08:42:42.858 | 353653647 | `pool_script_v2::swap_a2b` | [`2iXbWANGkNYxAyarzqQCsbL7xRE3VdDbf61rxuCoeLUS`](https://suivision.xyz/txblock/2iXbWANGkNYxAyarzqQCsbL7xRE3VdDbf61rxuCoeLUS) |
| Swap SUI to USDC | 2026-12-08 08:42:47.476 | 353653666 | `pool_script_v2::swap_b2a` | [`4Km6gpPhpZZqsnKE6yRB8rtLc7wcjKgAq4AAJZ37ZvsP`](https://suivision.xyz/txblock/4Km6gpPhpZZqsnKE6yRB8rtLc7wcjKgAq4AAJZ37ZvsP) |

These are development-time transactions. They prove execution of the listed calls, not every current response field or every current code path. No mainnet write transaction was broadcast while preparing the clean alpha release.

## Current read-only smoke coverage

The release-candidate checks cover:

- Sui transaction polling, including BigInt-safe checkpoint serialization and a populated transaction checkpoint.
- SUI/USDC and USDC/SUI quotes in both SELL and BUY directions, with token direction and exact-out BUY amounts checked.
- Pool and position read helpers without signing.
- The same generated OpenAPI document served by the real Fastify routes.

The latest BUY exact-out execute PTB is covered by unit tests but **has not been broadcast on mainnet**. Historical exact-in swaps must not be presented as validation of that new path.
