/**
 * Sui network configuration.
 *
 * Sui retired JSON-RPC on public full nodes in 2026; every read/write in this adapter therefore
 * targets the GraphQL or gRPC endpoint. `wrap`/`unwrap` have no Sui equivalent (Sui has no
 * native-wrapped asset, and coin merging/splitting is a different operation), so those chain
 * routes are deliberately not registered.
 */
export interface SuiNetworkConfig {
  network: string;
  graphqlUrl: string;
  grpcUrl: string;
  chainId: string;
  nativeCurrencySymbol: string;
  /** Chain ID numbers as used in Sui's `chainId` BCS field (not the identifier string). */
  numericChainId: number;
  defaultNetwork: string;
}

export const suiNetworks = ['mainnet', 'testnet', 'devnet'] as const;

const MAINNET: SuiNetworkConfig = {
  network: 'mainnet',
  graphqlUrl: 'https://graphql.mainnet.sui.io/graphql',
  grpcUrl: 'https://fullnode.mainnet.sui.io:443',
  chainId: 'mainnet',
  nativeCurrencySymbol: 'SUI',
  numericChainId: 1,
  defaultNetwork: 'mainnet',
};

const TESTNET: SuiNetworkConfig = {
  network: 'testnet',
  graphqlUrl: 'https://graphql.testnet.sui.io/graphql',
  grpcUrl: 'https://fullnode.testnet.sui.io:443',
  chainId: 'testnet',
  nativeCurrencySymbol: 'SUI',
  numericChainId: 2,
  defaultNetwork: 'testnet',
};

const DEVNET: SuiNetworkConfig = {
  ...TESTNET,
  network: 'devnet',
  graphqlUrl: 'https://graphql.devnet.sui.io/graphql',
  grpcUrl: 'https://fullnode.devnet.sui.io:443',
  chainId: 'devnet',
  numericChainId: 3,
  defaultNetwork: 'devnet',
};

const NETWORK_CONFIGS: Record<string, SuiNetworkConfig> = {
  mainnet: MAINNET,
  testnet: TESTNET,
  devnet: DEVNET,
};

export function getNetworkConfig(network: string): SuiNetworkConfig {
  const config = NETWORK_CONFIGS[network];
  if (!config) throw new Error(`Unsupported Sui network: ${network}`);
  return config;
}

export const networks: readonly string[] = suiNetworks;

export function getDefaultNetwork(): string {
  const configured = ConfigManagerV2.getInstance().get('sui.defaultNetwork');
  return typeof configured === 'string' && configured ? configured : 'mainnet';
}

export function getDefaultWallet(): string | undefined {
  const configured = ConfigManagerV2.getInstance().get('sui.defaultWallet');
  return typeof configured === 'string' && configured ? configured : undefined;
}
import { ConfigManagerV2 } from '../../services/config-manager-v2';
