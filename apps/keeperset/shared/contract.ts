// KeeperSet API contract. Shared by server/ and web/. Change only by agreement.
// All money is integer US cents. All ids are opaque strings.
// Identity: no login. The server issues an httpOnly cookie `ks_studio` holding a random studio id
// on first call to POST /api/studio (or any /api call without it). Every request is scoped to that studio.

export const UNIT_PRICE_CENTS = 5; // US$0.05 per approved, successfully exported photo. No cap, no minimum.

// "hold" = photographer is not ready to keep/reject but has an intent for it (see Intent). Held photos are
// never exported or billed until resolved to keep.
export type Decision = "keep" | "reject" | "hold";

// Intent tags a photographer can attach instead of (or as well as) a decision.
// Actionable intents map to real per-photo edits; advisory ones are notes that keep the photo on hold.
export type Intent =
  | "brighten" | "darken" | "warmer" | "cooler" | "more_contrast" | "black_and_white" | "crop_tighter" | "straighten_check"
  | "needs_retouch" | "client_favorite" | "ask_client" | "hero_shot";
export const ACTIONABLE_INTENTS: Intent[] = ["brighten", "darken", "warmer", "cooler", "more_contrast", "black_and_white", "crop_tighter"];
export const ADVISORY_INTENTS: Intent[] = ["straighten_check", "needs_retouch", "client_favorite", "ask_client", "hero_shot"];

// Per-photo adjustments layered on top of the event Look (from intents or manual tweaks).
export interface PhotoAdjust {
  // offsets on top of the automatic per-photo correction and the Look
  exposure?: number; warmth?: number; tint?: number; contrast?: number; highlights?: number; shadows?: number; vibrance?: number;
  blackAndWhite?: boolean; cropScale?: number; // cropScale 0.7..1 centered
}
export type PlanStatus = "none" | "checkout_pending" | "active" | "past_due" | "canceled";
// Visible billing badge, driven ONLY by verified Stripe state / webhooks (never by browser redirects).
export type BillingBadge = "not_enrolled" | "active" | "invoice_open" | "paid" | "payment_attention";
export type ExportStatus = "queued" | "running" | "succeeded" | "failed";

export interface Studio {
  id: string;
  name: string;
  planStatus: PlanStatus;
  badge: BillingBadge;
  stripeCustomerId: string | null; // shown truncated in UI only
  createdAt: string;
}

export interface EventSummary {
  id: string;
  name: string;
  source: "upload" | "gallery" | "sample";
  photoCount: number;
  analyzedCount: number;
  createdAt: string;
}

export interface Photo {
  id: string;
  eventId: string;
  filename: string;
  width: number;
  height: number;
  bytes: number;
  analyzed: boolean;
  sharpness: number | null; // variance of Laplacian on a normalised grayscale thumbnail
  blurFlag: boolean; // sharpness below event-adaptive threshold
  exposure: number | null; // mean luminance 0..1
  groupId: string | null; // near-duplicate group; null = singleton
  groupRank: number | null; // 1 = best frame in its group
  aiSuggestion: Decision | null;
  aiReasons: string[]; // human-readable: "Likely blur (sharpness 12 vs event median 85)", "Near-duplicate of IMG_0012 (distance 4/64)"
  decision: Decision | null; // photographer's override; null = follow aiSuggestion
  effectiveDecision: Decision | null; // decision ?? aiSuggestion
  rating: number; // 0..5 stars (photographer); AI pre-fills 3 for keeps, 4 for best-in-burst, 1 for rejects
  intents: Intent[];
  note: string; // free-text intent, e.g. "crop out the exit sign"
  adjust: PhotoAdjust; // derived from actionable intents + manual per-photo tweaks
  autoCorrection: { exposure: number; warmth: number; tint?: number; contrast?: number; vibrance?: number; shadows?: number; highlights?: number } | null; // per-photo correction from the photo's own statistics
  faces?: never; // face search is out of scope for KeeperSet
  exportStatus: ExportStatus | null; // latest export status for this photo, if any
  billed: boolean; // a billable unit exists for this photo's source in this event
}

