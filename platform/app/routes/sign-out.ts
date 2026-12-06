import { redirect } from "react-router";
import type { Route } from "./+types/sign-out";

import { cloudflareContext } from "../cloudflare";
import { callAuth, cookiesFrom, isSameOrigin } from "../lib/auth-forms.server";

export function loader() {
  return redirect("/sign-in");
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env } = context.get(cloudflareContext);
  if (!isSameOrigin(request)) {
    throw new Response("Cross-site sign-out is not allowed.", { status: 403, statusText: "Forbidden" });
  }

  const response = await callAuth(env, request, "/api/auth/sign-out", {});
  const headers = response ? cookiesFrom(response) : new Headers({ "Cache-Control": "no-store" });
  return redirect("/sign-in?signed-out=1", { headers });
}
