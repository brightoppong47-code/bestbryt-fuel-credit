// Paystack sandbox only. No function in this module accepts a live API key.
import { ConvexError } from "convex/values";

export const TEST_CALLBACK = "https://fuel.bestbrytventures.com/settings?tab=payments";
export const TEST_REFERENCE = /^BBV-TEST-[a-f0-9]{32}$/;
export function testConfiguration() {
  const key = process.env.PAYSTACK_TEST_SECRET_KEY ?? "";
  return { enabled: process.env.PAYSTACK_TEST_ENABLED === "true", key, validKey: /^sk_test_[A-Za-z0-9]+$/.test(key) };
}
export function requireTestKey() {
  const config = testConfiguration();
  if (!config.enabled || !config.validKey) throw new ConvexError("Paystack testing is not configured. Add a test key in the server settings. Live keys are not accepted here.");
  return config.key;
}
export function testAmount(amountGhs: number) {
  const pesewas = Math.round(amountGhs * 100);
  if (!Number.isFinite(amountGhs) || !Number.isSafeInteger(pesewas) || pesewas < 100 || pesewas > 100000 || Math.abs(amountGhs * 100 - pesewas) > 0.00001) {
    throw new ConvexError("Enter a test amount from GH₵1 to GH₵1,000 with up to two decimal places.");
  }
  return pesewas;
}
export function checkoutUrl(value: unknown) {
  if (typeof value !== "string") throw new Error("Invalid checkout URL");
  const url = new URL(value);
  if (url.origin !== "https://checkout.paystack.com" || url.username || url.password || !/^\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.search || url.hash) throw new Error("Invalid checkout URL");
  return url.href;
}
export async function paystackRequest(key: string, path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    const response = await fetch("https://api.paystack.co" + path, {
      method: body ? "POST" : "GET", redirect: "error",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok || result?.status !== true || !result.data || typeof result.data !== "object" || Array.isArray(result.data)) throw new Error("Provider response unavailable");
    return result.data;
  } catch { throw new ConvexError("Paystack could not confirm the test request. Check its status before starting another test."); }
}

// Verify raw bytes with Web Crypto. New signing secrets fail closed rather than
// falling back to legacy signatures; existing dashboards may still use legacy.
export async function validTestWebhook(body: Uint8Array, headers: Headers, now = Date.now()) {
  const apiKey = requireTestKey();
  const signingSecret = process.env.PAYSTACK_TEST_WEBHOOK_SECRET ?? "";
  const modern = headers.get("paystack-signature");
  let secret = apiKey, payload = body, signatures: string[] = [];
  if (modern !== null || signingSecret) {
    if (!/^whsec_[A-Za-z0-9_\-]+$/.test(signingSecret) || !modern) return false;
    const timestamps: string[] = [];
    for (const part of modern.split(",")) {
      const separator = part.indexOf("="); if (separator < 0) continue;
      const name = part.slice(0, separator).trim(), value = part.slice(separator + 1).trim();
      if (name === "t") timestamps.push(value);
      if (name === "v1") { const match = /^whk_[A-Za-z0-9_\-]+:([a-f0-9]{128})$/.exec(value); if (match) signatures.push(match[1]); }
    }
    if (timestamps.length !== 1 || !/^\d+$/.test(timestamps[0])) return false;
    const timestamp = Number(timestamps[0]);
    if (!Number.isSafeInteger(timestamp) || Math.abs(now / 1000 - timestamp) > 300) return false;
    const prefix = new TextEncoder().encode(timestamps[0] + ".");
    payload = new Uint8Array(prefix.length + body.length); payload.set(prefix); payload.set(body, prefix.length); secret = signingSecret;
  } else {
    const legacy = headers.get("x-paystack-signature"); if (legacy) signatures = [legacy];
  }
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["verify"]);
  for (const hex of signatures) {
    if (!/^[a-f0-9]{128}$/.test(hex)) continue;
    const signature = Uint8Array.from(hex.match(/../g)!, n => parseInt(n, 16));
    if (await crypto.subtle.verify("HMAC", key, signature, new Uint8Array(payload))) return true;
  }
  return false;
}

export async function readWebhookBody(request: Request) {
  if (Number(request.headers.get("content-length")) > 65536) throw new Error("Webhook too large");
  const reader = request.body?.getReader(); if (!reader) throw new Error("Empty webhook");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.length;
    if (size > 65536) { await reader.cancel(); throw new Error("Webhook too large"); }
    chunks.push(value);
  }
  const body = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return body;
}
