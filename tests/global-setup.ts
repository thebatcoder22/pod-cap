import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

export default async function setup() {
  const db = drizzle(process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/podcap_test");
  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
  } catch (e) {
    // Vitest's startup error printer crashes on this error ("code.charCodeAt is not a function"), hiding it.
    console.error("Migrating the test database failed:", (e as { cause?: unknown }).cause ?? e);
    throw e;
  } finally {
    await db.$client.end();
  }
}
