// KeeperSet server entry. Integration owner: lead. Modules register their own routers.
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.ts";
import { studioMiddleware, studioRouter } from "./studio.ts";
import { billingRouter, stripeWebhookHandler, startOutboxWorker } from "./billing/index.ts";
import { photosRouter, publicGalleryRouter, startGalleryWatcher } from "./photos/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const db = openDb();
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

// Stripe webhook needs the raw body: mount BEFORE express.json().
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler(db));

app.use(express.json({ limit: "1mb" }));
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    mode: "sandbox",
    stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") || process.env.STRIPE_SECRET_KEY?.startsWith("rk_test_")),
    galleryEnabled: Boolean(process.env.GALLERY_DIR),
  });
});
// Public client gallery (/api/g/:token) is read-only and must not create anonymous studios.
app.use("/api", publicGalleryRouter(db));
app.use("/api", studioMiddleware(db));
app.use("/api", studioRouter(db));
app.use("/api", photosRouter(db));
app.use("/api", billingRouter(db));

const webDist = path.resolve(here, "../web/dist");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist, { index: false, maxAge: "1h" }));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: "internal_error" });
});

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => console.log(`KeeperSet listening on http://localhost:${port}`));
startOutboxWorker(db);
startGalleryWatcher(db);
