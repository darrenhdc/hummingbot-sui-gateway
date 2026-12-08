/**
 * Cetus CLMM connector configuration.
 *
 * `allowedPools` is deliberately scoped per network: the same 64-hex object id means different
 * objects on mainnet and testnet, and a whitelist that mixes the two silently permits the wrong
 * venue. See docs/01-cetus-move-surface.md §7 (Errata).
 */
export interface CetusNetworkSettings {
  allowedPools: string[];
  allowedTokenTypes: string[];
}

export interface CetusConfig {
  slippagePct: number;
  maxSwapNotionalUsd: number;
  maxPositionNotionalUsd: number;
  minGasReserveSui: number;
  networks: Record<string, CetusNetworkSettings>;
}

export const CetusConfigDefaults: CetusConfig = {
  slippagePct: 1,
  maxSwapNotionalUsd: 1000,
  maxPositionNotionalUsd: 1000,
  minGasReserveSui: 0.05,
  networks: {
    mainnet: {
      allowedPools: ['0xb8d7d9e66a60c239e7a60110efcf8de6c705580ed924d0dde141f4a0e2c90105'],
      allowedTokenTypes: [
        '0x2::sui::SUI',
        '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
      ],
    },
    testnet: {
      allowedPools: ['0x19458604390336f01091af2a3747b82815035e664f40b0ef48a1469619089874'],
      allowedTokenTypes: [
        '0x2::sui::SUI',
        '0x0588cff9a50e0eaf4cd50d337c1a36570bc1517793fd3303e1513e8ad4d2aa96::usdc::USDC',
      ],
    },
    devnet: {
      allowedPools: [],
      allowedTokenTypes: ['0x2::sui::SUI'],
    },
  },
};

export const CetusConfig = CetusConfigDefaults;
