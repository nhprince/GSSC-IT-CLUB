#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";

import { createBootstrapAuth } from "../app/lib/auth.server.ts";
import {
  assertBootstrapEnvironment,
  completePlatformOwnerBootstrap,
  issuePlatformOwnerBootstrapChallenge,
} from "../app/lib/platform-owner-bootstrap.server.ts";

function parseFlags(args) {
  const flags = new Map();
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!key.startsWith("--")) {
      throw new Error(`Unexpected argument: ${key}`);
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${key}`);
    }
    flags.set(key, value);
    index += 1;
  }
  return flags;
}

function requiredFlag(flags, name) {
  const value = flags.get(name)?.trim();
  if (!value) throw new Error(`Required flag: ${name}`);
  return value;
}

function promptLine(label) {
  const terminal = createInterface({ input: stdin, output: stdout });
  return terminal.question(label).finally(() => terminal.close());
}

function promptHidden(label) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("A real interactive terminal is required for secret input.");
  }

  stdout.write(label);
  stdin.setRawMode(true);
  stdin.resume();

  return new Promise((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdout.write("\n");
    };
    const onData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") {
          cleanup();
          reject(new Error("Cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (character >= " " && character !== "\u007f") {
          value += character;
        }
      }
    };
    stdin.on("data", onData);
  });
}

async function withPreviewDatabase(task) {
  const environment = "preview";
  const expectedAccountId = "89f7e2d36d8ec57f55770ee400685f53";
  const expectedDatabaseId = "43ba4769-0770-42de-8e56-21f4ce24cdbb";
  const configuredAccountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();

  if (
    configuredAccountId !== expectedAccountId ||
    !process.env.CLOUDFLARE_API_TOKEN?.trim()
  ) {
    throw new Error(
      "Set CLOUDFLARE_ACCOUNT_ID to the documented GSSC account and provide a scoped CLOUDFLARE_API_TOKEN in the current terminal.",
    );
  }

  const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const previewDatabase = config.env?.preview?.d1_databases?.find(
    (database) => database.binding === "DB",
  );

  if (previewDatabase?.database_id !== expectedDatabaseId) {
    throw new Error(
      "The preview D1 binding in platform/wrangler.jsonc does not match the dedicated GSSC preview database. Refusing to continue.",
    );
  }

  // Without `remote: true`, wrangler silently opens an empty LOCAL database
  // instead of the real preview one. Refuse rather than act on the wrong data.
  if (previewDatabase.remote !== true) {
    throw new Error(
      "The preview D1 binding in platform/wrangler.jsonc must set remote: true so this tool talks to the real preview database. Refusing to continue.",
    );
  }

  const proxy = await getPlatformProxy({
    configPath,
    environment,
    remoteBindings: true,
  });

  try {
    assertBootstrapEnvironment(environment, proxy.env.APP_ENV);
    if (
      !proxy.env.DB ||
      proxy.env.BETTER_AUTH_URL !== "https://gssc-it-club-platform-preview.nurulhudaprince18.workers.dev"
    ) {
      throw new Error("The selected preview environment is missing its expected D1/auth origin bindings.");
    }
    return await task(proxy.env);
  } finally {
    await proxy.dispose();
  }
}

async function prepareIdentity(env) {
  const owner = await env.DB.prepare("SELECT 1 AS present FROM platform_owners LIMIT 1").first();
  if (owner) throw new Error("A Platform Owner already exists. Bootstrap is permanently closed for this environment.");

  const email = (await promptLine("Initial Platform Owner email: ")).trim().toLowerCase();
  const name = (await promptLine("Account display name: ")).trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  if (!name || name.length > 120) {
    throw new Error("The display name must contain 1–120 characters.");
  }

  const existing = await env.DB.prepare(
    `SELECT id, emailVerified
     FROM "user"
     WHERE lower(email) = lower(?)
     LIMIT 1`,
  ).bind(email).first();

  if (existing?.emailVerified === 1) {
    const credential = await env.DB.prepare(
      `SELECT 1 AS present
       FROM account
       WHERE userId = ? AND providerId = 'credential'
         AND password IS NOT NULL AND length(password) > 0
       LIMIT 1`,
    ).bind(existing.id).first();
    if (!credential) {
      throw new Error("That verified account has no password credential. No owner was assigned.");
    }
    stdout.write("The account is already verified and has a password credential. Continue with issue-challenge and commit.\n");
    return;
  }

  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!secret || secret.length < 32 || !apiKey || !from) {
    throw new Error(
      "Set BETTER_AUTH_SECRET (32+ characters), RESEND_API_KEY, and EMAIL_FROM in this terminal before preparing the identity.",
    );
  }

  let verificationDelivered = false;
  const auth = createBootstrapAuth(
    {
      ...env,
      BETTER_AUTH_SECRET: secret,
      RESEND_API_KEY: apiKey,
      EMAIL_FROM: from,
    },
    (kind, delivered) => {
      if (kind === "verification") verificationDelivered = delivered;
    },
  );

  if (!auth) throw new Error("Better Auth could not be initialized for operator bootstrap.");

  if (existing) {
    await auth.api.sendVerificationEmail({
      body: { email, callbackURL: env.BETTER_AUTH_URL },
    });
  } else {
    const password = await promptHidden("Choose a strong password (minimum 12 characters): ");
    const confirmation = await promptHidden("Confirm password: ");
    if (password.length < 12 || password.length > 128 || password !== confirmation) {
      throw new Error("Passwords must match and contain 12–128 characters.");
    }

    await auth.api.signUpEmail({
      body: { email, name, password, callbackURL: env.BETTER_AUTH_URL },
    });
  }

  if (!verificationDelivered) {
    throw new Error(
      "Better Auth did not confirm email delivery. The account may exist but remains unverified; fix mail configuration and rerun prepare.",
    );
  }

  stdout.write(
    "Verification email sent. No Platform Owner authority was created. Verify the address, then rerun prepare to confirm readiness.\n",
  );
}

async function issueChallenge(env, flags) {
  const operator = requiredFlag(flags, "--operator");
  const reason = flags.get("--reason") ?? "Issue one-time initial Platform Owner bootstrap challenge";
  const token = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(token, "utf8").digest("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

  const result = await issuePlatformOwnerBootstrapChallenge(env.DB, {
    environment: "preview",
    configuredEnvironment: env.APP_ENV,
    challengeSha256: digest,
    operator,
    reason,
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });

  stdout.write("\nONE-TIME PREVIEW CHALLENGE — copy it to a password manager now; it will not be shown again.\n");
  stdout.write(`${token}\n`);
  stdout.write(`Expires: ${result.expiresAt}\n\n`);
}

async function commitOwner(env, flags) {
  const email = requiredFlag(flags, "--email").toLowerCase();
  const operator = requiredFlag(flags, "--operator");
  const reason = flags.get("--reason") ?? "Initial GSSC IT Club Platform Owner assignment";
  const token = await promptHidden("Paste the one-time bootstrap challenge: ");
  const digest = createHash("sha256").update(token, "utf8").digest("hex");

  const user = await env.DB.prepare(
    `SELECT id, email, emailVerified
     FROM "user"
     WHERE lower(email) = lower(?)
     LIMIT 1`,
  ).bind(email).first();

  if (!user || user.emailVerified !== 1) {
    throw new Error("The selected account does not exist or has not verified its email.");
  }

  const result = await completePlatformOwnerBootstrap(env.DB, {
    environment: "preview",
    configuredEnvironment: env.APP_ENV,
    challengeSha256: digest,
    userId: user.id,
    email: user.email,
    operator,
    reason,
    now: new Date().toISOString(),
  });

  stdout.write(`Platform Owner assigned in preview to user ID ${result.userId}.\n`);
  stdout.write("The challenge is consumed and the owner/audit transaction completed.\n");
}

async function main() {
  const command = process.argv[2];
  const flags = parseFlags(process.argv.slice(3));

  if (!["prepare", "issue-challenge", "commit"].includes(command)) {
    stdout.write([
      "Platform Owner operator bootstrap (preview only)",
      "",
      "  npm run owner:bootstrap -- prepare --env preview",
      "  npm run owner:bootstrap -- issue-challenge --env preview --operator \"Cloudflare operator label\"",
      "  npm run owner:bootstrap -- commit --env preview --email owner@example.com --operator \"Cloudflare operator label\"",
      "",
      "Prepare creates or re-sends verification for an identity; it never assigns owner authority.",
      "Issue-challenge prints a fresh random token once and stores only its SHA-256 digest.",
      "Commit requires a verified email, credential account, active challenge, and empty owner table.",
    ].join("\n") + "\n");
    return;
  }

  const selectedEnvironment = requiredFlag(flags, "--env");
  if (selectedEnvironment !== "preview") {
    throw new Error("This bootstrap release supports only --env preview.");
  }

  await withPreviewDatabase(async (env) => {
    if (command === "prepare") return prepareIdentity(env);
    if (command === "issue-challenge") return issueChallenge(env, flags);
    return commitOwner(env, flags);
  });
}

main().catch((error) => {
  // Do not print submitted passwords, verification URLs, provider response
  // bodies, challenge digests, or environment secrets.
  const message = error instanceof Error ? error.message : "Bootstrap failed.";
  console.error(`Platform Owner bootstrap failed: ${message}`);
  process.exitCode = 1;
});
