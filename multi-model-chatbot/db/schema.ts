import {
  sqliteTable,
  text,
  integer,
  primaryKey,
} from "drizzle-orm/sqlite-core";
export const profiles = sqliteTable(
  "profiles",
  {
    owner: text("owner").notNull(),
    id: text("id").notNull(),
    config: text("config").notNull(),
    secret: text("secret"),
    revision: integer("revision").notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.id] })],
);
export const runs = sqliteTable(
  "chat_runs",
  {
    owner: text("owner").notNull(),
    id: text("id").notNull(),
    state: text("state").notNull(),
    started: integer("started").notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.id] })],
);
