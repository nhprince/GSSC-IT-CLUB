import type { Route } from "./+types/api.auth";

import { cloudflareContext } from "../cloudflare";
import { createAuth } from "../lib/auth.server";

function unavailable() {
  return Response.json(
    {
      error: "AUTH_NOT_CONFIGURED",
      message: "Authentication is not configured in this environment.",
    },
    {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

export function loader({ request, context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const auth = createAuth(env);
  return auth ? auth.handler(request) : unavailable();
}

export function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  const auth = createAuth(env);
  return auth ? auth.handler(request) : unavailable();
}
