# KeeperSet: submission summary

**Event:** Stripe x The Product Folks "Make It Count" buildathon, 13 Dec 2026.
**Deployed URL:** `<add deployed URL>`
**Repository:** `<add repository URL>`

## Product

KeeperSet takes an event photo shoot from memory card to client gallery in one tool: import, AI assisted cull, hold with intents, edit Looks, review, QC, export and deliver. A studio pays **US$0.05 per approved photo that is successfully exported**, once per studio, event and source photo, with no cap, no minimum and no subscription fee. Previews, rejects, failed exports, re-exports and downloads are free. Stripe invoices at US$10 of unbilled usage or at month end, whichever comes first, and charges the saved card.

## Buyer outside India

Target buyer: event photography studios anywhere in the world. KeeperSet is built in India and sold in one US dollar price to studios abroad; the sample studio is Northlight Events in London. A studio like this shoots conferences, galas and weddings, handles hundreds to thousands of frames per event, and today pays retainers or juggles separate culling, editing and delivery tools. Usage based pricing in US dollars matches how it wants to pay: only for finished, delivered work. There are no real customers yet.

## AI work that is real

- Near-duplicate grouping with a local CLIP image embedding model (Transformers.js) plus a dHash perceptual hash, with best frame selection per burst.
- Blur detection with the variance of the Laplacian, compared to an event adaptive threshold.
- Per photo auto exposure and white balance.
- Every AI call is a suggestion with a human readable reason, and the photographer can override it.
- No external AI service is called. Models run on the server.

## Stripe products and how they fit together

1. **Checkout** (subscription) enrols a studio on the metered plan.
2. A **Billing Meter** (sum) records one event per billable photo, and a **metered price** found by lookup key turns usage into money.
3. A **transactional outbox** writes the billable unit and its outbox row in one database transaction, then sends the meter event with a stable identifier used as both identifier and idempotency key.
4. **Invoicing** produces the invoice. In the sandbox, a "Close billing cycle now" action resets the billing cycle anchor so judges see an invoice in seconds.
5. **Signed webhooks** update the invoice state and the Paid badge. Nothing is marked paid from a browser redirect.

The billing page shows the local ledger beside the usage Stripe has confirmed, and blocks closing the cycle until they match.

## Real versus sample data

| Item | Status |
|---|---|
| Sample photos | Synthetic, generated procedurally. No real people or client photos. |
| Stripe customers, subscriptions, meter events, invoices | Real Stripe sandbox objects |
| Money | None. Sandbox only, live keys are refused at startup. |
| Webhooks | Real signed events from the Stripe sandbox |
| Customers | None. The studio persona is illustrative. |

## What was reused

Before the event the author had a private photo discovery app, PicFind (Express, React, sharp, Appwrite, Dodo Payments). KeeperSet reuses only ideas and patterns: sharp image pipeline conventions, the design of an export and billing ledger, and the test approach. All code under `apps/keeperset` was written during the event on 13 Dec 2026.

## Privacy

The local `Gallery/` folder is never uploaded. No photo names or URLs go to Stripe. Client gallery links use unguessable tokens and show only successfully exported photos.
