# KeeperSet live walkthrough for judges (about 2 minutes)

Everything runs on a Stripe sandbox. No real money moves. Test card: `4242 4242 4242 4242`, any future expiry date, any CVC.

## Steps

1. **Open the app.** Go to the deployed URL (see the README). If the free Render service was asleep, the first load can take up to a minute.
2. **Studio.** Open the Studio page. If the plan is not active, choose to enrol: Stripe Checkout opens, pay with the test card above, and you return to the app. The billing badge changes only after Stripe confirms through a webhook.
3. **Load the sample.** Click the sample event button. It creates a set of synthetic photos generated procedurally, then analysis runs locally.
4. **Accept all AI.** Open the event and click **Accept all AI suggestions**. Near-duplicate bursts are grouped and the best frame is kept.
5. **Blur reason and override.** Use the **Blur flagged** filter, open one frame, read the reason (for example sharpness against the event median), then override the decision yourself. The AI suggests, the photographer decides.
6. **Hold with an intent.** On a frame you are unsure about, choose **Hold** and attach an intent such as "brighten" or "ask client". Held frames are not exported or billed.
7. **Look.** Open the Look page. Move the exposure and warmth sliders and watch the before and after preview change.
8. **QC.** Open QC and clear the checklist items (resolve holds, acknowledge blur flagged keeps).
9. **Export and bill.** Open Export. The quote shows a maximum of **US$1.25** for 25 approved photos. Tick **Demo: simulate 1 failed export** and start the export.
10. **Result.** 24 succeeded and 1 failed. The failed one is free. Click **Retry** on a succeeded item to show that the ledger stays at **24**, because a photo is billed once per studio and event.
11. **Billing page.** The ledger shows **US$1.20** (24 units). You will first see **Syncing with Stripe**, then Stripe confirms **24** meter units.
12. **Close the cycle.** Click **Close billing cycle now (sandbox)**. It is disabled until Stripe confirms the usage, on purpose.
13. **Invoice paid by webhook.** The invoice appears, a signed `invoice.paid` webhook arrives, and the badge turns **Paid**. The recent webhooks list shows the event.
14. **Hosted invoice.** Click the hosted invoice link to open the Stripe invoice page.
15. **Deliver (optional).** Open the client gallery link. It shows only the photos that exported successfully.

## If Stripe aggregation is slow

Meter events can take a short time to aggregate in Stripe. If the page still says syncing after a minute, press the sync button on the Billing page once, then wait. If it still lags, show the **clearly labelled completed cycle from the rehearsal** run on the same sandbox. Say plainly that it is the rehearsal. Never fake a paid status: the badge is driven only by verified Stripe webhooks.

## What to point out

- The maximum charge is shown before export, and the invoice matches the ledger exactly.
- Failed exports and re-exports are free, and the ledger is idempotent.
- Meter events carry a stable identifier, so network retries cannot double count.
- No photo names or URLs are sent to Stripe.
