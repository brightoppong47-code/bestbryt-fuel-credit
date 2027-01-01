import { ConvexError, v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireOwner } from "./helpers";
import { TEST_CALLBACK, TEST_REFERENCE, checkoutUrl, paystackRequest, requireTestKey, testAmount, testConfiguration } from "./lib/paystackTest";

// Deliberately separate from payments, customer debts, receipts and trading.
// A test success is evidence about checkout only; it is never a repayment.
export const readiness = query({ args: {}, handler: async ctx => {
  await requireOwner(ctx); const config = testConfiguration();
  return { enabled: config.enabled, configured: config.validKey, mode: "test" as const };
} });
export const recent = query({ args: {}, handler: async ctx => {
  const owner = await requireOwner(ctx);
  return (await ctx.db.query("paystack_tests").withIndex("by_owner_time", q => q.eq("ownerId", owner._id)).order("desc").take(20))
    .map(row => ({ reference: row.reference, amountGhs: row.amountPesewas / 100, status: row.status, createdAt: row.createdAt, verifiedAt: row.verifiedAt }));
} });
export const begin = internalMutation({ args: { requestId: v.string(), reference: v.string(), amountGhs: v.number(), email: v.string() }, handler: async (ctx, args) => {
  requireTestKey(); const owner = await requireOwner(ctx), amountPesewas = testAmount(args.amountGhs), email = args.email.trim().toLowerCase();
  if (!/^[A-Za-z0-9-]{16,80}$/.test(args.requestId) || !TEST_REFERENCE.test(args.reference)) throw new ConvexError("Invalid test request.");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConvexError("Enter your email for this test checkout.");
  const previous = await ctx.db.query("paystack_tests").withIndex("by_owner_request", q => q.eq("ownerId", owner._id).eq("requestId", args.requestId)).unique();
  if (previous) {
    if (previous.amountPesewas !== amountPesewas || previous.email !== email) throw new ConvexError("This test reference belongs to another amount or email. Start a new test.");
    return { reference: previous.reference, checkoutUrl: previous.checkoutUrl, start: false };
  }
  const now = Date.now();
  if ((await ctx.db.query("paystack_tests").withIndex("by_owner_time", q => q.eq("ownerId", owner._id).gte("createdAt", now - 3600000)).take(20)).length >= 20) throw new ConvexError("Test checkout limit reached. Try again in an hour.");
  if (await ctx.db.query("paystack_tests").withIndex("by_reference", q => q.eq("reference", args.reference)).unique()) throw new ConvexError("Test reference conflict. Start a new test.");
  await ctx.db.insert("paystack_tests", { ownerId: owner._id, requestId: args.requestId, reference: args.reference, email, amountPesewas, status: "pending", createdAt: now, verifyAttempts: 0 });
  return { reference: args.reference, checkoutUrl: undefined, start: true };
} });
export const saveCheckout = internalMutation({ args: { reference: v.string(), url: v.string() }, handler: async (ctx, args) => {
  const row = await ctx.db.query("paystack_tests").withIndex("by_reference", q => q.eq("reference", args.reference)).unique();
  if (!row) throw new ConvexError("Test not found.");
  await ctx.db.patch(row._id, { checkoutUrl: checkoutUrl(args.url) });
} });
export const start = action({ args: { requestId: v.string(), amountGhs: v.number(), email: v.string() }, handler: async (ctx, args): Promise<{ reference: string; checkoutUrl?: string }> => {
  const key = requireTestKey();
  const reference = "BBV-TEST-" + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
  const request = await ctx.runMutation(internal.paystackTests.begin, { ...args, reference });
  if (!request.start) return { reference: request.reference, checkoutUrl: request.checkoutUrl };
  const data = await paystackRequest(key, "/transaction/initialize", { reference, email: args.email.trim().toLowerCase(), amount: testAmount(args.amountGhs), currency: "GHS", channels: ["mobile_money", "card"], callback_url: TEST_CALLBACK, metadata: { purpose: "bestbryt-sandbox-only" } });
  let url: string;
  try { if (data.reference !== reference) throw new Error(); url = checkoutUrl(data.authorization_url); }
  catch { throw new ConvexError("Paystack returned an unexpected test checkout. Check this test's status before retrying."); }
  await ctx.runMutation(internal.paystackTests.saveCheckout, { reference, url });
  return { reference, checkoutUrl: url };
} });

