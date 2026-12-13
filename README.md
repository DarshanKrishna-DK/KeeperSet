<p align="center"><img src="assets/readme-banner.svg" width="100%" alt="KeeperSet: keep the keepers, pay for what you deliver"></p>

<p align="center"><img src="assets/keeperset-logo.svg" height="72" alt="KeeperSet logo"></p>

<p align="center">
  <a href="https://github.com/DarshanKrishna-DK/KeeperSet"><img alt="Typing headline" src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=600&size=24&duration=3200&pause=1200&color=FF5A3C&center=true&vCenter=true&width=720&height=48&lines=Keep+the+keepers.;Pay+for+what+you+deliver.;US%240.10+per+approved+photo+exported."></a>
</p>

<p align="center">
  <img alt="Stripe Billing Meters" src="https://img.shields.io/badge/Stripe-Billing_Meters-FF5A3C?style=for-the-badge&labelColor=111110">
  <img alt="Stripe Checkout" src="https://img.shields.io/badge/Stripe-Checkout-FF5A3C?style=for-the-badge&labelColor=111110">
  <img alt="Stripe Invoicing" src="https://img.shields.io/badge/Stripe-Invoicing-FF5A3C?style=for-the-badge&labelColor=111110">
  <img alt="Signed webhooks" src="https://img.shields.io/badge/Stripe-Signed_Webhooks-FF5A3C?style=for-the-badge&labelColor=111110">
</p>
<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Node 24" src="https://img.shields.io/badge/Node-24-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-ledger-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Transformers.js CLIP" src="https://img.shields.io/badge/Transformers.js-local_CLIP-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Render" src="https://img.shields.io/badge/Deploy-Render-F0EEEA?style=flat-square&labelColor=111110">
  <img alt="Sandbox only" src="https://img.shields.io/badge/Stripe_mode-Sandbox_only-FF5A3C?style=flat-square&labelColor=111110">
</p>

<p align="center"><sub>Built for the <b>Stripe x The Product Folks "Make It Count" buildathon</b>, 13 Dec 2026. Target buyer: UK event photography studio (persona).</sub></p>

<p align="center">
  <a href="#run-it-locally"><b>Run it</b></a> &nbsp;|&nbsp;
  <a href="#how-stripe-is-used"><b>How Stripe is used</b></a> &nbsp;|&nbsp;
  <a href="docs-public/RUNBOOK.md"><b>Judge runbook (2 min)</b></a> &nbsp;|&nbsp;
  <a href="docs-public/SUBMISSION.md"><b>Submission one-pager</b></a>
</p>

<img src="assets/divider.svg" width="100%" alt="">

## The problem

Event photography studios shoot hundreds to thousands of frames per event. Culling, consistent edits, export and client delivery are usually separate jobs in separate tools, and the agencies that take the work off a studio charge retainers whether or not a single photo ships.

Our persona is a UK event photography studio that works overseas shoots: conferences, galas and weddings. It wants to pay for finished work, not for access.

## What KeeperSet does

One pipeline from memory card to client gallery, and the only thing that costs money is a delivered photo.

| Step | What happens |
|---|---|
| **Import** | Upload frames, or load the bundled sample event. Duplicates by content are skipped. |
| **Cull** | A local CLIP model plus a dHash perceptual hash group near-duplicates and pick the best frame. A Laplacian variance check flags blur against the event median. Every call is a suggestion with a human readable reason. |
| **Hold** | Not sure yet? Put a frame on hold with an intent such as brighten, warmer, crop tighter, needs retouch or ask client. Held frames are never exported or billed until you keep them. |
| **Look** | Event wide edit settings: exposure, warmth, tint, contrast, highlights, shadows, saturation, vibrance, noise reduction, sharpening, black and white, straighten, plus per photo auto exposure and white balance. |
| **Review** | A grid and a loupe view with ratings, filters (blur flagged, bursts, on hold) and bulk actions. One click accepts every AI suggestion, and you can override any of them. |
| **QC** | A checklist that must clear before delivery: holds resolved, blur flagged keeps acknowledged, near-duplicate pairs, failed exports retried, sRGB and copyright set. |
| **Export and bill** | Shows the maximum you can be charged before you start. Each frame that exports successfully creates one billable unit. |
| **Deliver** | A client gallery link that shows only successfully exported photos, with an optional proof watermark on previews. A zip download is free. |

<details>
<summary><b>Export settings</b></summary>

Long edge (full, 4096, 3000 or 2048), JPEG quality, file name template, EXIF artist and copyright, location and camera serial stripping (on by default), sRGB conversion, and a watermark that applies only to client proofing previews, never to paid deliverables.

</details>

<img src="assets/divider.svg" width="100%" alt="">

## Pricing

**US$0.10 per approved photo that is successfully exported.** Billed once per studio, event and source photo.

| Action | Cost |
|---|---|
| Import, cull, edit, preview, QC | Free |
| Rejected or held photos | Free |
| Failed exports | Free |
| Re-exporting a photo that already exported | Free (the ledger does not grow) |
| Downloads and the client gallery | Free |
| Each approved photo that exports successfully | **US$0.10** |

**Worked example.** You approve 25 photos. KeeperSet shows a maximum of **US$2.50** before you start. One export fails and 24 succeed, so the ledger holds 24 units and the invoice is **US$2.40** before tax. Retrying the failed one later adds a single unit. Retrying one that already succeeded adds none.

All prices are Stripe sandbox prices. No real money moves.

<img src="assets/divider.svg" width="100%" alt="">

## How Stripe is used

