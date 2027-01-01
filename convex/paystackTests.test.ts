import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api, internal } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";
import { checkoutUrl, requireTestKey, testAmount, validTestWebhook } from "./lib/paystackTest";

const ref = "BBV-TEST-" + "a".repeat(32), ref2 = "BBV-TEST-" + "b".repeat(32);
const args = { requestId: "sandbox-request-0001", amountGhs: 100, email: "admin@example.com" };
beforeEach(() => { vi.stubEnv("PAYSTACK_TEST_SECRET_KEY", "sk_test_unitfixture"); vi.stubEnv("PAYSTACK_TEST_ENABLED", "true"); vi.stubEnv("PAYSTACK_TEST_WEBHOOK_SECRET", ""); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", { tokenIdentifier: "test-owner", role: "owner" });
    const secondOwner = await ctx.db.insert("users", { tokenIdentifier: "second-owner", role: "owner" });
    const branch = await ctx.db.insert("branches", { name: "Sandbox branch", code: "SB", isActive: true, nextSequence: 2, createdBy: owner });
    const driver = await ctx.db.insert("drivers", { fullName: "Unchanged customer", phone: "0541111111", address: "Town", vehicleType: "Taxi", vehiclePlate: "GW001", gpsLatitude: 0, gpsLongitude: 0, branchId: branch, accountNumber: "SB-001", sequenceNumber: 1, isActive: true, registeredBy: owner });
    const credit = await ctx.db.insert("transactions", { driverId: driver, fuelAmountGhs: 100, interestGhs: 10, penaltyGhs: 0, totalOwedGhs: 110, issuedAt: "2026-12-31T12:00:00Z", dueAt: "2027-01-01T12:00:00Z", status: "pending", issuedBy: owner });
    return { owner, secondOwner, credit };
  });
  return { t, ids, owner: await asPasswordUser(t, "test-owner"), secondOwner: await asPasswordUser(t, "second-owner") };
}
const response = (data: Record<string, unknown>) => new Response(JSON.stringify({ status: true, data }), { headers: { "Content-Type": "application/json" } });
async function signature(body: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))), n => n.toString(16).padStart(2, "0")).join("");
}
async function ledger(t: Awaited<ReturnType<typeof fixture>>["t"]) {
  return t.run(async ctx => JSON.stringify([await ctx.db.query("transactions").collect(), await ctx.db.query("payments").collect(), await ctx.db.query("smart_trading_requests").collect(), await ctx.db.query("team_activity").collect()]));
}