export interface PhotoGroup {
  id: string;
  photoIds: string[]; // ordered by groupRank
  bestPhotoId: string;
  reason: string; // e.g. "5 frames within perceptual distance 6/64"
}

// The studio's "Look": the edit settings the photographer controls for the whole event.
export interface EditPreset {
  name: string; // e.g. "Clean & bright", "Warm conference", "Mono documentary", or user-named
  autoCorrect: boolean; // apply per-photo exposure, white balance, contrast, vibrance and highlight/shadow recovery before the Look
  exposure: number; // stops, -2..2
  warmth: number; // -1..1 white balance temperature
  tint: number; // -1..1 green/magenta
  contrast: number; // -1..1
  highlights: number; // -1..1 (negative recovers highlights)
  shadows: number; // -1..1 (positive lifts shadows)
  saturation: number; // -1..1
  vibrance: number; // -1..1 (boost muted colours more than saturated ones)
  noiseReduction: number; // 0..1 (median/denoise strength)
  sharpening: number; // 0..1 (output sharpening, unsharp mask)
  blackAndWhite: boolean;
  straighten: number; // degrees -5..5 applied to all (rarely used)
  // Pro finishing: older saved Looks omit these and get 0
  clarity: number; // -1..1 local midtone contrast (texture and punch without crunching skies)
  dehaze: number; // 0..1 cuts haze and stage smoke: black point, contrast, colour
  fade: number; // 0..1 matte film look: lifts the blacks
  vignette: number; // 0..1 darkens the corners to pull the eye to the subject
  gradeShadowsHue: number; // 0..360 colour grading: hue pushed into the shadows (e.g. 190 teal)
  gradeShadows: number; // 0..1 amount
  gradeHighlightsHue: number; // 0..360 hue pushed into the highlights (e.g. 35 warm orange)
  gradeHighlights: number; // 0..1 amount
  gradeBalance: number; // -1..1 moves the shadow/highlight split point
}
// Built-in Looks are defined in server/photos and served via GET /api/looks.

export type ExportFormat = "jpeg" | "webp" | "avif" | "png" | "tiff";
export const EXPORT_FORMATS: { id: ExportFormat; label: string; ext: string; mime: string; lossy: boolean; use: string }[] = [
  { id: "jpeg", label: "JPEG", ext: "jpg", mime: "image/jpeg", lossy: true, use: "Universal client delivery" },
  { id: "webp", label: "WebP", ext: "webp", mime: "image/webp", lossy: true, use: "Web and social, about 30 percent smaller" },
  { id: "avif", label: "AVIF", ext: "avif", mime: "image/avif", lossy: true, use: "Smallest files for modern web" },
  { id: "png", label: "PNG", ext: "png", mime: "image/png", lossy: false, use: "Lossless, for design teams" },
  { id: "tiff", label: "TIFF", ext: "tif", mime: "image/tiff", lossy: false, use: "Lossless, for print labs" },
];
export interface ExportSettings {
  format: ExportFormat; // delivery file format; edits are rendered once and encoded to this
  longEdge: 0 | 4096 | 3000 | 2048 | 1600; // 0 = full resolution
  quality: number; // 60..100 quality for JPEG, WebP and AVIF
  fileNameTemplate: string; // tokens {event} {seq} {original} e.g. "{event}_{seq}"
  artist: string; // written to EXIF Artist
  copyright: string; // written to EXIF Copyright, e.g. "© 2026 Northlight Events"
  stripLocation: boolean; // strip GPS + camera serials (default true)
  colorSpace: "srgb"; // always convert to sRGB for client delivery
  proofWatermark: string; // text used ONLY on the client proofing gallery previews, never on paid deliverables ("" = none)
}

