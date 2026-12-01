import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const donationId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const minimumSatang = 1_000;
export const maximumSatang = 99_999_999;

type Donation = {
  id: string;
  amount: number;
  return_url: string;
  provider_reference: string | null;
};

let database: DatabaseSync | undefined;

function donations() {
  if (database) return database;
  const path = process.env.DONATION_DATABASE_PATH || "data/donations.sqlite";
  mkdirSync(dirname(path), { recursive: true });
  const store = new DatabaseSync(path);
  store.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS donations (
      id TEXT PRIMARY KEY, amount INTEGER NOT NULL, return_url TEXT NOT NULL,
      provider_reference TEXT UNIQUE
    );
  `);
  database = store;
  return store;
}

function httpsOrigin(value: string | undefined) {
  const url = new URL(value || "");
  if (url.protocol !== "https:" || url.username || url.password || url.href !== url.origin + "/") {
    throw new Error("An HTTPS origin is required");
  }
  return url.origin;
}

export function paymentConfig() {
  const clientId = process.env.ME_COIN_CLIENT_ID?.trim();
  const secret = process.env.ME_COIN_CLIENT_SECRET?.trim();
  const mode = process.env.ME_COIN_MODE;
  if (process.env.DONATIONS_ENABLED !== "true") return null;
  if (!clientId || !secret || clientId.includes(":") || (mode !== "sandbox" && mode !== "live")) {
    throw new Error("ME Coin configuration is incomplete");
  }
  return {
    authorization: "Basic " + Buffer.from(`${clientId}:${secret}`).toString("base64"),
    origin: httpsOrigin(process.env.APP_URL),
    api: httpsOrigin(process.env.ME_COIN_API_BASE_URL),
    mode,
  };
}

type Config = NonNullable<ReturnType<typeof paymentConfig>>;
type Payment = {
  reference: string;
  status: string;
  amountSatang: string | number;
  currency: string;
  checkoutSessionId?: string;
  checkoutUrl?: string;
  completedAt?: string;
};

async function meCoin(config: Config, path: string, body?: object, key?: string) {
  const response = await fetch(config.api + "/v1/integrations" + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
    headers: {
      Accept: "application/json",
      Authorization: config.authorization,
      ...(body && { "Content-Type": "application/json" }),
      ...(key && { "Idempotency-Key": key }),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`ME Coin responded with HTTP ${response.status}`);
  return response.json();
}

async function verifyService(config: Config) {
  const { service, scopes } = await meCoin(config, "/service");
  if (service?.code !== "MPT_DONATE" || service.domain !== new URL(config.origin).hostname ||
      service.environment !== (config.mode === "live" ? "PRODUCTION" : "SANDBOX") ||
      service.status !== "ACTIVE" || !Array.isArray(scopes) ||
      !["payments:create", "payments:read"].every((scope) => scopes.includes(scope))) {
    throw new Error("ME Coin service does not match this deployment");
  }
}

function paymentView(config: Config, donation: Donation, payment: Payment) {
  if (!payment || !/^PAY_[A-Z0-9_]{5,100}$/.test(payment.reference) ||
      (donation.provider_reference && donation.provider_reference !== payment.reference) ||
      payment.currency !== "thb" || String(payment.amountSatang) !== String(donation.amount) ||
      !payment.checkoutSessionId?.startsWith(config.mode === "live" ? "cs_live_" : "cs_test_")) {
    throw new Error("ME Coin payment does not match this donation");
  }
  const checkout = payment.checkoutUrl ? new URL(payment.checkoutUrl) : null;
  const validCheckout = checkout?.origin === "https://checkout.stripe.com" && !checkout.username && !checkout.password;
  return {
    amountSatang: donation.amount,
    status: payment.status === "SUCCEEDED" && !Number.isFinite(Date.parse(payment.completedAt || ""))
      ? "PROCESSING" : payment.status,
    checkoutUrl: ["PROCESSING", "FAILED", "REQUIRES_ACTION"].includes(payment.status) && validCheckout ? checkout.href : null,
    mode: config.mode,
  };
}

function findDonation(id: string) {
  return donations().prepare("SELECT * FROM donations WHERE id = ?").get(id) as Donation | undefined;
}

export async function startDonation(config: Config, id: string, amount: number) {
  await verifyService(config);
  const callback = new URL("/donate", config.origin);
  callback.searchParams.set("intent", id);
  donations().prepare(
    "INSERT INTO donations (id, amount, return_url) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING",
  ).run(id, amount, callback.href);
  const donation = findDonation(id)!;
  if (donation.amount !== amount) return null;
  if (donation.provider_reference) return readDonation(config, id);

  const { payment } = await meCoin(config, "/checkout-sessions", {
    amountSatang: amount,
    description: config.mode === "live" ? "สนับสนุน ME PROMPT TECHNOLOGY" : "MPT Donate (ทดสอบ)",
    externalReference: id,
    successUrl: donation.return_url,
    cancelUrl: donation.return_url,
  }, `mpt-donate:${id}`);
  const view = paymentView(config, donation, payment);
  const updated = donations().prepare(
    "UPDATE donations SET provider_reference = ? WHERE id = ? AND (provider_reference IS NULL OR provider_reference = ?)",
  ).run(payment.reference, id, payment.reference);
  if (updated.changes !== 1) throw new Error("Conflicting ME Coin payment reference");
  return view;
}

export async function readDonation(config: Config, id: string) {
  const donation = findDonation(id);
  if (!donation) return null;
  if (!donation.provider_reference) {
    return { amountSatang: donation.amount, status: "CREATED", checkoutUrl: null, mode: config.mode };
  }
  const { payment } = await meCoin(config, "/payments/" + encodeURIComponent(donation.provider_reference));
  return paymentView(config, donation, payment);
}

export async function donationReadiness() {
  const config = paymentConfig();
  if (!config) return "disabled";
  donations().prepare("SELECT 1").get();
  await verifyService(config);
  return config.mode;
}
