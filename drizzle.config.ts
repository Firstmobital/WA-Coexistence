import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  // Everything (tables, enums and drizzle's own migration log) lives in the "wedding" schema,
  // so drizzle-kit never looks at or touches other schemas in a shared database.
  schemaFilter: ["wedding"],
  migrations: { schema: "wedding", table: "__drizzle_migrations" },
  strict: true,
});
