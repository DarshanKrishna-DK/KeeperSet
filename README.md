<p align="center"><img src="assets/readme-banner.svg" width="100%" alt="KeeperSet: keep the keepers, pay for what you deliver"></p>

<p align="center">
  <img alt="Built at Make It Count, Stripe x The Product Folks, Bengaluru 2026" src="https://img.shields.io/badge/%F0%9F%9B%A0%EF%B8%8F_Built_at-Make_It_Count_Bengaluru_2026-FF5A3C?style=for-the-badge&labelColor=111110">
</p>

<p align="center"><sub>Built in one day for the <b>Stripe x The Product Folks "Make It Count"</b> buildathon, Bengaluru, 13 Dec 2026.</sub></p>

<p align="center">
  <a href="https://github.com/DarshanKrishna-DK/KeeperSet"><img alt="Typing headline" src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=600&size=24&duration=3200&pause=1200&color=FF5A3C&center=true&vCenter=true&width=760&height=48&lines=Keep+the+keepers.;Pay+for+what+you+deliver.;US%240.05+per+delivered+photo.+No+subscription.;Built+in+India+for+studios+anywhere."></a>
</p>

<p align="center">
  <a href="https://keeperset-o713.onrender.com"><img alt="Live demo" src="https://img.shields.io/badge/live_demo-open-FF5A3C?style=for-the-badge&labelColor=111110"></a>
  <a href="https://youtu.be/I_NNiJVVn58"><img alt="Demo video" src="https://img.shields.io/badge/demo_video-watch-F0EEEA?style=for-the-badge&labelColor=111110"></a>
  <img alt="Stripe Billing Meters" src="https://img.shields.io/badge/Stripe-Billing_Meters-FF5A3C?style=for-the-badge&labelColor=111110">
  <img alt="Stripe Invoicing" src="https://img.shields.io/badge/Stripe-Invoicing-FF5A3C?style=for-the-badge&labelColor=111110">
  <img alt="Stripe Checkout and Customer Portal" src="https://img.shields.io/badge/Stripe-Checkout_+_Portal-FF5A3C?style=for-the-badge&labelColor=111110">
</p>
<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Node 24" src="https://img.shields.io/badge/Node-24-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-ledger-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="sharp" src="https://img.shields.io/badge/sharp-image_pipeline-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Transformers.js CLIP" src="https://img.shields.io/badge/Transformers.js-local_CLIP-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Render" src="https://img.shields.io/badge/Deploy-Render-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Sandbox only" src="https://img.shields.io/badge/Stripe_mode-Sandbox_only-FF5A3C?style=flat-square&labelColor=111110">
</p>

<p align="center">
  <a href="https://keeperset-o713.onrender.com"><b>Live demo</b></a> &nbsp;·&nbsp;
  <a href="https://youtu.be/I_NNiJVVn58"><b>Watch the demo</b></a> &nbsp;·&nbsp;
  <a href="#run-it"><b>Run it</b></a> &nbsp;·&nbsp;
  <a href="#how-it-works"><b>How it works</b></a> &nbsp;·&nbsp;
  <a href="docs-public/RUNBOOK.md"><b>Judge runbook</b></a>
</p>

<p align="center"><a href="https://youtu.be/I_NNiJVVn58"><img src="https://img.youtube.com/vi/I_NNiJVVn58/maxresdefault.jpg" width="900" alt="KeeperSet demo video"></a></p>
<p align="center"><sub>Click the image to watch the demo on YouTube.</sub></p>

<img src="assets/divider.svg" width="100%" alt="">

<a id="what-is-keeperset"></a>
## 📸 What is KeeperSet

- **One tool from memory card to client gallery.** Import, cull, edit, review, QC, export, bill and deliver, without moving files between four apps.
- **Automatic by default.** Every photo is culled and edited on its own: exposure, colour cast, highlights, shadows and a finishing Look. The photographer only checks and reworks.
- **Pay only for what ships.** US$0.05 for each approved photo that exports successfully. Rejects, previews, failed exports and re-exports are free. No subscription, no minimum.
- **Built in India for studios anywhere.** One US dollar price, cards from any country, invoices and receipts from Stripe. The sample studio is Northlight Events in London.

