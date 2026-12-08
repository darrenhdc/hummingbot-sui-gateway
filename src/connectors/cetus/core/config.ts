import type { NetworkConfig, NetworkName } from './types';

export const SUI_COIN_TYPE = '0x2::sui::SUI';
export const CLOCK_OBJECT_ID = '0x0000000000000000000000000000000000000000000000000000000000000006';

export const NETWORKS: Record<NetworkName, NetworkConfig> = {
  mainnet: {
    network: 'mainnet',
    graphqlUrl: 'https://graphql.mainnet.sui.io/graphql',
    grpcUrl: 'https://fullnode.mainnet.sui.io:443',
    integrate: {
      packageId: '0x996c4d9480708fb8b92aa7acf819fb0497b5ec8e65ba06601cae2fb6db3312c3',
      // Mainnet packages have been upgraded past SDK 5.4.0. The on-chain
      // GlobalConfig (0xdaa462...) has package_version = 15, and
      // config::checked_package_version aborts unless the clmm_pool package
      // version matches it. Package dependencies are pinned at publish time, so
      // integrate and clmmPool must be a matched pair: integrate v17 links
      // clmm_pool v15 (v15/v16 link v14 and abort with code 10).
      publishedAt: '0x9ee0534b703b14457aee7698ea3a07a5080f954ed2b7e9910fbb7a55506824fa',
    },
    clmmPool: {
      packageId: '0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb',
      publishedAt: '0x260693ec785a6e6c9d81d58c7d2ff72f1288ae0fa6a9725abe05a6478b11f084',
      globalConfigId: '0xdaa46292632c3c4d8f31f23ea0f9b36a28ff3677e9684980e4438403a67a3d8f',
      globalVaultId: '0xce7bceef26d3ad1f6d9b6f13a953f053e6ed3ca77907516481ce99ae8e588f2b',
      positionType: '0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::position::Position',
    },
    pools: {
      usdcSui: {
        objectId: '0xb8d7d9e66a60c239e7a60110efcf8de6c705580ed924d0dde141f4a0e2c90105',
        coinTypeA: '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
        coinTypeB: SUI_COIN_TYPE,
        tickSpacing: 60,
      },
    },
  },
  testnet: {
    network: 'testnet',
    graphqlUrl: 'https://graphql.testnet.sui.io/graphql',
    grpcUrl: 'https://fullnode.testnet.sui.io:443',
    integrate: {
      packageId: '0x2918cf39850de6d5d94d8196dc878c8c722cd79db659318e00bff57fbb4e2ede',
      // Testnet GlobalConfig (0x9774e3...) has package_version = 1, so the
      // clmm_pool package must be v1. integrate v1 is the version that links
      // clmm_pool v1; later integrate versions link v3/v4 and abort with code 10.
      publishedAt: '0x2918cf39850de6d5d94d8196dc878c8c722cd79db659318e00bff57fbb4e2ede',
    },
    clmmPool: {
      packageId: '0x0c7ae833c220aa73a3643a0d508afa4ac5d50d97312ea4584e35f9eb21b9df12',
      publishedAt: '0x0c7ae833c220aa73a3643a0d508afa4ac5d50d97312ea4584e35f9eb21b9df12',
      globalConfigId: '0x9774e359588ead122af1c7e7f64e14ade261cfeecdb5d0eb4a5b3b4c8ab8bd3e',
      globalVaultId: '0xf78d2ee3c312f298882cb680695e5e8c81b1d441a646caccc058006c2851ddea',
      positionType: '0x0c7ae833c220aa73a3643a0d508afa4ac5d50d97312ea4584e35f9eb21b9df12::position::Position',
    },
    pools: {
      usdcSui: {
        objectId: '0x19458604390336f01091af2a3747b82815035e664f40b0ef48a1469619089874',
        coinTypeA: '0x0588cff9a50e0eaf4cd50d337c1a36570bc1517793fd3303e1513e8ad4d2aa96::usdc::USDC',
        coinTypeB: SUI_COIN_TYPE,
        tickSpacing: 20,
      },
    },
    usdcFaucet: {
      packageId: '0x0588cff9a50e0eaf4cd50d337c1a36570bc1517793fd3303e1513e8ad4d2aa96',
      supplyId: '0xd117614756fb900988e5f540b9a4a5b5345845be6ff8a09d9e96a5cae5092bb3',
    },
  },
};
