import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ZodError } from "zod";
import { authenticate } from "./auth/middleware.js";
import { api } from "./routes/api.js";
import { AppError } from "./lib/errors.js";
import { mediaDir } from "./services/media.js";
import { MetaApiError } from "./services/instagram/graph.js";
import { redact } from "./config.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });
  app.get("/healthz", (_req, res) => res.json({ ok: true }));

  // Public media: Instagram's servers fetch approved files from here when publishing.
  // File names are the sha256 of their content, so a URL always points at exactly one immutable file.
  app.use("/media", express.static(mediaDir(), { immutable: true, maxAge: "365d", index: false, dotfiles: "deny" }));

  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());
  app.use("/api", authenticate, api);

  const webDist = [path.resolve(here, "../web"), path.resolve(here, "../dist/web"), path.resolve(here, "../../dist/web")].find((p) =>
    fs.existsSync(path.join(p, "index.html")),
  );
  if (webDist) {
    app.use(express.static(webDist, { index: false }));
    app.get(/^\/(?!api|media).*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: { code: "validation", message: "Invalid input", details: err.issues } });
    }
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof MetaApiError) {
      return res.status(502).json({ error: { code: "meta_api", message: err.message, details: err.toJSON() } });
    }
    const e = err as any;
    if (e?.type === "entity.parse.failed") return res.status(400).json({ error: { code: "bad_json", message: "Malformed JSON" } });
    if (e?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: { code: "too_large", message: "File too large" } });
    console.error("[error]", redact(String(e?.stack ?? e)));
    res.status(500).json({ error: { code: "internal", message: redact(e?.message ?? "Internal error") } });
  });
  return app;
}
