// server.ts
// Unified production Express + Vite server for LABGENIUS deployed natively on AI Studio.
import "dotenv/config";
import express from "express";
import path from "node:path";
import { coreRouter } from "./src/server/routesCore.ts";
import { labRouter } from "./src/server/routesLab.ts";

async function startServer() {
  const app = express();
  const PORT = Number(process.env["PORT"] ?? 3000);

  app.set("trust proxy", true);
  app.use(express.json({ limit: "25mb" }));

  // Mount live Cloud SQL + Firebase Auth + Gemini + OpenAlex/Crossref API routes
  app.use("/api/v1", coreRouter);
  app.use("/api/v1", labRouter);

  if (process.env["NODE_ENV"] === "production") {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`LABGENIUS live server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
