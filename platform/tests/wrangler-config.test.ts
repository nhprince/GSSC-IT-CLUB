import { describe, expect, it } from "vitest";

import wranglerConfig from "../wrangler.jsonc?raw";

describe("wrangler preview configuration", () => {
  it("binds the dedicated preview D1 as a remote database", () => {
    const config = JSON.parse(wranglerConfig);
    const binding = config.env.preview.d1_databases.find((database: { binding: string }) => database.binding === "DB");

    expect(binding.database_id).toBe("43ba4769-0770-42de-8e56-21f4ce24cdbb");
    // The owner bootstrap tool relies on this to reach the real database, not an empty local one.
    expect(binding.remote).toBe(true);
  });

  it("keeps the default (local) environment pointed at a placeholder database", () => {
    const config = JSON.parse(wranglerConfig);
    expect(config.d1_databases[0].database_id).toBe("00000000-0000-0000-0000-000000000000");
    expect(config.d1_databases[0].remote).toBeUndefined();
  });
});
