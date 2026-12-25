import { QueryClient } from "@tanstack/react-query";
import type { z } from "zod";
export const spaceQueryClient = new QueryClient();
export function SafeAreaTopScrim(_: { backgroundColor?: string }) { return null; }
/* Typed like the preview SDK client: each action is callable with its
   request-schema input and resolves to its response-schema output, so
   the deployable zip typechecks client/src against this shim (the real
   @hatch/space-sdk is builder-only, not on npm). Runtime: POST /actions,
   which vercel.json rewrites to /api/actions in production. */
export type ActionClient<T> = {
  [K in keyof T]: T[K] extends { request: z.ZodTypeAny; response: z.ZodTypeAny }
    ? (args: z.infer<T[K]["request"]>) => Promise<z.infer<T[K]["response"]>>
    : never;
};
export function createActionClient<T>(): ActionClient<T> {
  return new Proxy({}, {
    get: (_t, action: string) => async (args: unknown = {}) => {
      const res = await fetch("/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action, args }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { message?: string }).message ?? `Action ${action} failed (${res.status})`);
      return data;
    },
  }) as ActionClient<T>;
}
export type ApiRequest<T, K extends keyof T> =
  T[K] extends { request: z.ZodTypeAny } ? z.infer<T[K]["request"]> : never;
export type ApiResponse<T, K extends keyof T> =
  T[K] extends { response: z.ZodTypeAny } ? z.infer<T[K]["response"]> : never;
