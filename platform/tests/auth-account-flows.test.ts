import { env } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createAuth } from "../app/lib/auth.server";
import { callAuth, cookiesFrom, errorCode } from "../app/lib/auth-forms.server";

const ORIGIN = "https://club.example";
const sent: Array<{ to: string[]; text: string }> = [];

const authEnv = {
  ...env,
  BETTER_AUTH_SECRET: "unit-test-secret-unit-test-secret-1234",
  BETTER_AUTH_URL: ORIGIN,
  RESEND_API_KEY: "test-key",
  EMAIL_FROM: "GSSC IT Club <no-reply@club.example>",
} as unknown as CloudflareEnvironment;

function page(path: string, cookie?: string) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: cookie ? { cookie, "user-agent": "vitest" } : { "user-agent": "vitest" },
  });
}

async function createUser(id: string, email: string, password: string, verified = true) {
  const db = env.DB!;
  const now = Date.now();
  await db
    .prepare(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(id, `Name of ${id}`, email, verified ? 1 : 0, now, now)
    .run();
  await db
    .prepare(`INSERT OR IGNORE INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)`)
    .bind(`${id}-credential`, id, id, await hashPassword(password), now, now)
    .run();
}

beforeAll(async () => {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("api.resend.com")) {
      const body = JSON.parse(String(init?.body));
      sent.push({ to: body.to, text: body.text });
      return new Response("{}", { status: 200 });
    }
    return realFetch(input, init);
  });
  await createUser("flow-ok", "flow-ok@example.test", "Old-Password-Value-1");
  await createUser("flow-unverified", "flow-unverified@example.test", "Old-Password-Value-1", false);
});

afterEach(() => {
  sent.length = 0;
});

describe("sign-in, sign-out and password reset through the helpers the pages use", () => {
  it("signs in, issues a session cookie, recognizes the session, and signs out", async () => {
    const auth = createAuth(authEnv)!;
    const response = (await callAuth(authEnv, page("/sign-in"), "/api/auth/sign-in/email", {
      email: "flow-ok@example.test",
      password: "Old-Password-Value-1",
    }))!;
    expect(response.status).toBe(200);

    const headers = cookiesFrom(response);
    const cookies = headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    expect(cookies.join(";")).toMatch(/HttpOnly/i);
    expect(cookies.join(";")).toMatch(/SameSite=Lax/i);
    expect(headers.get("Cache-Control")).toBe("no-store");

    const cookieHeader = cookies.map((cookie) => cookie.split(";")[0]).join("; ");
    const session = await auth.api.getSession({ headers: new Headers({ cookie: cookieHeader }) });
    expect(session?.user.id).toBe("flow-ok");

    const out = (await callAuth(authEnv, page("/sign-out", cookieHeader), "/api/auth/sign-out", {}))!;
    expect(out.status).toBe(200);
    const after = await auth.api.getSession({ headers: new Headers({ cookie: cookieHeader }) });
    expect(after).toBeNull();
  });

  it("answers wrong passwords and unknown accounts identically", async () => {
    const wrong = (await callAuth(authEnv, page("/sign-in"), "/api/auth/sign-in/email", {
      email: "flow-ok@example.test",
      password: "definitely-not-it-123",
    }))!;
    const unknown = (await callAuth(authEnv, page("/sign-in"), "/api/auth/sign-in/email", {
      email: "nobody@example.test",
      password: "definitely-not-it-123",
    }))!;
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await errorCode(wrong)).toBe(await errorCode(unknown));
  });

  it("refuses an unverified account and sends a fresh verification email", async () => {
    const response = (await callAuth(authEnv, page("/sign-in"), "/api/auth/sign-in/email", {
      email: "flow-unverified@example.test",
      password: "Old-Password-Value-1",
    }))!;
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe("EMAIL_NOT_VERIFIED");
    expect(response.headers.getSetCookie()).toHaveLength(0);
    expect(sent.some((mail) => mail.to.includes("flow-unverified@example.test") && /verify/i.test(mail.text))).toBe(true);
  });

  it("completes a genuine password reset and invalidates the old password and the link", async () => {
    const auth = createAuth(authEnv)!;
    const requested = (await callAuth(authEnv, page("/forgot-password"), "/api/auth/request-password-reset", {
      email: "flow-ok@example.test",
      redirectTo: `${ORIGIN}/reset-password`,
    }))!;
    expect(requested.status).toBe(200);
    expect(sent).toHaveLength(1);

    const link = /https:\/\/club\.example\/api\/auth\/reset-password\/\S+/.exec(sent[0].text)?.[0];
    expect(link).toBeTruthy();

    // The browser follows the emailed link; it must land on our reset page with the token.
    const followed = await auth.handler(new Request(link!, { redirect: "manual" }));
    expect(followed.status).toBe(302);
    const landing = new URL(followed.headers.get("location")!);
    expect(landing.origin + landing.pathname).toBe(`${ORIGIN}/reset-password`);
    const token = landing.searchParams.get("token")!;
    expect(token).toBeTruthy();

    const reset = (await callAuth(authEnv, page("/reset-password"), "/api/auth/reset-password", {
      newPassword: "New-Password-Value-77",
      token,
    }))!;
    expect(reset.status).toBe(200);

    const withNew = (await callAuth(authEnv, page("/sign-in"), "/api/auth/sign-in/email", {
      email: "flow-ok@example.test",
      password: "New-Password-Value-77",
    }))!;
    const withOld = (await callAuth(authEnv, page("/sign-in"), "/api/auth/sign-in/email", {
      email: "flow-ok@example.test",
      password: "Old-Password-Value-1",
    }))!;
    expect(withNew.status).toBe(200);
    expect(withOld.status).toBe(401);

    const reused = (await callAuth(authEnv, page("/reset-password"), "/api/auth/reset-password", {
      newPassword: "Yet-Another-Value-9999",
      token,
    }))!;
    expect(reused.status).toBe(400);
  });

  it("does not reveal whether an address has an account when asked to reset", async () => {
    const real = (await callAuth(authEnv, page("/forgot-password"), "/api/auth/request-password-reset", {
      email: "flow-ok@example.test",
      redirectTo: `${ORIGIN}/reset-password`,
    }))!;
    const ghost = (await callAuth(authEnv, page("/forgot-password"), "/api/auth/request-password-reset", {
      email: "ghost@example.test",
      redirectTo: `${ORIGIN}/reset-password`,
    }))!;
    expect(real.status).toBe(ghost.status);
    expect(await real.text()).toBe(await ghost.text());
  });

  it("rejects reset requests that name another site as the destination", async () => {
    const response = (await callAuth(authEnv, page("/forgot-password"), "/api/auth/request-password-reset", {
      email: "flow-ok@example.test",
      redirectTo: "https://evil.example/steal",
    }))!;
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(sent.some((mail) => mail.text.includes("evil.example"))).toBe(false);
  });
});
