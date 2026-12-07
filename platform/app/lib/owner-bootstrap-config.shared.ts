/**
 * The committed wrangler config must NEVER mark the preview database as remote:
 * the test suite and the deploy workflow both run with CLOUDFLARE_ENV=preview,
 * and a remote binding would point automated tests at the real preview data.
 *
 * Only the operator-run owner bootstrap tool needs the real database, so it
 * derives a temporary config with the binding marked remote, uses it, and
 * deletes it. Without the flag wrangler silently opens an empty LOCAL database.
 */

export interface D1Binding {
  binding: string;
  database_id: string;
  remote?: boolean;
  [key: string]: unknown;
}

export interface WranglerConfigLike {
  env?: { preview?: { d1_databases?: D1Binding[]; [key: string]: unknown }; [key: string]: unknown };
  [key: string]: unknown;
}

export function derivePreviewRemoteConfig<T extends WranglerConfigLike>(
  config: T,
  expectedDatabaseId: string,
): T {
  const databases = config.env?.preview?.d1_databases;
  const index = databases?.findIndex((database) => database.binding === "DB") ?? -1;
  if (!databases || index < 0 || databases[index].database_id !== expectedDatabaseId) {
    throw new Error(
      "The preview D1 binding in platform/wrangler.jsonc does not match the dedicated GSSC preview database. Refusing to continue.",
    );
  }

  const derived = structuredClone(config);
  const binding = derived.env!.preview!.d1_databases![index];
  binding.remote = true;

  // Defence in depth: the derived copy must really be remote before it is used.
  if (binding.remote !== true || binding.database_id !== expectedDatabaseId) {
    throw new Error("Could not derive a remote preview configuration. Refusing to continue.");
  }
  return derived;
}
