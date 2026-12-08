# Cetus alpha guide

## Scope

This unofficial alpha adds Sui chain support and a Cetus CLMM connector to Hummingbot Gateway v2.18.0. It is intended for development, read-only evaluation, and small dedicated-wallet experiments. It has not been security-audited or validated end-to-end with the Hummingbot client.

## Install and start

Requirements: Node.js 22+, pnpm 11, Python 3, and a C++ toolchain for native dependencies.

```bash
corepack enable
corepack prepare pnpm@11 --activate
corepack pnpm install --frozen-lockfile
mkdir -p conf
cp -R src/templates/* conf/
corepack pnpm run typecheck
corepack pnpm run build
corepack pnpm start --passphrase=<PASSPHRASE> --dev
```

The templates include Sui networks and the Cetus USDC/SUI pool configuration. Use a strong passphrase and keep development HTTP on localhost. Never expose an unauthenticated Gateway to a public network.

Open `http://localhost:15888/docs` for interactive API documentation.

## Wallet handling

Use a new, dedicated wallet with no meaningful funds. Do not use a long-term main wallet. Cetus quote simulation currently resolves a default Sui wallet as the sender even though it does not sign or broadcast a transaction. Configure wallets through the existing Gateway wallet API and set the Sui default before using quotes.

Never paste a private key into shell history, issue trackers, chat, logs, or documentation. Gateway write routes sign and broadcast transactions; a read request and a write request are not interchangeable.

## Swap semantics

For both quote and execute routes, `amount` is the base-token amount and `price` is quote per base. `amountIn` is the gross user input including the Cetus pool fee.

- `SELL`: sell base for quote using **exact-in**. `amount` is the exact base input. Quote slippage reduces `minAmountOut`.
- `BUY`: buy base with quote using **exact-out**. `amount` is the exact base output. Quote slippage increases `maxAmountIn`.
- The base token may be coin A or coin B in the Cetus pool. Symbol and full coin-type inputs are resolved against the selected pool; a mismatched base/quote pair is rejected.

### Read-only SELL quote

```bash
curl --get 'http://localhost:15888/trading/clmm/quote-swap' \
  --data-urlencode 'chainNetwork=sui-mainnet' \
  --data-urlencode 'connector=cetus' \
  --data-urlencode 'baseToken=SUI' \
  --data-urlencode 'quoteToken=USDC' \
  --data-urlencode 'amount=0.01' \
  --data-urlencode 'side=SELL' \
  --data-urlencode 'slippagePct=1' \
  --data-urlencode 'poolAddress=0xb8d7d9e66a60c239e7a60110efcf8de6c705580ed924d0dde141f4a0e2c90105'
```

Change `side=BUY` for an exact-out quote. A successful `execute-swap` request signs and broadcasts; do not substitute that endpoint in this example.

### Execution response limits

- Successful BUY execution returns the requested base `amountOut`.
- BUY `amountIn` and reported balance changes are estimates from the current pool price, not parsed on-chain fills.
- SELL execution currently reports `amountOut: 0` because actual output is not parsed from transaction effects. Use `quote-swap` first for an estimate.

## Validation

Run the same checks as CI:

```bash
corepack pnpm exec eslint src test
corepack pnpm run typecheck
corepack pnpm run build
corepack pnpm generate:openapi
GATEWAY_TEST_MODE=dev NODE_OPTIONS=--max-old-space-size=4096 \
  corepack pnpm exec jest --runInBand \
  --testPathPattern='test/(trading|chains|services|connectors/cetus)/'
```

After building, run the optional read-only pool smoke test:

```bash
node verify-mainnet.js
```

To include balance and owned-position reads for an address you deliberately choose to use:

```bash
SUI_VERIFY_ADDRESS=<SUI_ADDRESS> node verify-mainnet.js
```

No environment variable is required for the pool-only check. The script never signs or broadcasts a transaction.

See [known limitations](known-limitations.md) and [verified mainnet evidence](verified-mainnet.md).
