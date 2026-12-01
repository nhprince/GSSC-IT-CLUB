import { createContext } from "react-router";

declare global {
  interface CloudflareEnvironment extends Env {
    BETTER_AUTH_SECRET?: string;
    BETTER_AUTH_URL?: string;
  }
}

export const cloudflareContext = createContext<{
  env: CloudflareEnvironment;
  ctx: ExecutionContext;
}>();