<img src="assets/pipeline.svg" width="100%" alt="KeeperSet pipeline">

<img src="assets/divider.svg" width="100%" alt="">

<a id="features"></a>
## ✨ Features

<table>
  <tr>
    <td width="33%" valign="top">🎞️ <b>Imports what cameras shoot</b><br>Canon, Nikon, Sony, Fujifilm, Olympus, Panasonic, Pentax and DNG RAW files, plus HEIF, AVIF, JPEG, PNG, WebP and TIFF. Duplicates by content are skipped.</td>
    <td width="33%" valign="top">🧠 <b>AI cull with reasons</b><br>Local CLIP embeddings and a perceptual hash group bursts and pick the best frame. A Laplacian check flags blur against the event. Every call says why.</td>
    <td width="33%" valign="top">🎚️ <b>Per photo auto edit</b><br>Exposure, warmth, tint, contrast, highlights, shadows and vibrance measured for each frame. Stage light colour casts are read from neutral midtones, so LED screens do not fool it.</td>
  </tr>
  <tr>
    <td valign="top">🎨 <b>Pro finishing and colour grading</b><br>Clarity, dehaze, fade, vignette and split toning on shadows and highlights. 11 built in Looks, from Stage light rescue to Cinematic teal and orange.</td>
    <td valign="top">👀 <b>Review on one screen</b><br>Each slider shows the automatic value and your change. Arrow keys move through keeps, one button returns to automatic, and a fix can be applied to the whole burst.</td>
    <td valign="top">🔎 <b>Describe to find</b><br>Type "speaker on stage" or "group photo" and matching frames come first. Text search runs on the server with the same local CLIP model.</td>
  </tr>
  <tr>
    <td valign="top">⏸️ <b>Hold with intents</b><br>Not sure yet? Hold a frame with brighten, warmer, crop tighter, needs retouch or ask client. Held frames are never exported or billed.</td>
    <td valign="top">✅ <b>QC before delivery</b><br>Holds resolved, blur flagged keeps acknowledged, near duplicate pairs, failed exports retried, sRGB and copyright set.</td>
    <td valign="top">📦 <b>Five delivery formats</b><br>JPEG, WebP, AVIF, PNG and TIFF, with long edge, quality, file names, EXIF artist and copyright, and location stripping.</td>
  </tr>
  <tr>
    <td valign="top">🖼️ <b>Client gallery</b><br>An unguessable link that shows only delivered photos, with an optional proof watermark on previews and a free ZIP download.</td>
    <td valign="top">❤️ <b>Client favourites</b><br>Clients heart photos in the gallery. The studio sees the count and downloads just the favourites as a free ZIP.</td>
    <td valign="top">💳 <b>Usage billing you can trust</b><br>A maximum charge before you export, the local ledger next to what Stripe confirmed, invoices and the Paid badge from signed webhooks.</td>
  </tr>
</table>

<details>
<summary><b>More detail</b></summary>

- **Looks:** Auto (each photo), Original, Clean and bright, Warm conference, Mono documentary, Stage light rescue, Crisp corporate, Cinematic teal and orange, Film warm fade, Airy pastel wedding, Moody low key. Studios can save their own.
- **RAW:** KeeperSet develops a RAW file from the full size preview the camera embeds in it, the same picture the camera shows on its back screen.
- **Export settings:** long edge (full, 4096, 3000 or 2048), quality, file name template, EXIF artist and copyright, location and camera serial stripping (on by default), sRGB conversion, and a watermark that applies only to proofing previews, never to paid deliverables.

</details>

<img src="assets/divider.svg" width="100%" alt="">

<a id="what-runs-on-its-own"></a>
## 🤖 What runs on its own

KeeperSet is built on one rule: automate every step by default, and leave the photographer to review and rework.

