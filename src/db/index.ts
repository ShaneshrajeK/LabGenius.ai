// src/db/index.ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";
import { sanitizeLogError } from "../server/security.ts";

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env["SQL_HOST"],
      user: process.env["SQL_USER"],
      password: process.env["SQL_PASSWORD"],
      database: process.env["SQL_DB_NAME"],
      max: 10,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: true,
    });

    global._postgresPool.on("error", (err: Error & { code?: string }) => {
      const code = err?.code ?? "";
      const msg = err?.message ?? "";
      const isExpectedIdleDrop =
        code === "57P01" ||
        code === "57P02" ||
        code === "57P03" ||
        code === "08003" ||
        code === "08006" ||
        code === "ECONNRESET" ||
        code === "EPIPE" ||
        code === "ETIMEDOUT" ||
        /terminating connection due to administrator command|connection terminated unexpectedly|server closed the connection unexpectedly/i.test(
          msg
        );

      if (isExpectedIdleDrop) {
        // Cloud SQL Developer edition scales to zero and closes idle backends (57P01);
        // pg-pool automatically evicts the closed idle client and opens a new one on next query.
        return;
      }

      console.error("SQL pool error:", sanitizeLogError(err));
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
