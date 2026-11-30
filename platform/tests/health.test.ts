import { describe, expect, it } from "vitest";
import { loader } from "../app/routes/health";

describe("platform health endpoint", () => {
  it("returns a no-store health response", async () => {
    const response = loader();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({
      status: "ok",
      service: "gssc-it-club-platform",
      phase: "foundation",
    });
  });
});