| Step | KeeperSet does it automatically | The photographer |
|---|---|---|
| Import | Reads RAW previews, skips duplicates, checks every file decodes | Drops in the card |
| Cull | Groups bursts, picks the sharpest frame, flags blur with a reason | Clicks "Accept all AI", overrides any call |
| Edit | Measures and corrects each photo, then applies the event Look | Nudges a slider, or applies a fix to the burst |
| QC | Runs the checklist and blocks delivery until it clears | Resolves what it lists |
| Bill | Records one unit per delivered photo, sends it to Stripe, invoices and charges | Nothing |
| Deliver | Builds the client gallery and collects favourites | Sends one link |

<img src="assets/divider.svg" width="100%" alt="">

<a id="pricing"></a>
## 💵 Pricing

**US$0.05 per approved photo that exports successfully.** Billed once per studio, event and source photo. No cap, no minimum, no subscription fee.

| Action | Cost |
|---|---|
| Import, cull, edit, preview, QC | Free |
| Rejected or held photos | Free |
| Failed exports | Free |
| Re-exporting a photo that already exported | Free (the ledger does not grow) |
| Downloads, the client gallery and favourites | Free |
| Each approved photo that exports successfully | **US$0.05** |

**When you pay.** Stripe sends an invoice when unbilled usage reaches US$10 or at the end of the month, whichever comes first, and charges the saved card.

**If a payment fails.** Stripe Smart Retries try again. Meanwhile the studio is marked past due, which pauses new billable exports; galleries already delivered keep working. The studio updates its card in the Stripe Customer Portal, and the paid invoice restores the plan.

**Worked example.** You approve 25 photos. KeeperSet shows a maximum of **US$1.25** before you start. One export fails and 24 succeed, so the ledger holds 24 units and the usage is **US$1.20** before tax. Retrying the failed one adds one unit. Retrying one that already succeeded adds none.

All prices are Stripe sandbox prices. No real money moves.

<img src="assets/divider.svg" width="100%" alt="">

<a id="how-it-works"></a>
## ⚙️ How it works

```mermaid
flowchart LR
  subgraph Browser
    UI[React 19 app<br/>Studio, Cull, Look, Review, QC, Export, Billing]
    G[Client gallery<br/>favourites]
  end
  subgraph Server[Node 24 + Express]
    P[Photo pipeline<br/>sharp, dHash, Laplacian, CLIP, auto edit]
    L[(SQLite<br/>photos, units, outbox, invoices)]
    O[Outbox worker]
    W[Webhook handler]
  end
  subgraph Stripe[Stripe sandbox]
    CO[Checkout]
    M[Billing Meter + metered price]
    I[Invoicing + threshold]
    PO[Customer Portal]
  end
  UI -->|REST| P
  G -->|token link| P
  P --> L
  L -->|export success creates unit + outbox row| O
  O -->|meter event, stable identifier| M
  UI -->|enrol| CO
  UI -->|update card| PO
  CO --> M
  M --> I
  I -->|signed events| W
  W -->|Paid badge, past due, invoices| L
```

**One delivered photo, from export to invoice:**

```mermaid
sequenceDiagram
  participant S as Studio (browser)
  participant K as KeeperSet server
  participant D as SQLite ledger
  participant M as Stripe Billing Meter
  participant I as Stripe Invoicing
  S->>K: Export 24 approved photos
  K->>K: render edits, encode, write file
  alt export succeeded
    K->>D: billable unit + outbox row (one transaction)
    K->>M: meter event, stable identifier ks_unit_N
  else export failed
    K->>D: marked failed, nothing billed
  end
  I->>I: invoice at US$10 unbilled or month end
  I-->>K: invoice.paid (signed webhook)
  K->>D: Paid badge
  I-->>K: invoice.payment_failed
  K->>D: past due, billable exports paused
```

**How Stripe is used**

