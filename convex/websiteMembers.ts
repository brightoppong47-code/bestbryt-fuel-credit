import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { action, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { requireRiskManagerOrOwner, requireStaff, canAccessBranch, assignedBranchIds } from "./helpers";
import { adjustedBalance } from "./lib/adjustedBalance";
import { saturdayMondayPenaltyStart } from "./lib/penaltyDays";
import { readInterestRatePercent } from "./appSettings";
import { ghanaSmsPhone } from "./lib/mnotifySms";
import { submitMnotifyOtp, inspectMnotifyOtp } from "./lib/mnotifyOtp";

import { assertFuelTokenIssuer, findFuelToken, ensureRequestToken, checkTokenCustomer } from "./lib/websiteFuelTokens";

function fail(message: string): never { throw new ConvexError(message); }
function enabled() { if (process.env.WEBSITE_MEMBERS_ENABLED !== "true") fail("Online customer accounts are not available yet. Please contact our team."); }
export async function hash(value: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), n => n.toString(16).padStart(2, "0")).join("");
}
async function otpHash(salt: string, code: string) {
  const secret = process.env.WEBSITE_OTP_SECRET ?? "";
  if (secret.length < 32) fail("SMS sign-in is not configured. Please contact our team.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(salt + ":" + code))), n => n.toString(16).padStart(2, "0")).join("");
}
function randomToken() { return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join(""); }
function clean(value: string, label: string, max: number) { const s = value.trim(); if (!s || s.length > max) fail(`Enter a valid ${label}.`); return s; }
async function customer(ctx: QueryCtx | MutationCtx, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) fail("Please sign in again.");
  const digest = await hash(token);
  const session = await ctx.db.query("website_sessions").withIndex("by_token", q => q.eq("tokenHash", digest)).unique();
  if (!session || session.revoked || session.expiresAt <= Date.now()) fail("Please sign in again.");
  const member = await ctx.db.get("website_members", session.memberId);
  if (!member) fail("Please sign in again.");
  return member;
}

export const beginOtp = internalMutation({
  args: { phone: v.string(), salt: v.string(), codeHash: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const recent = await ctx.db.query("website_otp").withIndex("by_phone_time", q => q.eq("phone", args.phone).gte("createdAt", now - 3600000)).order("desc").take(5);
    if (recent.length >= 5 || (recent[0] && now - recent[0].createdAt < 60000)) fail("Please wait before requesting another SMS code.");
    if ((await ctx.db.query("website_otp").withIndex("by_time", q => q.gte("createdAt", now - 3600000)).take(100)).length >= 100) fail("SMS sign-in is busy. Please try later.");
    for (const old of recent) if (!old.consumed) await ctx.db.patch("website_otp", old._id, { consumed: true });
    return ctx.db.insert("website_otp", { ...args, createdAt: now, expiresAt: now + 300000, attempts: 0, consumed: false, delivery: "pending" });
  },
});
export const finishDelivery = internalMutation({ args: { id: v.id("website_otp"), success: v.boolean() }, handler: async (ctx, args) => {
  const row = await ctx.db.get("website_otp", args.id);
  if (row) await ctx.db.patch("website_otp", row._id, { delivery: args.success ? "submitted" : "failed", consumed: row.consumed || !args.success });
} });
export const requestCode = action({ args: { phone: v.string() }, handler: async (ctx, args): Promise<{ challengeId: Id<"website_otp">; expiresIn: number }> => {
  enabled();
  const phone = ghanaSmsPhone(args.phone), salt = randomToken();
  const random = new Uint32Array(1); do { crypto.getRandomValues(random); } while (random[0] >= 4294000000);
  const code = String(random[0] % 1000000).padStart(6, "0");
  const challengeId = await ctx.runMutation(internal.websiteMembers.beginOtp, { phone, salt, codeHash: await otpHash(salt, code) });
  const sent = await submitMnotifyOtp(phone, code);
  await ctx.runMutation(internal.websiteMembers.finishDelivery, { id: challengeId, success: sent.success });
  if (!sent.success) {
    console.warn("Website OTP provider result", { status: sent.status, diagnostic: sent.error });
    fail(sent.status === "failed" ? "SMS sign-in is temporarily unavailable. Our team needs to check the SMS provider settings." : "Your SMS code could not be confirmed. Please wait a minute before trying again or contact our team.");
  }
  return { challengeId, expiresIn: 300 };
} });
export const challenge = internalQuery({ args: { id: v.id("website_otp") }, handler: (ctx, args) => ctx.db.get("website_otp", args.id) });
export const consumeCode = internalMutation({
  args: { id: v.id("website_otp"), codeHash: v.string(), tokenHash: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const row = await ctx.db.get("website_otp", args.id);
    if (!row || row.consumed || row.delivery !== "submitted" || row.expiresAt <= Date.now() || row.attempts >= 5) return false;
    if (row.codeHash !== args.codeHash) { await ctx.db.patch("website_otp", row._id, { attempts: row.attempts + 1 }); return false; }
    await ctx.db.patch("website_otp", row._id, { consumed: true });
    const member = await ctx.db.query("website_members").withIndex("by_phone", q => q.eq("phone", row.phone)).unique();
    const memberId = member?._id ?? await ctx.db.insert("website_members", { phone: row.phone, status: "new" });
    await ctx.db.insert("website_sessions", { memberId, tokenHash: args.tokenHash, expiresAt: Date.now() + 86400000, revoked: false });
    return true;
  },
});
export const verifyCode = action({ args: { challengeId: v.id("website_otp"), code: v.string() }, handler: async (ctx, args): Promise<{ sessionToken: string }> => {
  enabled();
  if (!/^\d{6}$/.test(args.code)) fail("Enter the six-digit SMS code.");
  const row = await ctx.runQuery(internal.websiteMembers.challenge, { id: args.challengeId });
  if (!row) fail("The code is invalid or expired. Request a new code.");
  const token = randomToken();
  const success = await ctx.runMutation(internal.websiteMembers.consumeCode, { id: args.challengeId, codeHash: await otpHash(row.salt, args.code), tokenHash: await hash(token) });
  if (!success) fail("The code is invalid or expired. Request a new code.");
  return { sessionToken: token };
} });

