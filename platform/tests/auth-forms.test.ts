import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { isSameOrigin, safeNextPath } from "../app/lib/auth-forms.server";
import { requireVerifiedUser } from "../app/lib/require-user.server";

describe("post-sign-in destination", () => {
  it("accepts ordinary same-site paths, including query strings", () => {
    expect(safeNextPath("/admin/applications")).toBe("/admin/applications");
    expect(safeNextPath("/admin/applications?status=all&q=ab")).toBe("/admin/applications?status=all&q=ab");
    expect(safeNextPath("/admin/members/abc-123#history")).toBe("/admin/members/abc-123#history");
  });

  it("falls back to the roster for anything that could leave the site or loop", () => {
    const fallback = "/admin/members";
    for (const hostile of [
      "https://evil.example/phish",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "admin/members",
      "/admin\r\nSet-Cookie: x=1",
      "/sign-in",
      "/sign-in?next=/admin",
      "/sign-out",
      "/forgot-password",
      "/reset-password?token=abc",
      "/api/auth/sign-out",
      "",
      "/" + "a".repeat(600),
    ]) {
      expect(safeNextPath(hostile)).toBe(fallback);
    }
    expect(safeNextPath(null)).toBe(fallback);
    expect(safeNextPath(undefined)).toBe(fallback);
  });
});

describe("same-origin guard", () => {
  it("allows same-origin and header-less requests, rejects cross-site posts", () => {
    const make = (origin?: string) =>
      new Request("https://club.example/sign-in", { method: "POST", headers: origin ? { origin } : {} });
    expect(isSameOrigin(make("https://club.example"))).toBe(true);
    expect(isSameOrigin(make())).toBe(true);
    expect(isSameOrigin(make("https://evil.example"))).toBe(false);
    expect(isSameOrigin(make("http://club.example"))).toBe(false);
  });
});

describe("unauthenticated access", () => {
  const authEnv = {
    ...env,
    BETTER_AUTH_SECRET: "unit-test-secret-unit-test-secret-1234",
    BETTER_AUTH_URL: "https://club.example",
  } as unknown as CloudflareEnvironment;

  async function thrown(request: Request) {
    try {
      await requireVerifiedUser(authEnv, request);
    } catch (error) {
      return error as Response;
    }
    throw new Error("Expected requireVerifiedUser to reject an unauthenticated request.");
  }

  it("sends a browser navigation to sign-in and remembers where it was going", async () => {
    const response = await thrown(new Request("https://club.example/admin/applications?status=all"));
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/sign-in?next=%2Fadmin%2Fapplications%3Fstatus%3Dall");
  });

  it("keeps a plain 401 for form posts and other non-navigation requests", async () => {
    const response = await thrown(new Request("https://club.example/admin/applications/x", { method: "POST" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("Location")).toBeNull();
  });
});
