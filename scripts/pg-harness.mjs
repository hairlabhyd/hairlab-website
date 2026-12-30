// Local Postgres harness for durability testing.
// Initializes + starts an embedded Postgres on :5433 with user/db
// hairlab/hairlab, prints "READY" (or the error).
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const EmbeddedPostgres = require("embedded-postgres").default;

const DATA = "/tmp/pgdata-hairlab";
const pg = new EmbeddedPostgres({
  databaseDir: DATA,
  user: "hairlab",
  password: "hairlab",
  port: 5433,
  persistent: true,
});

try {
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("hairlab");
  console.log("READY postgres://hairlab:hairlab@localhost:5433/hairlab");
  // Keep the process alive so Postgres keeps running.
  setInterval(() => {}, 60000);
} catch (e) {
  // Already initialised from a previous run — just start.
  try {
    await pg.start();
    console.log("READY postgres://hairlab:hairlab@localhost:5433/hairlab");
    setInterval(() => {}, 60000);
  } catch (e2) {
    console.error("PG-FAIL", String(e2).slice(0, 300));
    process.exit(1);
  }
}
