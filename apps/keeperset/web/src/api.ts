import type {
  BillingSummary, ClientGallery, Decision, EditPreset, ExportSettings, Intent, PhotoAdjust, QcReport, EventDetail, EventSummary, ExportBatch, ExportItem, ExportQuote, Photo, Studio, PublicGallery, EventFavorites,
} from "../../shared/contract.ts";

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined && !(body instanceof FormData) ? { "Content-Type": "application/json" } : undefined,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "unreachable", "Cannot reach the KeeperSet server. Is it running on port 8787?");
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  if (!res.ok) {
    const code = (data && (data.error?.code ?? data.code ?? (typeof data.error === "string" ? data.error : ""))) || `http_${res.status}`;
    const msg = (data && (data.error?.message ?? data.message ?? (typeof data.error === "string" ? data.error : ""))) || `Request failed (${res.status})`;
    throw new ApiError(res.status, String(code), String(msg));
  }
  return data as T;
}

export const api = {
  health: () => req<{ ok: boolean; stripeConfigured: boolean; mode: string; galleryEnabled: boolean }>("GET", "/api/health"),
  studio: () => req<Studio>("GET", "/api/studio"),
  saveStudio: (name: string) => req<Studio>("POST", "/api/studio", { name }),
  events: () => req<EventSummary[]>("GET", "/api/events"),
  createEvent: (name: string) => req<EventSummary>("POST", "/api/events", { name }),
  // POST /api/events/sample; optional {count} (32 default, 240 for the large batch)
  sample: (count?: number) => req<EventSummary>("POST", "/api/events/sample", count ? { count } : {}),
  // Real, cleared event photos (sanitised: 2048 px, capture time only)
  eventSample: () => req<EventSummary>("POST", "/api/events/sample", { size: "event" }),
  gallery: () => req<EventSummary>("POST", "/api/events/gallery", {}),
  event: (id: string) => req<EventDetail>("GET", `/api/events/${id}`),
  analyze: (id: string) => req<EventDetail>("POST", `/api/events/${id}/analyze`, {}),
  patchPhoto: (photoId: string, patch: { decision?: Decision | null; rating?: number; intents?: Intent[]; note?: string; adjust?: PhotoAdjust }) =>
    req<Photo>("PATCH", `/api/photos/${photoId}`, patch),
  bulk: (eventId: string, body: { photoIds: string[]; decision?: Decision | null; rating?: number; addIntents?: Intent[]; removeIntents?: Intent[] }) =>
    req<EventDetail>("POST", `/api/events/${eventId}/bulk`, body),
  search: (eventId: string, q: string) => req<{ query: string; matched: string[]; hits: { photoId: string; score: number }[] }>("GET", `/api/events/${eventId}/search?q=${encodeURIComponent(q)}`),
  acceptAi: (eventId: string) => req<EventDetail>("POST", `/api/events/${eventId}/accept-ai`, {}),
  looks: () => req<EditPreset[]>("GET", "/api/looks"),
  saveLook: (p: EditPreset) => req<EditPreset[]>("POST", "/api/looks", p),
  exportSettings: (id: string) => req<ExportSettings>("GET", `/api/events/${id}/export-settings`),
  saveExportSettings: (id: string, s: ExportSettings) => req<ExportSettings>("PUT", `/api/events/${id}/export-settings`, s),
  qc: (id: string) => req<QcReport>("GET", `/api/events/${id}/qc`),
  galleryLink: (id: string) => req<ClientGallery>("POST", `/api/events/${id}/gallery-link`, {}),
  publicGallery: (token: string) => req<PublicGallery>("GET", `/api/g/${token}`),
  setFavorite: (token: string, exportId: string, on: boolean) =>
    req<{ exportId: string; favorite: boolean; favoriteCount: number }>(on ? "PUT" : "DELETE", `/api/g/${token}/favorites/${exportId}`),
  favorites: (eventId: string) => req<EventFavorites>("GET", `/api/events/${eventId}/favorites`),
  keepAll: (groupId: string) => req<EventDetail>("POST", `/api/groups/${groupId}/keep-all`, {}),
  setPreset: (id: string, p: EditPreset) => req<EditPreset>("PUT", `/api/events/${id}/preset`, p),
  quote: (id: string) => req<ExportQuote>("GET", `/api/events/${id}/export-quote`),
  exportBatch: (id: string, approvedMaxCents: number, simulateFailures?: number) =>
    req<ExportBatch>("POST", `/api/events/${id}/export-batches`, { approvedMaxCents, ...(simulateFailures ? { simulateFailures } : {}) }),
  batch: (id: string) => req<ExportBatch>("GET", `/api/export-batches/${id}`),
  retry: (itemId: string) => req<ExportItem>("POST", `/api/exports/${itemId}/retry`, {}),
  checkout: () => req<{ url: string }>("POST", "/api/billing/checkout", {}),
  portal: () => req<{ url: string }>("POST", "/api/billing/portal", {}),
  summary: () => req<BillingSummary>("GET", "/api/billing/summary"),
  closeCycle: () => req<BillingSummary>("POST", "/api/billing/close-cycle", {}),
  sync: () => req<BillingSummary>("POST", "/api/billing/sync", {}),
  upload: (eventId: string, file: File, onProgress: (pct: number) => void) =>
    new Promise<{ imported: number; duplicates: number; errors: { filename: string; error: string }[] }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/events/${eventId}/photos`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
      xhr.onerror = () => reject(new ApiError(0, "unreachable", "Upload failed: server unreachable"));
      xhr.onload = () => {
        let data: any = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new ApiError(xhr.status, "upload_failed", data?.error?.message ?? data?.message ?? `Upload failed (${xhr.status})`));
      };
      const fd = new FormData();
      fd.append("files", file);
      xhr.send(fd);
    }),
};

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "n/a";
export const fmtDay = (s: string) => new Date(s).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