| Stripe product | Role in KeeperSet |
|---|---|
| **Checkout** (subscription mode) | Enrols a studio on the metered plan. The return page verifies the session on the server. |
| **Billing Meter** (sum) and a **metered price** | One meter event per billable photo. The price is found at runtime by lookup key, so no price or meter id is hard coded. |
| **Transactional outbox** | A billable unit and its outbox row are written in one database transaction. A worker then sends the meter event with a stable identifier (`ks_unit_<id>`) used as both the event identifier and the idempotency key, so retries never double count. |
| **Invoicing** | The sandbox "Close billing cycle now" action resets the billing cycle anchor so Stripe generates the invoice immediately, instead of waiting a month. |
| **Webhooks** (signed) | Verified `Stripe-Signature` events drive the Paid badge and invoice state. Nothing is ever marked paid from a browser redirect. |

The UI shows two numbers on purpose: the **local ledger** and what **Stripe has confirmed** from meter event summaries. While Stripe is still aggregating, the page says "Syncing with Stripe" and the close button stays disabled until the numbers match.

Safety rails: live Stripe keys are refused at startup, and Stripe metadata never contains photo names or URLs.

<img src="assets/divider.svg" width="100%" alt="">

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React 19 app<br/>Studio, Cull, Look, QC, Export, Billing]
  end
  subgraph Server[Node 24 + Express]
    P[Photo pipeline<br/>sharp, dHash, Laplacian, CLIP]
    L[(SQLite<br/>photos, units, outbox)]
    O[Outbox worker]
    W[Webhook handler]
  end
  subgraph Stripe[Stripe sandbox]
    CO[Checkout]
    M[Billing Meter + metered price]
    I[Invoicing]
  end
  UI -->|REST| P
  P --> L
  L -->|export success creates unit + outbox row| O
  O -->|meter event, stable identifier| M
  UI -->|enrol| CO
  CO --> M
  M --> I
  I -->|signed events| W
  W -->|updates badge and invoices| L
  L --> UI
```

<details>
<summary><b>Tech and where things live</b></summary>

| Area | Path |
|---|---|
| API contract shared by server and web | `apps/keeperset/shared/contract.ts` |
| Photo pipeline (ingest, analysis, looks, render, QC, export) | `apps/keeperset/server/photos/` |
| Stripe billing (ledger, outbox, summary, webhooks) | `apps/keeperset/server/billing/` |
| Web app pages | `apps/keeperset/web/src/pages/` |
| Stripe setup script (creates meter, product, price) | `apps/keeperset/scripts/stripe-setup.ts` |

</details>

<img src="assets/divider.svg" width="100%" alt="">

## Run it locally

Prerequisites: Node 24 and a Stripe sandbox (test mode) account with the Stripe CLI installed.

```bash
cd apps/keeperset
npm install
```

1. Copy the root `.env.example` to `apps/keeperset/.env.local` and fill in your sandbox `STRIPE_SECRET_KEY` (it must start with `sk_test_` or `rk_test_`).
2. Create the meter, product and price in your sandbox:
   ```bash
   npm run stripe:setup
   ```
3. In a second terminal, forward webhooks and copy the printed `whsec_...` value into `STRIPE_WEBHOOK_SECRET` in `.env.local`:
   ```bash
   stripe listen --forward-to localhost:8787/api/stripe/webhook
   ```
4. Build and start:
   ```bash
   npm run build
   npm run dev
   ```
5. Open <http://localhost:8787>. Test card: `4242 4242 4242 4242`, any future date, any CVC.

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
<summary><b>Tests</b></summary>

```bash
cd apps/keeperset
npm test
```

</details>

<img src="assets/divider.svg" width="100%" alt="">

## Deploy on Render

- One Render web service defined in `render.yaml` serves the API and the built web app from the same origin.
- Attach a persistent disk and point `DATA_DIR` at its mount so SQLite, exports and the model cache survive restarts.
- Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in the Render dashboard. Never commit them.
- Register a webhook endpoint at `https://<your-service>.onrender.com/api/stripe/webhook` for the checkout, subscription and invoice events, and use its signing secret.
- Do not set `GALLERY_DIR` on a public deployment.

<img src="assets/divider.svg" width="100%" alt="">

## Privacy

- The `Gallery/` folder is local only. It is git ignored and never uploaded anywhere.
- No external AI. Near-duplicate grouping and blur detection run on the server with a local CLIP model and plain image maths.
- No photo names or URLs are ever sent to Stripe. Metadata carries only opaque ids.
- Client gallery links use unguessable tokens and show only successfully exported photos.

<img src="assets/divider.svg" width="100%" alt="">

## Built at Make It Count

All code under `apps/keeperset` was written during the event on **13 Dec 2026**.

Before the event, the author had a private photo discovery app called PicFind (Express, React, sharp, Appwrite, Dodo Payments). KeeperSet reuses ideas and patterns from it, not code.

| | Reused (ideas and patterns only) | New at the event |
|---|---|---|
| Image handling | Conventions for a sharp based image pipeline | Blur detection, dHash grouping, local CLIP embeddings, edit Looks, QC, export with EXIF handling |
| Billing | Design of an export and billing ledger from the PicFind product doc | Stripe Billing Meter, metered price lookup, transactional outbox, Checkout, Invoicing, signed webhooks, sandbox cycle close |
| Quality | The general test approach | All tests for the new code |
| Product | Nothing | Studio workflow, hold with intents, client gallery, judge friendly billing page |
| Payments provider | Dodo Payments was used in PicFind | Not used here. KeeperSet uses Stripe only. |

There are no real customers. The target buyer is a UK event photography studio (persona).

---

<p align="center">
  <b>KeeperSet</b>: keep the keepers, pay for what you deliver.<br>
  Stripe sandbox only. No real money moves.
</p>
