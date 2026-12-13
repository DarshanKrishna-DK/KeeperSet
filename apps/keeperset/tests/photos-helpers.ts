import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function tempDataDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "keeperset-test-"));
  process.env.DATA_DIR = d;
  return d;
}

/** Boots the real photo router behind the real studio middleware on an ephemeral port. */
export async function boot() {
  const express = (await import("express")).default;
  const { openDb } = await import("../server/db.ts");
  const { studioMiddleware } = await import("../server/studio.ts");
  const { photosRouter } = await import("../server/photos/index.ts");
  const db = openDb();
  const app = express();
  app.use(express.json());
  app.use("/api", studioMiddleware(db));
  app.use("/api", photosRouter(db));
  const server = await new Promise<import("node:http").Server>((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  let cookie = "";
  const call = async (method: string, url: string, body?: unknown, raw = false) => {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), cookie }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    if (raw) return res;
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json };
  };
  await call("GET", "/api/events"); // establishes the studio cookie
  const studioId = decodeURIComponent(cookie.split("=")[1]);
  const activate = () => db.prepare("UPDATE studios SET plan_status='active', stripe_customer_id='cus_test', stripe_subscription_id='sub_test' WHERE id=?").run(studioId);
  return { db, call, studioId, activate, close: () => server.close(), base, cookieHeader: () => cookie };
}