| Stripe product | What for | Where |
|---|---|---|
| Checkout (subscription mode) | Enrols a studio on the metered plan and saves its card. The return page is verified on the server. | `server/billing/index.ts` |
| Billing Meter (sum) and a metered price | One meter event per delivered photo. The price is found by lookup key, so no id is hard coded. | `server/billing/stripe.ts`, `scripts/stripe-setup.ts` |
| Transactional outbox | A unit and its outbox row are written in one transaction. The worker sends the meter event with `ks_unit_<id>` as both identifier and idempotency key, so retries never double count. | `server/billing/ledger.ts`, `server/billing/outbox.ts` |
| Billing thresholds | Invoice as soon as unbilled usage reaches US$10, without moving the monthly cycle. | `server/billing/stripe.ts` |
| Invoicing and automatic charging | Monthly or threshold invoices charged to the saved card, with Smart Retries on failure. | Stripe |
| Customer Portal | The studio updates its card and sees its invoices. | `POST /api/billing/portal` |
| Meter event summaries | The page shows the local ledger next to what Stripe has confirmed, and says "Syncing with Stripe" until they match. | `server/billing/summary.ts` |
| Signed webhooks | `Stripe-Signature` verified events drive the Paid badge, past due and recovery. Nothing is marked paid from a browser redirect. | `server/billing/webhooks.ts` |
| Sandbox cycle close | "Close billing cycle now" resets the billing cycle anchor so judges see a real invoice without waiting a month. | `POST /api/billing/close-cycle` |

Safety rails: live Stripe keys are refused at startup, and Stripe metadata never contains photo names or URLs.

<details>
<summary><b>Where things live</b></summary>

| Area | Path |
|---|---|
| API contract shared by server and web | `apps/keeperset/shared/contract.ts` |
| Photo pipeline (ingest, analysis, auto edit, Looks, render, QC, export) | `apps/keeperset/server/photos/` |
| Stripe billing (ledger, outbox, summary, webhooks) | `apps/keeperset/server/billing/` |
| Web app pages | `apps/keeperset/web/src/pages/` |
| Stripe setup script (meter, product, price, portal) | `apps/keeperset/scripts/stripe-setup.ts` |

</details>

<img src="assets/divider.svg" width="100%" alt="">

<a id="run-it"></a>
## 🚀 Run it

1. **Prerequisites:** Node 24, a Stripe sandbox (test mode) account and the Stripe CLI.
2. **Clone and install:**
   ```bash
   git clone https://github.com/DarshanKrishna-DK/KeeperSet.git
   cd KeeperSet/apps/keeperset
   npm install
   ```
3. **Add your sandbox key:** copy the root `.env.example` to `apps/keeperset/.env.local` and set `STRIPE_SECRET_KEY` (it must start with `sk_test_` or `rk_test_`).
4. **Create the meter, product and price** in your sandbox:
   ```bash
   npm run stripe:setup
   ```
5. **Forward webhooks** in a second terminal, and copy the printed `whsec_...` value into `STRIPE_WEBHOOK_SECRET`:
   ```bash
   stripe listen --forward-to localhost:8787/api/stripe/webhook
   ```
6. **Build and start:**
   ```bash
   npm run build
   npm run dev
   ```
7. **Open** <http://localhost:8787>, create a studio and load the sample event. Test card: `4242 4242 4242 4242`, any future date, any CVC.

<details>
<summary><b>Environment variables</b> (names only, see <code>.env.example</code>)</summary>

| Variable | Purpose |
|---|---|
| `STRIPE_SECRET_KEY` | Sandbox key only. Live keys are refused. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the webhook endpoint. |
| `PUBLIC_BASE_URL` | Public origin for Checkout return URLs. On Render it falls back to `RENDER_EXTERNAL_URL`. |
| `PORT` | Defaults to 8787. |
| `DATA_DIR` | Where SQLite, originals, exports and the model cache live. |
| `GALLERY_DIR` | Optional local folder to import read only. Local development only. |
| `LOCAL_MODEL` | `on` or `off` for the local CLIP model. |

</details>

<details>
<summary><b>Troubleshooting</b></summary>