// Pre-delivery QC: computed checklist the photographer clears before sharing with the client.
export interface QcReport {
  items: { id: string; label: string; status: "pass" | "warn" | "fail"; detail: string; photoIds?: string[] }[];
  // e.g. all keeps exported; no photos on hold; blur-flagged keeps acknowledged; no near-duplicate pairs both kept;
  // exposure outliers after edit; export settings sRGB + copyright set; failed exports retried.
  readyToDeliver: boolean;
}

export interface ClientGallery {
  token: string; // unguessable share token
  url: string; // /g/:token (public, read-only, shows ONLY successfully exported photos of the event)
  eventId: string;
  createdAt: string;
  favoriteCount?: number; // client favourites (proofing picks) so far
}

// GET /api/g/:token body (public). favorite = the client tapped the heart on this photo.
export interface PublicGallery {
  eventName: string;
  studioName: string;
  photos: { exportId: string; filename: string; width: number; height: number; favorite: boolean }[];
  favoriteCount: number;
}

export interface EventFavorites {
  count: number;
  photos: { photoId: string; filename: string }[];
}

export interface EventDetail extends EventSummary {
  photos: Photo[];
  groups: PhotoGroup[];
  preset: EditPreset;
  analysis: { status: "idle" | "running" | "done"; done: number; total: number; model: string };
  counts: { keep: number; reject: number; undecided: number; blurFlagged: number; grouped: number };
}

export interface ExportQuote {
  approvedCount: number; // photos with effectiveDecision === "keep" not yet successfully exported
  alreadyExported: number; // approved photos already billed (re-export is free)
  unitPriceCents: number;
  maxCents: number; // approvedCount * unitPriceCents, before tax
}

export interface ExportItem {
  id: string;
  photoId: string;
  filename: string;
  status: ExportStatus;
  attempts: number;
  error: string | null;
  billed: boolean;
}

export interface ExportBatch {
  id: string;
  eventId: string;
  approvedCount: number;
  maxCents: number;
  status: "running" | "done";
  succeeded: number;
  failed: number;
  billedUnits: number; // units newly created by this batch
  items: ExportItem[];
  createdAt: string;
}

export interface InvoiceView {
  id: string; // Stripe invoice id
  status: "draft" | "open" | "paid" | "uncollectible" | "void";
  quantity: number; // metered units on the invoice line
  subtotalCents: number;
  totalCents: number;
  amountPaidCents: number;
  hostedInvoiceUrl: string | null;
  periodStart: string;
  periodEnd: string;
  paidAt: string | null;
  updatedByWebhook: string | null; // webhook event type that last changed it, e.g. "invoice.paid"
}

export interface BillingSummary {
  studio: Studio;
  unitPriceCents: number;
  ledger: { unitsThisCycle: number; estimatedCents: number; outboxPending: number; outboxSent: number };
  stripe: {
    // Usage as Stripe reports it (meter event summaries). null until confirmed.
    meterUnits: number | null;
    syncing: boolean; // true while local ledger units > Stripe-confirmed units
    upcomingInvoice: { quantity: number; subtotalCents: number } | null;
    testClock: { id: string; frozenTime: string; status: string } | null;
  };
  invoices: InvoiceView[];
  recentWebhooks: { id: string; type: string; receivedAt: string }[];
  // How and when the studio is charged. Stripe invoices early once unbilled usage reaches thresholdCents
  // (subscription billing_thresholds.amount_gte), otherwise at the end of the monthly cycle (nextCycleAt).
  // Invoices are charged automatically to the card saved at Checkout. A month with no exports costs nothing.
  billingRules: {
    thresholdCents: number; // 1000 = US$10
    thresholdActive: boolean; // true once the subscription carries the threshold in Stripe
    nextCycleAt: string | null; // ISO end of the current billing period, from the subscription item
    autoDebit: boolean; // collection_method === charge_automatically with a default payment method
  };
}

export const INVOICE_THRESHOLD_CENTS = 1000;

