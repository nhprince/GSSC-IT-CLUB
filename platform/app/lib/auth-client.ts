import { createAuthClient } from "better-auth/react";

/**
 * Same-origin client for /api/auth/*. This does not expose public registration.
 */
export const authClient = createAuthClient();
