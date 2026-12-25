// Standalone replacement for @hatch/space-sdk (server side).
// The real SDK is builder-only and not published to npm, so the
// deployable zip typechecks server/src/actions.ts against this typed
// shim instead: defineAction is identity at runtime (the standalone
// server dispatches handlers with a ctx providing
// db/viewer/invalidateQueries, same shape as the preview), and the
// generic signature keeps handler ctx/args fully typed so
// `bun run typecheck` covers the server actions outside the builder.
import { z } from "zod";
export { z };
export type Ctx = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: <T = unknown>() => any & { __schema?: T };
  viewer: {
    isOwner: boolean;
    isAdmin?: boolean;
    museId?: string;
    userId?: number | string;
    email?: string;
    includedAgent?: string | null;
  } | null;
  invalidateQueries: () => void;
};
export function defineAction<R extends z.ZodTypeAny, S extends z.ZodTypeAny>(cfg: {
  description?: string;
  request: R;
  response: S;
  handler: (ctx: Ctx, args: z.infer<R>) => Promise<z.infer<S>> | z.infer<S>;
}): typeof cfg {
  return cfg;
}
export type ActionsModule = Record<string, {
  description?: string;
  request: z.ZodTypeAny;
  response: z.ZodTypeAny;
  handler: (ctx: Ctx, args: never) => unknown;
}>;
