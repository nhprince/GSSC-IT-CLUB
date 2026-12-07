import { describe, expect, it } from "vitest";

import wranglerConfig from "../wrangler.jsonc?raw";

describe("wrangler preview configuration", () => {
  it("binds the dedicated preview D1 but never marks it remote", () => {
    const config = JSON.parse(wranglerConfig);
    const binding = config.env.preview.d1_databases.find((database: { binding: string }) => database.binding === "DB");

    expect(binding.database_id).toBe("43ba4769-0770-42de-8e56-21f4ce24cdbb");
    // The test suite and the deploy workflow both run with CLOUDFLARE_ENV=preview. A remote
    // binding would point automated tests at the REAL preview database (or fail without a
    // token). Only the operator-run owner tool derives a temporary remote config.
    expect(binding.remote).toBeUndefined();
  });

  it("keeps the default (local) environment pointed at a placeholder database", () => {
    const config = JSON.parse(wranglerConfig);
    expect(config.d1_databases[0].database_id).toBe("00000000-0000-0000-0000-000000000000");
    expect(config.d1_databases[0].remote).toBeUndefined();
  });

  it("never marks any binding in any environment as remote", () => {
    expect(wranglerConfig).not.toMatch(/"remote"\s*:\s*true/);
  });
});
