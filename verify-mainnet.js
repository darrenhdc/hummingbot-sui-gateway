/* Mainnet read-only verification for the Sui + Cetus connector.
   Runs against the compiled core; touches nothing that moves funds. */
const path = require('path');
const base = path.join(__dirname, 'dist/connectors/cetus/core');

const { NETWORKS } = require(path.join(base, 'config'));
const { readPool, listPositionsOwned } = require(path.join(base, 'ptb/pool'));
const { SuiGraphQLClient } = require('@mysten/sui/graphql');

const MAINNET_POOL = '0xb8d7d9e66a60c239e7a60110efcf8de6c705580ed924d0dde141f4a0e2c90105';
const WALLET = process.env.SUI_VERIFY_ADDRESS;

(async () => {
  const cfg = NETWORKS.mainnet;
  const graphql = new SuiGraphQLClient({ network: 'mainnet', url: cfg.graphqlUrl });

  console.log('=== 1. pool snapshot (read-only) ===');
  const pool = await readPool(graphql, MAINNET_POOL);
  console.log(JSON.stringify({
    objectId: pool.objectId,
    coinTypeA: pool.coinTypeA,
    coinTypeB: pool.coinTypeB,
    tickSpacing: pool.tickSpacing,
    feeRate: pool.feeRate,
    liquidity: pool.liquidity.toString(),
    currentTick: pool.currentTick,
    rewarderCount: pool.rewardCoinTypes.length,
    rewardCoinTypes: pool.rewardCoinTypes,
  }, null, 2));

  if (WALLET) {
    console.log('\n=== 2. SUI balance (read-only) ===');
    const bal = await graphql.query({
      query: `query B($o: SuiAddress!) { address(address: $o) { balance(coinType: "0x2::sui::SUI") { totalBalance } } }`,
      variables: { o: WALLET },
    });
    const raw = bal.data?.address?.balance?.totalBalance ?? '0';
    console.log(JSON.stringify({ address: WALLET, suiMist: raw, sui: Number(raw) / 1e9 }, null, 2));

    console.log('\n=== 3. positions owned (read-only) ===');
    const positions = await listPositionsOwned(graphql, WALLET, cfg.clmmPool.positionType);
    console.log(JSON.stringify({ count: positions.length, ids: positions.map((p) => p.objectId) }, null, 2));
  } else {
    console.log('\nSkipping account reads. Set SUI_VERIFY_ADDRESS to opt in.');
  }

  console.log('\nMAINNET_READ_ONLY_VERIFICATION_OK');
})().catch((error) => {
  console.error('VERIFICATION_FAILED', error && error.message ? error.message : error);
  process.exit(1);
});