const profileFields = { fullName: v.string(), vehicleType: v.string(), vehicleNumber: v.string(), location: v.string(), gpsAddress: v.string(), gpsLatitude: v.optional(v.number()), gpsLongitude: v.optional(v.number()), gpsAccuracy: v.optional(v.number()), branchId: v.id("branches") };
export const publicBranches = query({ args: {}, handler: async ctx => (await ctx.db.query("branches").take(200)).filter(row => row.isActive).map(row => ({ id: row._id, name: row.name })) });
export const myProfile = query({ args: { sessionToken: v.string() }, handler: async (ctx, args) => {
  const member = await customer(ctx, args.sessionToken);
  const latest = await ctx.db.query("website_fuel_requests").withIndex("by_member", q => q.eq("memberId", member._id)).order("desc").first();
  return { status: member.status, phone: member.phone, fullName: member.fullName, reviewNote: member.reviewNote, latestRequest: latest ? { reference: latest._id, status: latest.status, amountGhs: latest.amountGhs, note: latest.reviewNote, token: latest.status === "pending" ? latest.token : undefined } : null };
} });
export const logout = mutation({ args: { sessionToken: v.string() }, handler: async (ctx, args) => {
  const digest = await hash(args.sessionToken);
  const session = await ctx.db.query("website_sessions").withIndex("by_token", q => q.eq("tokenHash", digest)).unique();
  if (session) await ctx.db.patch("website_sessions", session._id, { revoked: true });
} });
async function notifyReviewers(ctx: MutationCtx, memberId: Id<"website_members">, branchId: Id<"branches">, kind: string) {
  const owners = await ctx.db.query("users").withIndex("by_role", q => q.eq("role", "owner")).take(100);
  const risks = await ctx.db.query("users").withIndex("by_role", q => q.eq("role", "risk_manager")).take(100);
  for (const user of [...owners, ...risks.filter(user => canAccessBranch(user, branchId))]) if (!user.accountDisabled) await ctx.db.insert("website_notifications", { recipientId: user._id, memberId, branchId, kind, createdAt: Date.now() });
}
export const saveProfile = internalMutation({ args: { ...profileFields, sessionToken: v.string(), selfieStorageId: v.id("_storage"), profileHash: v.string() }, handler: async (ctx, args): Promise<boolean> => {
  const member = await customer(ctx, args.sessionToken);
  if (member.profileHash === args.profileHash) return false;
  if (member.status === "pending" || member.status === "verified") fail("Your registration is already submitted. Check your account status.");
  if (!(await ctx.db.get("branches", args.branchId))?.isActive) fail("Choose an active branch.");
  const { sessionToken: _token, ...profile } = args; void _token;
  await ctx.db.patch("website_members", member._id, { ...profile, status: "pending", driverId: undefined, reviewedBy: undefined, reviewedAt: undefined, reviewNote: undefined, submittedAt: Date.now(), consentAt: Date.now() });
  await notifyReviewers(ctx, member._id, args.branchId, "registration");
  return true;
} });
export const register = action({ args: { ...profileFields, sessionToken: v.string(), selfieDataUrl: v.string(), consent: v.boolean() }, handler: async (ctx, args): Promise<{ status: string }> => {
  enabled();
  await ctx.runQuery(internal.websiteMembers.sessionCheck, { sessionToken: args.sessionToken });
  if (!args.consent) fail("Confirm your registration and verification consent.");
  const profile = {
    fullName: clean(args.fullName, "full name", 100), vehicleType: clean(args.vehicleType, "vehicle type", 50),
    vehicleNumber: clean(args.vehicleNumber, "vehicle registration", 30).toUpperCase(), location: clean(args.location, "operating area", 100),
    gpsAddress: args.gpsAddress.trim().slice(0, 120), branchId: args.branchId,
    ...(args.gpsLatitude === undefined ? {} : { gpsLatitude: args.gpsLatitude }), ...(args.gpsLongitude === undefined ? {} : { gpsLongitude: args.gpsLongitude }),
    ...(args.gpsAccuracy === undefined ? {} : { gpsAccuracy: args.gpsAccuracy }),
  };
  if ((profile.gpsLatitude === undefined) !== (profile.gpsLongitude === undefined) || (profile.gpsLatitude !== undefined && (!Number.isFinite(profile.gpsLatitude) || Math.abs(profile.gpsLatitude) > 90)) || (profile.gpsLongitude !== undefined && (!Number.isFinite(profile.gpsLongitude) || Math.abs(profile.gpsLongitude) > 180)) || (!profile.gpsAddress && profile.gpsLatitude === undefined) || (profile.gpsAccuracy !== undefined && (!Number.isFinite(profile.gpsAccuracy) || profile.gpsAccuracy < 0))) fail("Capture your current location or enter your GPS code.");
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(args.selfieDataUrl);
  if (!match || match[1].length > 266668) fail("Take a selfie smaller than 200 KB.");
  let bytes: Uint8Array; try { bytes = Uint8Array.from(atob(match[1]), c => c.charCodeAt(0)); } catch { return fail("Take a valid selfie."); }
  if (bytes.length < 16 || bytes.length > 200000 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) fail("Take a valid selfie smaller than 200 KB.");
  const profileHash = await hash(JSON.stringify({ ...profile, selfie: args.selfieDataUrl }));
  const photo = await ctx.storage.store(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
  try {
    const kept = await ctx.runMutation(internal.websiteMembers.saveProfile, { ...profile, profileHash, sessionToken: args.sessionToken, selfieStorageId: photo });
    if (!kept) await ctx.storage.delete(photo);
  } catch (error) {
    // A lost mutation response may follow a successful commit. Retain a linked
    // photo; if the confirmation query also fails, leave it for later review.
    const linked = await ctx.runQuery(internal.websiteMembers.profilePhoto, { sessionToken: args.sessionToken }).catch(() => null);
    if (linked && linked.photo !== photo) await ctx.storage.delete(photo);
    throw error;
  }
  return { status: "pending" };
} });
export const sessionCheck = internalQuery({ args: { sessionToken: v.string() }, handler: async (ctx, args) => { const member = await customer(ctx, args.sessionToken); return { id: member._id }; } });
export const profilePhoto = internalQuery({ args: { sessionToken: v.string() }, handler: async (ctx, args) => ({ photo: (await customer(ctx, args.sessionToken)).selfieStorageId ?? null }) });

export const requestFuel = mutation({ args: { sessionToken: v.string(), requestId: v.string(), amountGhs: v.number() }, handler: async (ctx, args) => {
  enabled();
  const member = await customer(ctx, args.sessionToken);
  if (member.status !== "verified" || !member.driverId || !member.branchId) fail("Your account must be verified by admin or your assigned Risk Manager before requesting fuel.");
  if (!(await ctx.db.get("branches", member.branchId))?.isActive) fail("Your branch is not accepting online fuel requests. Please contact our team.");
  const driver = await ctx.db.get("drivers", member.driverId);
  if (!driver?.isActive || driver.branchId !== member.branchId || ghanaSmsPhone(driver.phone) !== member.phone) fail("Your customer record needs review. Please contact your branch.");
  if (!/^[a-f0-9-]{36}$/i.test(args.requestId) || !Number.isFinite(args.amountGhs) || args.amountGhs <= 0 || args.amountGhs > 1000000 || Math.abs(args.amountGhs * 100 - Math.round(args.amountGhs * 100)) > 0.000001) fail("Enter a valid fuel amount.");
  const existing = await ctx.db.query("website_fuel_requests").withIndex("by_request", q => q.eq("memberId", member._id).eq("requestId", args.requestId)).unique();
  if (existing) { if (existing.amountGhs !== args.amountGhs) fail("This request changed. Start a new attempt."); return { reference: existing._id, token: await ensureRequestToken(ctx, existing), status: existing.status }; }
  if (await ctx.db.query("website_fuel_requests").withIndex("by_member", q => q.eq("memberId", member._id)).filter(q => q.eq(q.field("status"), "pending")).first()) fail("You already have a pending fuel request. Contact your branch.");
  const id = await ctx.db.insert("website_fuel_requests", { memberId: member._id, driverId: member.driverId, branchId: member.branchId, requestId: args.requestId, amountGhs: args.amountGhs, status: "pending", createdAt: Date.now() });
  await notifyReviewers(ctx, member._id, member.branchId, "fuel_request");
  const token = await ensureRequestToken(ctx, (await ctx.db.get("website_fuel_requests", id))!);
  return { reference: id, token, status: "pending" as const };
} });

// Existing pending requests acquire a token on their customer's next refresh.
export const ensureFuelToken = mutation({ args: { sessionToken: v.string() }, handler: async (ctx, args) => {
  enabled();
  const member = await customer(ctx, args.sessionToken);
  if (member.status !== "verified") fail("Your account must be verified first.");
  const request = await ctx.db.query("website_fuel_requests").withIndex("by_member", q => q.eq("memberId", member._id)).filter(q => q.eq(q.field("status"), "pending")).order("desc").first();
  if (!request) return null;
  return { reference: request._id, token: await ensureRequestToken(ctx, request) };
} });
export const lookupFuelToken = query({ args: { token: v.string() }, handler: async (ctx, args) => {
  const user = await requireStaff(ctx); assertFuelTokenIssuer(user);
  const request = await findFuelToken(ctx, args.token, user);
  if (!request) return null;
  const { member, driver, branch, eligible } = await checkTokenCustomer(ctx, request);
  if (!member || !driver || !branch || !canAccessBranch(user, driver.branchId) || !canAccessBranch(user, member.branchId)) return null;
  const reviewer = member.reviewedBy ? await ctx.db.get("users", member.reviewedBy) : null;
  return { requestId: request._id, token: request.token!, status: request.status, amountGhs: request.amountGhs, createdAt: request.createdAt, transactionId: request.transactionId, reviewNote: request.reviewNote,
    canIssue: request.status === "pending" && eligible,
    customer: { id: driver._id, fullName: driver.fullName, phone: driver.phone, accountNumber: driver.accountNumber, vehicleType: driver.vehicleType, vehiclePlate: driver.vehiclePlate, ghanaCardNumber: driver.ghanaCardNumber, address: driver.address, isActive: driver.isActive },
    branch: { id: branch._id, name: branch.name },
    registration: { fullName: member.fullName, vehicleNumber: member.vehicleNumber, location: member.location, gpsAddress: member.gpsAddress, gpsLatitude: member.gpsLatitude, gpsLongitude: member.gpsLongitude, gpsAccuracy: member.gpsAccuracy, status: member.status, reviewedAt: member.reviewedAt, reviewerName: reviewer?.name, reviewNote: member.reviewNote },
    selfieUrl: member.selfieStorageId ? await ctx.storage.getUrl(member.selfieStorageId) : null,
  };
} });

const memberStatus = v.union(v.literal("pending"), v.literal("verified"), v.literal("rejected"));
export const inbox = query({ args: { paginationOpts: paginationOptsValidator, status: memberStatus }, handler: async (ctx, args) => {
  const user = await requireRiskManagerOrOwner(ctx);
  if (user.role === "risk_manager" && !assignedBranchIds(user).length) return { page: [], isDone: true, continueCursor: "" };
  let list = ctx.db.query("website_members").withIndex("by_status", q => q.eq("status", args.status));
  if (user.role === "risk_manager") list = list.filter(q => q.or(...assignedBranchIds(user).map(id => q.eq(q.field("branchId"), id))));
  const result = await list.order("desc").paginate({ ...args.paginationOpts, numItems: Math.min(50, args.paginationOpts.numItems) });
  return { ...result, page: await Promise.all(result.page.map(async row => {
    const branch = row.branchId ? await ctx.db.get("branches", row.branchId) : null;
    const driver = row.driverId ? await ctx.db.get("drivers", row.driverId) : null;
    let linked = false;
    try { linked = !!driver && driver.branchId === row.branchId && canAccessBranch(user, driver.branchId) && ghanaSmsPhone(driver.phone) === row.phone; } catch { /* legacy link requires review */ }
    return { _id: row._id, fullName: row.fullName, phone: row.phone, status: row.status, branchId: row.branchId, vehicleNumber: row.vehicleNumber,
      branchName: branch?.name, reviewedAt: row.reviewedAt,
      driverId: linked ? driver!._id : undefined, accountNumber: linked ? driver!.accountNumber : undefined, customerActive: linked ? driver!.isActive : undefined };
  })) };
} });
export const details = query({ args: { memberId: v.id("website_members") }, handler: async (ctx, args) => {
  const user = await requireRiskManagerOrOwner(ctx), member = await ctx.db.get("website_members", args.memberId);
  if (!member || !canAccessBranch(user, member.branchId)) fail("Customer unavailable in your assigned branch.");
  const { profileHash: _hash, selfieStorageId, ...profile } = member; void _hash;
  const reviews = await ctx.db.query("website_member_reviews").withIndex("by_member", q => q.eq("memberId", member._id)).order("desc").take(50);
  const requests = await ctx.db.query("website_fuel_requests").withIndex("by_member", q => q.eq("memberId", member._id)).order("desc").take(20);
  const branch = member.branchId ? await ctx.db.get("branches", member.branchId) : null;
  const driver = member.driverId ? await ctx.db.get("drivers", member.driverId) : null;
  let linked = false;
  try { linked = !!driver && driver.branchId === member.branchId && canAccessBranch(user, driver.branchId) && ghanaSmsPhone(driver.phone) === member.phone; } catch { /* fail closed for a changed or invalid link */ }
  const credits = linked ? await ctx.db.query("transactions").withIndex("by_driver", q => q.eq("driverId", driver!._id)).order("desc").take(50) : [];
  return { ...profile, branchName: branch?.name, linkedCustomer: linked ? { id: driver!._id, fullName: driver!.fullName, accountNumber: driver!.accountNumber, active: driver!.isActive } : null, selfieUrl: selfieStorageId ? await ctx.storage.getUrl(selfieStorageId) : null, reviews, requests, credits: credits.map(tx => ({ id: tx._id, amount: tx.fuelAmountGhs, issuedAt: tx.issuedAt })) };
} });
export const review = mutation({ args: { memberId: v.id("website_members"), status: v.union(v.literal("verified"), v.literal("rejected")), driverId: v.optional(v.id("drivers")), note: v.string() }, handler: async (ctx, args) => {
  const user = await requireRiskManagerOrOwner(ctx), member = await ctx.db.get("website_members", args.memberId);
  if (!member || !canAccessBranch(user, member.branchId)) fail("Customer unavailable in your assigned branch.");
  if (member.status !== "pending") fail("This registration has already been reviewed. Refresh the page.");
  const note = clean(args.note, "review note", 500);
  if (args.status === "verified") {
    const driver = args.driverId ? await ctx.db.get("drivers", args.driverId) : null;
    if (!driver?.isActive || driver.branchId !== member.branchId || ghanaSmsPhone(driver.phone) !== member.phone) fail("Link the matching active customer in this branch. Complete customer registration first if needed.");
  }
  await ctx.db.patch("website_members", member._id, { status: args.status, driverId: args.status === "verified" ? args.driverId : undefined, reviewedBy: user._id, reviewedAt: Date.now(), reviewNote: note });
  await ctx.db.insert("website_member_reviews", { memberId: member._id, actorId: user._id, status: args.status, note, occurredAt: Date.now(), ...(args.status === "verified" ? { driverId: args.driverId } : {}) });
} });
export const notifications = query({ args: {}, handler: async ctx => {
  const user = await requireRiskManagerOrOwner(ctx);
  const rows = await ctx.db.query("website_notifications").withIndex("by_recipient", q => q.eq("recipientId", user._id)).order("desc").take(100);
  return rows.filter(row => canAccessBranch(user, row.branchId)).map(row => ({ _id: row._id, memberId: row.memberId, kind: row.kind, createdAt: row.createdAt, readAt: row.readAt }));
} });
export const readNotification = mutation({ args: { notificationId: v.id("website_notifications") }, handler: async (ctx, args) => {
  const user = await requireRiskManagerOrOwner(ctx), row = await ctx.db.get("website_notifications", args.notificationId);
  if (!row || row.recipientId !== user._id || !canAccessBranch(user, row.branchId)) fail("Notification unavailable.");
  await ctx.db.patch("website_notifications", row._id, { readAt: Date.now() });
} });

export const completeFuelRequest = mutation({ args: { requestId: v.id("website_fuel_requests"), status: v.union(v.literal("fulfilled"), v.literal("rejected")), transactionId: v.optional(v.id("transactions")), note: v.string() }, handler: async (ctx, args) => {
  const user = await requireRiskManagerOrOwner(ctx), request = await ctx.db.get("website_fuel_requests", args.requestId);
  if (!request || !canAccessBranch(user, request.branchId)) fail("Request unavailable in your branch.");
  if (request.status !== "pending") fail("This request was already processed.");
  const note = clean(args.note, "processing note", 500);
  if (args.status === "fulfilled") fail("Use the customer's fuel request token on the Fuel Request Tokens page to issue fuel. Fulfilment is recorded automatically.");
  await ctx.db.patch("website_fuel_requests", request._id, { status: args.status, transactionId: undefined, reviewedBy: user._id, reviewNote: note, reviewedAt: Date.now() });
} });

// Bounded hourly cleanup retains rate-limit history for a full day.
export const cleanupCredentials = internalMutation({ args: {}, handler: async ctx => {
  const codes = await ctx.db.query("website_otp").withIndex("by_time", q => q.lt("createdAt", Date.now() - 86400000)).take(200);
  const sessions = await ctx.db.query("website_sessions").withIndex("by_expiry", q => q.lt("expiresAt", Date.now())).take(200);
  for (const row of codes) await ctx.db.delete("website_otp", row._id);
  for (const row of sessions) await ctx.db.delete("website_sessions", row._id);
} });

export const providerReadiness = internalAction({ args: {}, handler: async () => ({ ...await inspectMnotifyOtp(), otpSecretValid: (process.env.WEBSITE_OTP_SECRET ?? "").length >= 32, membersEnabled: process.env.WEBSITE_MEMBERS_ENABLED === "true" }) });


// Customer history never accepts a driver ID from a browser.
async function historyCustomer(ctx: QueryCtx, sessionToken: string) {
  enabled();
  const member = await customer(ctx, sessionToken);
  if (member.status !== "verified" || !member.driverId || !member.branchId) return { member, driver: null };
  const driver = await ctx.db.get("drivers", member.driverId);
  let matches = false;
  try { matches = !!driver && driver.branchId === member.branchId && ghanaSmsPhone(driver.phone) === member.phone; } catch { /* fail closed for legacy invalid phone */ }
  if (!matches || !driver) fail("Your customer account needs review. Please contact your branch.");
  return { member, driver };
}
const historyMoney = (n: number) => Math.round(n * 100) / 100;
export const accountOverview = query({ args: { sessionToken: v.string() }, handler: async (ctx, args) => {
  const { member, driver } = await historyCustomer(ctx, args.sessionToken);
  if (!driver) return { ready: false as const, status: member.status };
  const now = new Date(), rate = (await readInterestRatePercent(ctx)) / 100;
  const [credits, payments, branch] = await Promise.all([
    ctx.db.query("transactions").withIndex("by_driver", q => q.eq("driverId", driver._id)).collect(),
    ctx.db.query("payments").withIndex("by_driver", q => q.eq("driverId", driver._id)).collect(),
    ctx.db.get("branches", driver.branchId),
  ]);
  let outstandingGhs = 0, overdueGhs = 0, overdueCount = 0, openCount = 0;
  let nextDueAt: string | null = null;
  for (const tx of credits) {
    if (tx.status === "paid") continue;
    const amount = adjustedBalance(tx, now, rate).remaining;
    if (amount <= 0) continue;
    outstandingGhs += amount; openCount++;
    if (!nextDueAt || tx.dueAt < nextDueAt) nextDueAt = tx.dueAt;
    if (Date.parse(tx.dueAt) < now.getTime()) { overdueGhs += amount; overdueCount++; }
  }
  return { ready: true as const, status: member.status, generatedAt: now.toISOString(),
    customer: { name: driver.fullName, accountNumber: driver.accountNumber, vehiclePlate: driver.vehiclePlate, branch: branch?.name ?? "Your branch", active: driver.isActive },
    outstandingGhs: historyMoney(outstandingGhs), overdueGhs: historyMoney(overdueGhs), overdueCount, openCount, nextDueAt,
    creditCount: credits.length, paidCount: credits.filter(t => t.status === "paid").length,
    repaymentsGhs: historyMoney(payments.reduce((sum, payment) => sum + payment.amountGhs, 0)),
  };
} });
export const accountHistory = query({ args: { sessionToken: v.string(), section: v.union(v.literal("credits"), v.literal("payments"), v.literal("requests")), paginationOpts: paginationOptsValidator }, handler: async (ctx, args) => {
  const { member, driver } = await historyCustomer(ctx, args.sessionToken);
  if (!driver) fail("Your account must be verified before viewing financial history.");
  if (args.paginationOpts.numItems < 1 || args.paginationOpts.numItems > 50) fail("Choose up to 50 history entries at a time.");
  const now = new Date(), rate = (await readInterestRatePercent(ctx)) / 100;
  if (args.section === "credits") {
    const result = await ctx.db.query("transactions").withIndex("by_driver", q => q.eq("driverId", driver._id)).order("desc").paginate(args.paginationOpts);
    return { ...result, page: result.page.map(tx => {
      const b = adjustedBalance(tx, now, rate), remainingGhs = tx.status === "paid" ? 0 : b.remaining;
      return { kind: "credit" as const, reference: tx._id, issuedAt: tx.issuedAt, dueAt: tx.dueAt, paidAt: tx.paidAt,
        principalGhs: b.principal, interestGhs: b.interest, interestCollectedUpfront: tx.interestCollectedUpfront ?? false,
        penaltyGhs: b.penalty, paidGhs: b.paid, remainingGhs,
        status: tx.status === "paid" || remainingGhs === 0 ? "paid" : Date.parse(tx.dueAt) < now.getTime() ? "overdue" : "pending",
        penaltyPausedUntil: tx.penaltyPausedUntil, mondayGraceUntil: saturdayMondayPenaltyStart(tx.dueAt, tx.issuedAt) };
    }) };
  }
  if (args.section === "payments") {
    const result = await ctx.db.query("payments").withIndex("by_driver", q => q.eq("driverId", driver._id)).order("desc").paginate(args.paginationOpts);
    return { ...result, page: result.page.map(p => ({ kind: "payment" as const, reference: p.receiptNumber ?? p._id, creditReference: p.transactionId, amountGhs: p.amountGhs, recordedAt: p.recordedAt, method: p.paymentMethod ?? "recorded", reconciliationStatus: p.reconciliationStatus })) };
  }
  const result = await ctx.db.query("website_fuel_requests").withIndex("by_member", q => q.eq("memberId", member._id)).order("desc").paginate(args.paginationOpts);
  return { ...result, page: result.page.map(r => ({ kind: "request" as const, reference: r._id, amountGhs: r.amountGhs, status: r.status, createdAt: r.createdAt, token: r.status === "pending" ? r.token : undefined, creditReference: r.transactionId, note: r.reviewNote })) };
} });
