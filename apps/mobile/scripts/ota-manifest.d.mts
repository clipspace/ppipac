export function manifestId(input: {
  launchAsset?: { hash?: string } | null;
  assets?: Array<{ hash?: string } | null>;
}): string;

export function routeContextKey(relativePath: string): string;

export function validateBundleStrings(input: {
  requiredRoutes?: string[];
  requiredMarkers?: string[];
  contains: (needle: string) => boolean;
  source?: string;
}): { routes: number; markers: number };

export interface ExpoPublicConfig {
  name?: string;
  slug?: string;
  version?: string;
  sdkVersion?: string;
  runtimeVersion?: string | { policy?: string };
  scheme?: string | string[];
  orientation?: string;
  platforms?: string[];
  android?: Record<string, unknown>;
  ios?: Record<string, unknown>;
}

export function buildExpoClient(config: ExpoPublicConfig): Record<string, unknown>;

export function validateExpoClient(
  config: ExpoPublicConfig,
  expoClient: Record<string, unknown> | null | undefined,
): void;