it("rejects live keys and disabled testing before contacting Paystack", async () => {
  const f = await fixture(), network = vi.fn(); vi.stubGlobal("fetch", network);
  vi.stubEnv("PAYSTACK_TEST_SECRET_KEY", "sk_live_neveraccepted");
  expect(await f.owner.query(api.paystackTests.readiness, {})).toMatchObject({ configured: false });
  await expect(f.owner.action(api.paystackTests.start, args)).rejects.toThrow("Live keys");
  vi.stubEnv("PAYSTACK_TEST_SECRET_KEY", "sk_test_fixture"); vi.stubEnv("PAYSTACK_TEST_ENABLED", "false");
  expect(() => requireTestKey()).toThrow(); expect(network).not.toHaveBeenCalled();
});
it("requires a valid active owner session for public operations", async () => {
  const f = await fixture(), network = vi.fn(); vi.stubGlobal("fetch", network);
  await expect(f.t.query(api.paystackTests.recent, {})).rejects.toThrow();
  for (const role of ["staff", "branch_secretary", "risk_manager", "financial_officer"] as const) {
    await f.t.run(ctx => ctx.db.insert("users", { tokenIdentifier: role, role }));
    const staff = await asPasswordUser(f.t, role);
    await expect(staff.query(api.paystackTests.readiness, {})).rejects.toThrow("owners");
    await expect(staff.action(api.paystackTests.start, args)).rejects.toThrow("owners");
  }
  await f.t.run(ctx => ctx.db.patch(f.ids.owner, { accountDisabled: true }));
  await expect(f.owner.query(api.paystackTests.recent, {})).rejects.toThrow();
  expect(network).not.toHaveBeenCalled();
});
it("creates one server reference for concurrent retries and redirects only to Paystack", async () => {
  const f = await fixture();
  const network = vi.fn(async (_url, init) => { const body = JSON.parse(init.body); return response({ reference: body.reference, authorization_url: "https://checkout.paystack.com/sandboxfixture" }); });
  vi.stubGlobal("fetch", network);
  const results = await Promise.all([f.owner.action(api.paystackTests.start, args), f.owner.action(api.paystackTests.start, args)]);
  expect(results[0].reference).toBe(results[1].reference); expect(network).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(network.mock.calls[0][1].body);
  expect(payload).toMatchObject({ amount: 10000, currency: "GHS", channels: ["mobile_money", "card"], callback_url: "https://fuel.bestbrytventures.com/settings?tab=payments" });
  expect(payload.reference).toMatch(/^BBV-TEST-[a-f0-9]{32}$/);
  await expect(f.owner.action(api.paystackTests.start, { ...args, amountGhs: 200 })).rejects.toThrow("another amount");
  expect(await f.t.run(ctx => ctx.db.query("paystack_tests").collect())).toHaveLength(1);
  const recent = JSON.stringify(await f.owner.query(api.paystackTests.recent, {}));
  expect(recent).not.toContain(args.email); expect(recent).not.toContain("sk_test");
});
it("retains an uncertain initialization reference and does not send a second request", async () => {
  const f = await fixture(), network = vi.fn().mockRejectedValue(new Error("private provider diagnostics")); vi.stubGlobal("fetch", network);
  await expect(f.owner.action(api.paystackTests.start, args)).rejects.toThrow("Check its status");
  const retry = await f.owner.action(api.paystackTests.start, args);
  expect(retry.reference).toMatch(/^BBV-TEST-/); expect(retry.checkoutUrl).toBeUndefined(); expect(network).toHaveBeenCalledTimes(1);
});
it("bounds amounts and rejects checkout redirects to other sites", () => {
  for (const amount of [0, -1, NaN, Infinity, 1000.01, 1.001]) expect(() => testAmount(amount)).toThrow();
  expect(testAmount(1.01)).toBe(101);
  for (const url of ["https://checkout.paystack.com.attacker.com/test", "http://checkout.paystack.com/test", "https://checkout.paystack.com@attacker.com/test", "https://checkout.paystack.com/test?next=evil", "javascript:alert(1)"]) expect(() => checkoutUrl(url)).toThrow();
});
it("confirms tests once without changing any financial record, including concurrent checks", async () => {
  const f = await fixture(); await f.owner.mutation(internal.paystackTests.begin, { ...args, reference: ref });
  const before = await ledger(f.t);
  const network = vi.fn(async () => response({ reference: ref, id: 123456, domain: "test", currency: "GHS", amount: 10000, status: "success" })); vi.stubGlobal("fetch", network);
  await Promise.all([f.owner.action(api.paystackTests.check, { reference: ref }), f.owner.action(api.paystackTests.check, { reference: ref })]);
  expect(await f.owner.action(api.paystackTests.check, { reference: ref })).toEqual({ status: "success", mode: "test" });
  expect(network).toHaveBeenCalledTimes(1); expect(await ledger(f.t)).toBe(before);
  expect(await f.owner.query(api.paystackTests.recent, {})).toMatchObject([{ reference: ref, status: "success", amountGhs: 100 }]);
  await expect(f.secondOwner.action(api.paystackTests.check, { reference: ref })).rejects.toThrow("Test not found");
  expect(await f.secondOwner.query(api.paystackTests.recent, {})).toEqual([]);
});
it.each([
  { domain: "live" }, { amount: 9999 }, { currency: "NGN" }, { reference: ref2 }, { id: 1.5 },
])("rejects mismatched provider verification %j", async change => {
  const f = await fixture(); await f.owner.mutation(internal.paystackTests.begin, { ...args, reference: ref });
  const before = await ledger(f.t);
  vi.stubGlobal("fetch", vi.fn(async () => response({ reference: ref, id: 123, domain: "test", currency: "GHS", amount: 10000, status: "success", ...change })));
  await expect(f.owner.action(api.paystackTests.check, { reference: ref })).rejects.toThrow();
  expect(await ledger(f.t)).toBe(before);
  expect((await f.owner.query(api.paystackTests.recent, {}))[0].status).toBe("pending");
});
it("does not reuse another provider transaction ID or downgrade a confirmed test", async () => {
  const f = await fixture();
  await f.owner.mutation(internal.paystackTests.begin, { ...args, reference: ref });
  await f.owner.mutation(internal.paystackTests.begin, { ...args, requestId: "sandbox-request-0002", reference: ref2 });
  const verified = { reference: ref, providerId: "10001", amountPesewas: 10000, currency: "GHS", domain: "test", status: "success" };
  await f.t.mutation(internal.paystackTests.complete, verified);
  await expect(f.t.mutation(internal.paystackTests.complete, { ...verified, reference: ref2 })).rejects.toThrow("already confirmed");
  expect(await f.t.mutation(internal.paystackTests.complete, { ...verified, status: "failed" })).toBe("success");
});
it("stores failed and pending checks as sandbox evidence only", async () => {
  const f = await fixture(); const before = await ledger(f.t);
  await f.owner.mutation(internal.paystackTests.begin, { ...args, reference: ref });
  await f.t.mutation(internal.paystackTests.complete, { reference: ref, providerId: "10001", amountPesewas: 10000, currency: "GHS", domain: "test", status: "pending" });
  expect((await f.owner.query(api.paystackTests.recent, {}))[0].status).toBe("pending");
  await f.t.mutation(internal.paystackTests.complete, { reference: ref, providerId: "10001", amountPesewas: 10000, currency: "GHS", domain: "test", status: "failed" });
  expect((await f.owner.query(api.paystackTests.recent, {}))[0].status).toBe("failed"); expect(await ledger(f.t)).toBe(before);
});
it("checks signatures on exact raw bytes and rejects unsigned, changed and stale events", async () => {
  const body = JSON.stringify({ event: "charge.success", data: { domain: "test", reference: ref } }), bytes = new TextEncoder().encode(body);
  const legacy = await signature(body, "sk_test_unitfixture");
  expect(await validTestWebhook(bytes, new Headers({ "x-paystack-signature": legacy }))).toBe(true);
  expect(await validTestWebhook(new TextEncoder().encode(body + " "), new Headers({ "x-paystack-signature": legacy }))).toBe(false);
  expect(await validTestWebhook(bytes, new Headers())).toBe(false);
  vi.stubEnv("PAYSTACK_TEST_WEBHOOK_SECRET", "whsec_testfixture"); const now = Date.now(), timestamp = String(Math.floor(now / 1000));
  const sig = await signature(timestamp + "." + body, "whsec_testfixture");
  const headers = new Headers({ "paystack-signature": `t=${timestamp},v1=whk_old:${"0".repeat(128)},v1=whk_current:${sig}` });
  expect(await validTestWebhook(bytes, headers, now)).toBe(true);
  expect(await validTestWebhook(bytes, headers, now + 301000)).toBe(false);
  expect(await validTestWebhook(bytes, new Headers({ "x-paystack-signature": legacy }))).toBe(false);
  expect(await validTestWebhook(bytes, new Headers({ "paystack-signature": `t=${timestamp},t=${timestamp},v1=whk_current:${sig}` }))).toBe(false);
});
it("webhook rejects invalid signatures, malformed JSON and oversized requests", async () => {
  const f = await fixture(), body = "{}";
  expect((await f.t.fetch("/paystack/test-webhook", { method: "POST", body })).status).toBe(401);
  const broken = "{";
  expect((await f.t.fetch("/paystack/test-webhook", { method: "POST", body: broken, headers: { "x-paystack-signature": await signature(broken, "sk_test_unitfixture") } })).status).toBe(400);
  expect((await f.t.fetch("/paystack/test-webhook", { method: "POST", body: "x".repeat(65537) })).status).toBe(413);
  vi.stubEnv("PAYSTACK_TEST_ENABLED", "false");
  expect((await f.t.fetch("/paystack/test-webhook", { method: "POST", body })).status).toBe(503);
});
it("ignores live and unrelated signed events without scheduling or financial changes", async () => {
  const f = await fixture(), before = await ledger(f.t), network = vi.fn(); vi.stubGlobal("fetch", network);
  for (const event of [{ event: "charge.success", data: { domain: "live", reference: ref } }, { event: "charge.success", data: { domain: "test", reference: "not-our-reference" } }, { event: "transfer.success", data: { domain: "test", reference: ref } }]) {
    const body = JSON.stringify(event);
    expect((await f.t.fetch("/paystack/test-webhook", { method: "POST", body, headers: { "x-paystack-signature": await signature(body, "sk_test_unitfixture") } })).status).toBe(200);
  }
  expect(network).not.toHaveBeenCalled(); expect(await ledger(f.t)).toBe(before);
});
it("durably coalesces signed webhook retries and verifies through the provider API", async () => {
  vi.useFakeTimers(); const f = await fixture();
  await f.owner.mutation(internal.paystackTests.begin, { ...args, reference: ref }); const before = await ledger(f.t);
  const network = vi.fn(async (_url: string) => response({ reference: ref, id: 123, amount: 10000, currency: "GHS", domain: "test", status: "success" })); vi.stubGlobal("fetch", network);
  const body = JSON.stringify({ event: "charge.success", data: { domain: "test", reference: ref } });
  const headers = { "x-paystack-signature": await signature(body, "sk_test_unitfixture") };
  await f.t.fetch("/paystack/test-webhook", { method: "POST", body, headers });
  await f.t.fetch("/paystack/test-webhook", { method: "POST", body, headers });
  await f.t.finishAllScheduledFunctions(() => vi.runAllTimers());
  expect(network).toHaveBeenCalledTimes(1);
  expect(network.mock.calls[0][0]).toBe("https://api.paystack.co/transaction/verify/" + ref);
  expect((await f.owner.query(api.paystackTests.recent, {}))[0].status).toBe("success"); expect(await ledger(f.t)).toBe(before);
});
it("retries provider outages from the durable webhook queue without crediting debts", async () => {
  vi.useFakeTimers(); const f = await fixture();
  await f.owner.mutation(internal.paystackTests.begin, { ...args, reference: ref }); const before = await ledger(f.t);
  const network = vi.fn().mockRejectedValueOnce(new Error("provider temporarily unreachable")).mockResolvedValue(response({ reference: ref, id: 123, amount: 10000, currency: "GHS", domain: "test", status: "success" })); vi.stubGlobal("fetch", network);
  await f.t.mutation(internal.paystackTests.enqueueVerification, { reference: ref });
  await f.t.finishAllScheduledFunctions(() => vi.runAllTimers());
  expect(network).toHaveBeenCalledTimes(2); expect((await f.owner.query(api.paystackTests.recent, {}))[0].status).toBe("success"); expect(await ledger(f.t)).toBe(before);
});
it("stops queued retries when the test connection is disabled", async () => {
  vi.useFakeTimers(); const f = await fixture();
  await f.owner.mutation(internal.paystackTests.begin, { ...args, reference: ref });
  await f.t.mutation(internal.paystackTests.enqueueVerification, { reference: ref });
  vi.stubEnv("PAYSTACK_TEST_ENABLED", "false"); const network = vi.fn(); vi.stubGlobal("fetch", network);
  await f.t.finishAllScheduledFunctions(() => vi.runAllTimers());
  expect(network).not.toHaveBeenCalled();
  expect((await f.t.run(ctx => ctx.db.query("paystack_tests").unique()))?.verificationQueued).toBe(false);
});
