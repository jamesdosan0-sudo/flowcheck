import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Own-only product: library, agents and tools are original FlowCheck
// content served from code. Stored rows: founding-intent / support
// submissions, privacy-light metric events, saved-workflow progress.
export const submissions = sqliteTable("submissions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  url: text("url").notNull(),
  title: text("title"),
  note: text("note"),
  workflowId: integer("workflow_id"),
  useCase: text("use_case"),
  industry: text("industry"),
  pain: text("pain"),
  willingness: text("willingness"),
  preferredPlan: text("preferred_plan"),
  category: text("category"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
export const metricEvents = sqliteTable("metric_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  anonId: text("anon_id"),
  props: text("props"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
export const savedWorkflows = sqliteTable("saved_workflows", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ownerKey: text("owner_key").notNull(),
  workflowRef: text("workflow_ref").notNull(),
  title: text("title").notNull(),
  definition: text("definition"),
  source: text("source"),
  progress: integer("progress").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
