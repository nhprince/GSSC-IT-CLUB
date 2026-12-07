import { describe, expect, it } from "vitest";

import { derivePreviewRemoteConfig } from "../app/lib/owner-bootstrap-config.shared";
import wranglerConfig from "../wrangler.jsonc?raw";

const PREVIEW_ID = "43ba4769-0770-42de-8e56-21f4ce24cdbb";

describe("derived remote configuration for the owner bootstrap tool", () => {
  it("marks only the preview DB binding as remote and leaves everything else intact", () => {
    const original = JSON.parse(wranglerConfig);
    const derived = derivePreviewRemoteConfig(original, PREVIEW_ID);

    const binding = derived.env.preview.d1_databases.find((database: { binding: string }) => database.binding === "DB");
    expect(binding.remote).toBe(true);
    expect(binding.database_id).toBe(PREVIEW_ID);

    // Everything except that one flag is identical to the committed configuration.
    const stripped = structuredClone(derived);
    delete stripped.env.preview.d1_databases.find((database: { binding: string }) => database.binding === "DB").remote;
    expect(stripped).toEqual(original);
  });

  it("does not modify the configuration it was given", () => {
    const original = JSON.parse(wranglerConfig);
    const before = JSON.stringify(original);
    derivePreviewRemoteConfig(original, PREVIEW_ID);
    expect(JSON.stringify(original)).toBe(before);
    expect(before).not.toMatch(/"remote"\s*:\s*true/);
  });

  it("refuses a configuration that does not point at the dedicated preview database", () => {
    const original = JSON.parse(wranglerConfig);
    expect(() => derivePreviewRemoteConfig(original, "00000000-0000-0000-0000-000000000000")).toThrow(/does not match/);

    const wrong = JSON.parse(wranglerConfig);
    wrong.env.preview.d1_databases[0].database_id = "11111111-1111-1111-1111-111111111111";
    expect(() => derivePreviewRemoteConfig(wrong, PREVIEW_ID)).toThrow(/does not match/);

    expect(() => derivePreviewRemoteConfig({}, PREVIEW_ID)).toThrow(/does not match/);
    expect(() => derivePreviewRemoteConfig({ env: { preview: { d1_databases: [] } } }, PREVIEW_ID)).toThrow(/does not match/);
  });
});