| Problem | Fix |
|---|---|
| Billing page says Stripe is not configured | Check `STRIPE_SECRET_KEY` in `.env.local` and restart; `/api/health` shows `stripeConfigured` |
| Paid badge never appears | Make sure `stripe listen` is running and `STRIPE_WEBHOOK_SECRET` matches what it printed |
| "Syncing with Stripe" stays on | Stripe aggregates meter events in the background; wait a minute or press Refresh from Stripe |
| First search is slow | The CLIP text model loads on first use, then searches are quick |
| A HEIC photo will not import | HEVC HEIC needs a licensed decoder; export it as JPEG, TIFF or AVIF |
| A RAW file will not import | The file has no full size embedded preview to develop from |

</details>

<img src="assets/divider.svg" width="100%" alt="">

<a id="deploy"></a>
## ☁️ Deploy

- **One Render web service** (`render.yaml`, Node 24, Singapore) serves the API and the built web app from the same origin, no CORS.
- **Build:** `npm ci --include=dev && npm run build`. **Start:** `npm start`. Health check at `/api/health`, autodeploy from `buildathon/keeperset`.
- **A persistent disk** at `/var/data` (`DATA_DIR`) keeps SQLite, exports and the model cache across restarts.
- **Secrets** go in the Render dashboard, never in git: `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
- **Register a webhook endpoint** at `https://<service>.onrender.com/api/stripe/webhook` for the checkout, subscription and invoice events.
- **Do not set `GALLERY_DIR`** on a public deployment.

<img src="assets/divider.svg" width="100%" alt="">

<a id="tests"></a>
## 🧪 Tests

```bash
cd apps/keeperset
npm test          # vitest: billing ledger and outbox, photo pipeline, auto edit, gallery and favourites
npx tsc --noEmit  # type check
```

<img src="assets/divider.svg" width="100%" alt="">

<a id="privacy"></a>
## 🔒 Privacy

- **No external AI on client photos.** Culling, auto edit and describe to find run on the server with a local CLIP model and plain image maths. Photos never leave it.
- **Nothing personal reaches Stripe.** Metadata carries only opaque ids, never photo names or URLs.
- **Location data is stripped** from delivered files by default.
- **Client gallery links** use unguessable tokens and show only delivered photos.

<img src="assets/divider.svg" width="100%" alt="">

<a id="built-at-make-it-count"></a>
## 🏗️ Built at Make It Count

All code under `apps/keeperset` was written during the event on **13 Dec 2026**.

Before the event, the author had a private photo discovery app called PicFind (Express, React, sharp, Appwrite, Dodo Payments). KeeperSet reuses ideas and patterns from it, not code.

| | Reused (ideas and patterns only) | New at the event |
|---|---|---|
| Image handling | Conventions for a sharp based image pipeline | RAW and HEIF import, blur detection, dHash grouping, local CLIP, per photo auto edit, colour grading, Looks, QC, five export formats |
| Billing | Design of an export and billing ledger from the PicFind product doc | Billing Meter, metered price lookup, transactional outbox, Checkout, thresholds, Invoicing, Customer Portal, signed webhooks |
| Quality | The general test approach | All tests for the new code |
| Product | Nothing | Studio workflow, review on one screen, describe to find, hold with intents, client gallery and favourites |
| Payments provider | Dodo Payments was used in PicFind | Not used here. KeeperSet uses Stripe only. |

<img src="assets/divider.svg" width="100%" alt="">

<a id="vision"></a>
## 🌱 Vision

- **Learn a studio's style from a handful of edits,** not thousands, and apply it on import.
- **Catch closed eyes and missed focus on faces** during the cull.
- **Deliver straight to where clients already are:** Lightroom, Google Drive and Dropbox.
- **Local currency prices** for studios that would rather not pay in US dollars.

> **Status.** KeeperSet is a buildathon build running on the Stripe sandbox. There are no paying customers yet, and no real money moves.

---

<p align="center">
  <img src="assets/keeperset-mark.svg" height="40" alt="KeeperSet mark"><br>
  <b>KeeperSet</b>: keep the keepers, pay for what you deliver.<br>
  Built in India for event photographers everywhere.
</p>
