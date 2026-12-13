import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type express from "express";
import { DATA_DIR } from "../db.ts";
import type { DB } from "../db.ts";

export const CACHE_DIR = path.join(DATA_DIR, "cache");
export const EMBED_DIR = path.join(DATA_DIR, "embeddings");
export const MODELS_DIR = path.join(DATA_DIR, "models");
for (const d of [CACHE_DIR, EMBED_DIR, MODELS_DIR]) fs.mkdirSync(d, { recursive: true });

export const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const yieldLoop = () => new Promise<void>((r) => setImmediate(r));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export function ownedEvent(db: DB, studioId: string, eventId: string): Row | undefined {
  return db.prepare("SELECT * FROM events WHERE id = ? AND studio_id = ?").get(eventId, studioId) as Row | undefined;
}

export function ownedPhoto(db: DB, studioId: string, photoId: string): Row | undefined {
  return db
    .prepare(
      "SELECT p.*, e.studio_id AS studio_id, e.name AS event_name FROM photos p JOIN events e ON e.id = p.event_id WHERE p.id = ? AND e.studio_id = ?",
    )
    .get(photoId, studioId) as Row | undefined;
}

export function pipeFile(res: express.Response, file: string, type: string, extraHeaders: Record<string, string> = {}) {
  res.setHeader("Content-Type", type);
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  const st = fs.statSync(file);
  res.setHeader("Content-Length", String(st.size));
  fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
}

export function fsyncWrite(file: string, data: Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
