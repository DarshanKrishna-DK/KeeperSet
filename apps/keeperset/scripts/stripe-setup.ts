// Idempotent sandbox setup: Billing Meter, Product, metered monthly Price (lookup_key), optional webhook endpoint.
// Usage: npm run stripe:setup [-- --webhook https://your-host --env-file .env.local]
// Prints only object IDs and livemode. Never prints keys or webhook secrets.
import fs from "node:fs";
import path from "node:path";
import {
  getStripe, ensureSandbox, keyProblem, findMeterId, findPriceId, PRICE_LOOKUP_KEY, LEGACY_PRICE_LOOKUP_KEYS, METER_DISPLAY_NAME, PRODUCT_NAME, WEBHOOK_EVENTS,
  needsInvoiceThreshold, invoiceThresholdParams, PORTAL_METADATA, PORTAL_HEADLINE,
} from "../server/billing/stripe.ts";
import { METER_EVENT_NAME } from "../server/billing/ledger.ts";
import { UNIT_PRICE_CENTS, INVOICE_THRESHOLD_CENTS } from "../shared/contract.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const problem = keyProblem();
  if (problem) throw new Error(problem);
  const stripe = getStripe()!;
  await ensureSandbox();

  let meterId = await findMeterId(stripe);
  if (!meterId) {
    const meter = await stripe.billing.meters.create({
      display_name: METER_DISPLAY_NAME,
      event_name: METER_EVENT_NAME,
      default_aggregation: { formula: "sum" },
      customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
      value_settings: { event_payload_key: "value" },
    });
    meterId = meter.id;
    console.log(`meter created: ${meterId} livemode=${meter.livemode}`);
  } else console.log(`meter exists: ${meterId}`);

  let priceId = await findPriceId(stripe);
  if (priceId) {
    const p = await stripe.prices.retrieve(priceId);
    if (p.recurring?.meter !== meterId) console.warn(`WARNING: price ${priceId} is tied to meter ${p.recurring?.meter}, expected ${meterId}`);
    console.log(`price exists: ${priceId} product=${typeof p.product === "string" ? p.product : p.product.id} livemode=${p.livemode}`);
  } else {
    const existing = await stripe.products.search({ query: `active:'true' AND metadata['keeperset']:'export'` }).catch(() => null);
    const product =
      existing?.data[0] ??
      (await stripe.products.create({ name: PRODUCT_NAME, metadata: { keeperset: "export" } }, { idempotencyKey: "ks_setup_product_v1" }));
    const price = await stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: UNIT_PRICE_CENTS,
      recurring: { interval: "month", usage_type: "metered", meter: meterId },
      lookup_key: PRICE_LOOKUP_KEY,
      transfer_lookup_key: true,
      nickname: `US$${(UNIT_PRICE_CENTS / 100).toFixed(2)} per approved exported photo`,
    }, { idempotencyKey: `ks_setup_price_${PRICE_LOOKUP_KEY}` });
    priceId = price.id;
    console.log(`price created: ${priceId} product=${product.id} livemode=${price.livemode}`);
  }

  // Move sandbox subscriptions still on a legacy price to the current one, so the app quote and Stripe agree.
  const legacy = await stripe.prices.list({ lookup_keys: LEGACY_PRICE_LOOKUP_KEYS, limit: 10 });
  const legacyIds = new Set(legacy.data.map((p) => p.id));
  if (legacyIds.size && priceId) {
    for await (const sub of stripe.subscriptions.list({ status: "active", limit: 100 })) {
      for (const item of sub.items.data) {
        if (!legacyIds.has(item.price.id)) continue;
        await stripe.subscriptions.update(sub.id, { items: [{ id: item.id, price: priceId }], proration_behavior: "none" });
        console.log(`subscription ${sub.id}: moved ${item.price.id} -> ${priceId}`);
      }
    }
  }

  // Usage threshold bundling: invoice early once unbilled usage reaches INVOICE_THRESHOLD_CENTS (cycle anchor kept).
  let thresholdSet = 0;
  let thresholdOk = 0;
  for await (const sub of stripe.subscriptions.list({ status: "all", limit: 100 })) {
    if (!needsInvoiceThreshold(sub)) {
      if (sub.billing_thresholds?.amount_gte === INVOICE_THRESHOLD_CENTS) thresholdOk++;
      continue;
    }
    try {
      await stripe.subscriptions.update(sub.id, invoiceThresholdParams(), { idempotencyKey: `ks_threshold_${sub.id}_${INVOICE_THRESHOLD_CENTS}` });
      thresholdSet++;
      console.log(`subscription ${sub.id} (${sub.status}): billing_thresholds.amount_gte=${INVOICE_THRESHOLD_CENTS} set`);
    } catch (err) {
      console.warn(`subscription ${sub.id}: could not set threshold: ${(err as Error).message}`);
    }
  }
  console.log(`invoice threshold: ${thresholdSet} set, ${thresholdOk} already had it`);

  // Customer Portal: sessions need a configuration. Use the account default if one exists, else ours.
  let defaultPortal: string | null = null;
  let ourPortal: string | null = null;
  for await (const c of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (c.is_default) defaultPortal = c.id;
    if (!ourPortal && c.metadata?.keeperset === PORTAL_METADATA.keeperset) ourPortal = c.id;
  }
  if (defaultPortal) console.log(`portal configuration (account default) exists: ${defaultPortal}${ourPortal ? `; keeperset configuration ${ourPortal}` : ""}`);
  else if (ourPortal) console.log(`portal configuration exists: ${ourPortal} (keeperset, not default; the app passes it explicitly)`);
  else {
    const cfg = await stripe.billingPortal.configurations.create(
      {
        business_profile: { headline: PORTAL_HEADLINE },
        features: { payment_method_update: { enabled: true }, invoice_history: { enabled: true } },
        metadata: { ...PORTAL_METADATA },
      },
      { idempotencyKey: "ks_setup_portal_v1" },
    );
    console.log(`portal configuration created: ${cfg.id} is_default=${cfg.is_default} livemode=${cfg.livemode}`);
  }

  const webhookBase = arg("--webhook");
  if (webhookBase) {
    const url = `${webhookBase.replace(/\/+$/, "")}/api/stripe/webhook`;
    const envFile = arg("--env-file");
    let found: string | null = null;
    for await (const ep of stripe.webhookEndpoints.list({ limit: 100 })) if (ep.url === url) found = ep.id;
    if (found) {
      await stripe.webhookEndpoints.update(found, { enabled_events: [...WEBHOOK_EVENTS], disabled: false });
      console.log(`webhook endpoint exists: ${found} (secret is only revealed at creation; delete it and rerun to rotate into --env-file)`);
    } else {
      const ep = await stripe.webhookEndpoints.create({ url, enabled_events: [...WEBHOOK_EVENTS], description: "KeeperSet billing" });
      console.log(`webhook endpoint created: ${ep.id} livemode=${ep.livemode} url=${url}`);
      if (envFile && ep.secret) {
        const file = path.resolve(envFile);
        const prev = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
        const lines = prev.split(/\r?\n/).filter((l) => l && !l.startsWith("STRIPE_WEBHOOK_SECRET="));
        lines.push(`STRIPE_WEBHOOK_SECRET=${ep.secret}`);
        fs.writeFileSync(file, lines.join("\n") + "\n");
        console.log(`STRIPE_WEBHOOK_SECRET written to ${file} (not printed)`);
      } else if (!envFile) console.log("pass --env-file <path> to store the signing secret");
    }
  }
  console.log("stripe setup done");
}

main().catch((err) => {
  console.error("stripe setup failed:", (err as Error).message);
  process.exit(1);
});
