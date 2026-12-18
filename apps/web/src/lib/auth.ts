import { adminClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { withBase } from "./api.ts";

export const authClient = createAuthClient({
  baseURL: window.location.origin,
  basePath: withBase("/api/auth"),
  plugins: [adminClient()],
});
