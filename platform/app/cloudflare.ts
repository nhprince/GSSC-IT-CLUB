import { createContext } from "react-router";

declare global {
  // An intersection (not `extends`) so the type stays valid whether or not
  // `wrangler types` sees a populated .dev.vars (which makes secrets required).
  type CloudflareEnvironment = Env & {
    BETTER_AUTH_SECRET?: string;
    RESEND_API_KEY?: string;
    EMAIL_FROM?: string;
  };
}

export const cloudflareContext = createContext<{
  env: CloudflareEnvironment;
  ctx: ExecutionContext;
}>();