// ---- Routes (all JSON unless noted) ----
// GET    /api/health                              -> { ok, stripeConfigured, mode: "sandbox", galleryEnabled }
// POST   /api/studio  {name?}                     -> Studio            (sets cookie)
// GET    /api/studio                              -> Studio
// GET    /api/events                              -> EventSummary[]
// POST   /api/events  {name}                      -> EventSummary
// POST   /api/events/:id/photos  multipart files[] -> { imported, duplicates, errors: {filename, error}[] }
// POST   /api/events/sample                       -> EventSummary      (bundled synthetic/cleared set)
// POST   /api/billing/portal                      -> { url }           (Stripe Customer Portal: update card, view invoices)
// POST   /api/events/gallery                      -> EventSummary      (local only; 404 unless GALLERY_DIR set)
// GET    /api/events/:id                          -> EventDetail
// POST   /api/events/:id/analyze                  -> EventDetail       (idempotent, async; poll GET)
// PATCH  /api/photos/:id  {decision?: Decision|null, rating?, intents?: Intent[], note?, adjust?} -> Photo
// POST   /api/events/:id/bulk  {photoIds, decision?, rating?, addIntents?, removeIntents?} -> EventDetail
// GET    /api/events/:id/search?q=text            -> { query, matched: photoId[], hits: {photoId, score}[] }  (local CLIP text search; 503 when unavailable)
// POST   /api/events/:id/accept-ai                -> EventDetail   (one click: every undecided photo takes the AI suggestion)
// GET    /api/looks                               -> EditPreset[]  (built-in Looks + studio-saved Looks)
// POST   /api/looks  EditPreset                    -> EditPreset[]  (save a named Look for the studio)
// GET    /api/events/:id/export-settings          -> ExportSettings
// PUT    /api/events/:id/export-settings  ExportSettings -> ExportSettings
// GET    /api/events/:id/qc                       -> QcReport
// POST   /api/events/:id/gallery-link             -> ClientGallery (idempotent)
// GET    /api/g/:token                            -> { eventName, studioName, photos: {exportId, filename, width, height}[] } (public, no cookie needed)
//          (each photo also carries favorite: boolean; the body has favoriteCount)
// PUT    /api/g/:token/favorites/:exportId        -> { exportId, favorite: true, favoriteCount } (public, idempotent; 404 if the export is not in this gallery; 429 if too fast)
// DELETE /api/g/:token/favorites/:exportId        -> { exportId, favorite: false, favoriteCount } (public, idempotent)
// GET    /api/events/:id/favorites                -> EventFavorites (client picks that have a delivered export)
// GET    /api/events/:id/delivery.zip?favorites=1 -> zip of only the client favourites (free)
// GET    /api/g/:token/photos/:exportId?size=web|full -> image/jpeg (web size carries proofWatermark if set)
// POST   /api/groups/:id/keep-all                 -> EventDetail
// GET    /api/photos/:id/image?variant=thumb|original|edited  -> image/jpeg (edited applies event preset)
// PUT    /api/events/:id/preset  EditPreset       -> EditPreset
// GET    /api/events/:id/export-quote             -> ExportQuote
// POST   /api/events/:id/export-batches {approvedMaxCents, simulateFailures?: number} -> ExportBatch
//          409 if plan not active; 422 if approvedMaxCents != current quote.maxCents (quote changed)
// GET    /api/export-batches/:id                  -> ExportBatch
// POST   /api/exports/:id/retry                   -> ExportItem
// GET    /api/exports/:id/download                -> image/jpeg (free, never billed)
// GET    /api/events/:id/delivery.zip             -> application/zip of succeeded exports (free)
// POST   /api/billing/checkout                    -> { url }  (Stripe Checkout, mode=subscription)
// GET    /api/billing/checkout/return?session_id= -> 302 to /billing (verifies session server-side)
// GET    /api/billing/summary                     -> BillingSummary
// POST   /api/billing/close-cycle                 -> BillingSummary  (sandbox: advances the studio's test clock past period end)
// POST   /api/billing/sync                        -> BillingSummary  (pull latest invoice/meter state from Stripe)
// POST   /api/stripe/webhook   (raw body, Stripe-Signature verified)
