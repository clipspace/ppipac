export function manifestId(input: {
  launchAsset?: { hash?: string } | null;
  assets?: Array<{ hash?: string } | null>;
}): string;
