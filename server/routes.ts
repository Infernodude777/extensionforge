import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
// @ts-ignore
import archiver from "archiver";

// #100: Validate ID is positive integer
function parseId(raw: string): number | null {
  const id = parseInt(raw);
  if (isNaN(id) || id <= 0) return null;
  return id;
}

// #94: Strip HTML tags from strings
function sanitize(s: string): string {
  return s.replace(/<[^>]*>/g, "").trim();
}

// #91: Simple in-memory rate limiter
const rateLimiter = new Map<string, number[]>();
function checkRateLimit(key: string, maxPerMinute = 10): boolean {
  const now = Date.now();
  const window = 60_000;
  const hits = (rateLimiter.get(key) || []).filter(t => now - t < window);
  if (hits.length >= maxPerMinute) return false;
  hits.push(now);
  rateLimiter.set(key, hits);
  return true;
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  // #97: Health check
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // Save a completed extension
  app.post("/api/extensions", async (req, res) => {
    try {
      // #91: Rate limiting
      const clientIp = req.ip || "unknown";
      if (!checkRateLimit(clientIp)) {
        return res.status(429).json({ error: "Too many requests. Max 10/minute." });
      }

      const { name, description, idea, model, provider, spec, files, validationErrors } = req.body;
      // Validate required fields
      if (!name || typeof name !== "string") return res.status(400).json({ error: "name is required" });
      if (!idea || typeof idea !== "string") return res.status(400).json({ error: "idea is required" });
      if (!model || typeof model !== "string") return res.status(400).json({ error: "model is required" });
      if (!provider || !['ollama', 'lmstudio'].includes(provider)) return res.status(400).json({ error: "invalid provider" });
      if (!files || typeof files !== "object") return res.status(400).json({ error: "files is required" });

      const ext = await storage.createExtension({
        name: sanitize(name).slice(0, 200),
        description: sanitize((description || "")).slice(0, 500),
        idea: idea.slice(0, 2000),
        model,
        provider,
        spec: JSON.stringify(spec || {}),
        files: JSON.stringify(files),
        status: "completed",
        validationErrors: validationErrors ? JSON.stringify(validationErrors) : null,
        createdAt: new Date().toISOString(),
      });
      res.json(ext);
    } catch (e: any) {
      console.error("[POST /api/extensions] Error:", e.message); // #98
      res.status(400).json({ error: e.message });
    }
  });

  // Update extension files (F9: re-save edited files)
  app.patch("/api/extensions/:id", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid ID" });
    try {
      const { files } = req.body;
      if (!files || typeof files !== "object") return res.status(400).json({ error: "files required" });
      const ext = await storage.updateExtension(id, { files: JSON.stringify(files) });
      if (!ext) return res.status(404).json({ error: "Not found" });
      res.json(ext);
    } catch (e: any) {
      console.error("[PATCH /api/extensions] Error:", e.message);
      res.status(400).json({ error: e.message });
    }
  });

  // List extensions (#93: include count)
  app.get("/api/extensions", async (_req, res) => {
    const exts = await storage.getExtensions();
    res.json(exts);
  });

  // Get single extension
  app.get("/api/extensions/:id", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid ID" });
    const ext = await storage.getExtension(id);
    if (!ext) return res.status(404).json({ error: "Not found" });
    res.json(ext);
  });

  // Download extension as zip
  app.get("/api/extensions/:id/download", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid ID" });
    const ext = await storage.getExtension(id);
    if (!ext) return res.status(404).json({ error: "Not found" });

    const files = JSON.parse(ext.files) as Record<string, string>;
    const safeName = ext.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.zip"`);

    const archive = archiver("zip", { zlib: { level: 9 } });
    // #99: Handle archiver errors
    archive.on("error", (err: any) => {
      console.error("[ZIP] Archive error:", err);
      if (!res.headersSent) res.status(500).json({ error: "Zip creation failed" });
    });
    archive.pipe(res);

    for (const [filename, content] of Object.entries(files)) {
      archive.append(content, { name: filename });
    }

    await archive.finalize();
  });

  // Delete extension
  app.delete("/api/extensions/:id", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid ID" });
    await storage.deleteExtension(id);
    res.json({ ok: true });
  });

  return httpServer;
}