export const authorize = internalQuery({ args: { reference: v.string() }, handler: async (ctx, args) => {
  const owner = await requireOwner(ctx);
  const row = await ctx.db.query("paystack_tests").withIndex("by_reference", q => q.eq("reference", args.reference)).unique();
  if (!row || row.ownerId !== owner._id) throw new ConvexError("Test not found.");
  return row.reference;
} });
export const claimVerification = internalMutation({ args: { reference: v.string() }, handler: async (ctx, args) => {
  const row = await ctx.db.query("paystack_tests").withIndex("by_reference", q => q.eq("reference", args.reference)).unique();
  if (!row) return null;
  if (row.status === "success" || (row.nextVerifyAt ?? 0) > Date.now() || row.verifyAttempts >= 100) return { row, claimed: false };
  await ctx.db.patch(row._id, { nextVerifyAt: Date.now() + 10000, verifyAttempts: row.verifyAttempts + 1 });
  return { row, claimed: true };
} });
export const complete = internalMutation({ args: { reference: v.string(), providerId: v.string(), amountPesewas: v.number(), currency: v.string(), domain: v.string(), status: v.string() }, handler: async (ctx, args) => {
  const row = await ctx.db.query("paystack_tests").withIndex("by_reference", q => q.eq("reference", args.reference)).unique();
  if (!row) throw new ConvexError("Test not found.");
  if (args.domain !== "test" || args.currency !== "GHS" || args.amountPesewas !== row.amountPesewas || !/^\d{1,30}$/.test(args.providerId)) throw new ConvexError("Test details do not match. No customer balance has been changed.");
  if (row.status === "success") {
    if (row.providerId !== args.providerId) throw new ConvexError("Test transaction conflict.");
    return row.status;
  }
  const duplicate = await ctx.db.query("paystack_tests").withIndex("by_provider_id", q => q.eq("providerId", args.providerId)).unique();
  if (duplicate && duplicate._id !== row._id) throw new ConvexError("Test transaction was already confirmed under another reference.");
  const status = args.status === "success" ? "success" as const : ["failed", "abandoned", "reversed"].includes(args.status) ? "failed" as const : "pending" as const;
  await ctx.db.patch(row._id, { status, providerId: args.providerId, verifiedAt: Date.now() });
  return status;
} });
export const verifyReference = internalAction({ args: { reference: v.string() }, handler: async (ctx, args): Promise<string> => {
  const key = requireTestKey();
  if (!TEST_REFERENCE.test(args.reference)) throw new ConvexError("Invalid test reference.");
  const claim = await ctx.runMutation(internal.paystackTests.claimVerification, args);
  if (!claim) return "unknown";
  if (!claim.claimed) return claim.row.status;
  const data = await paystackRequest(key, "/transaction/verify/" + encodeURIComponent(args.reference));
  if (data.reference !== args.reference || (typeof data.id !== "string" && !(typeof data.id === "number" && Number.isSafeInteger(data.id))) || typeof data.amount !== "number" || typeof data.currency !== "string" || typeof data.domain !== "string" || typeof data.status !== "string") throw new ConvexError("Paystack returned unexpected test details. No customer balance has been changed.");
  return await ctx.runMutation(internal.paystackTests.complete, { reference: args.reference, providerId: String(data.id), amountPesewas: data.amount, currency: data.currency, domain: data.domain, status: data.status });
} });
export const check = action({ args: { reference: v.string() }, handler: async (ctx, args): Promise<{ status: string; mode: "test" }> => {
  await ctx.runQuery(internal.paystackTests.authorize, args);
  return { status: await ctx.runAction(internal.paystackTests.verifyReference, args), mode: "test" };
} });

// Coalesce webhook retries and retain work across transient provider failures.
export const enqueueVerification = internalMutation({ args: { reference: v.string() }, handler: async (ctx, args) => {
  const row = await ctx.db.query("paystack_tests").withIndex("by_reference", q => q.eq("reference", args.reference)).unique();
  if (!row || row.status === "success" || row.verificationQueued || row.verifyAttempts >= 100) return;
  await ctx.db.patch(row._id, { verificationQueued: true });
  await ctx.scheduler.runAfter(Math.max(0, (row.nextVerifyAt ?? 0) - Date.now()), internal.paystackTests.deliverVerification, args);
} });
export const finishVerification = internalMutation({ args: { reference: v.string(), retry: v.boolean() }, handler: async (ctx, args) => {
  const row = await ctx.db.query("paystack_tests").withIndex("by_reference", q => q.eq("reference", args.reference)).unique();
  if (!row) return;
  const config = testConfiguration();
  if (config.enabled && config.validKey && row.status !== "success" && (args.retry || row.status === "pending") && row.verifyAttempts < 10) {
    await ctx.scheduler.runAfter(30000, internal.paystackTests.deliverVerification, { reference: row.reference });
  } else await ctx.db.patch(row._id, { verificationQueued: false });
} });
export const deliverVerification = internalAction({ args: { reference: v.string() }, handler: async (ctx, args) => {
  let retry = false;
  try { await ctx.runAction(internal.paystackTests.verifyReference, args); } catch { retry = true; }
  await ctx.runMutation(internal.paystackTests.finishVerification, { reference: args.reference, retry });
} });
