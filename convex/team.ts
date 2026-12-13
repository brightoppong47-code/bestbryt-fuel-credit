import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCurrentUser, requireOwner } from "./helpers";
import { recordTeamActivity } from "./lib/teamActivity";

const MAX_REPORT_RECORDS = 2000;

// The browser calls this only while visible. A server-side throttle limits writes.
export const heartbeat = mutation({
  args: {},
  handler: async ctx => {
    const user = await getCurrentUser(ctx);
    const now = Date.now();
    if (!user.lastObservedAt || now - user.lastObservedAt >= 120_000) {
      await ctx.db.patch(user._id, { lastObservedAt: now });
    }
  },
});

export const logout = mutation({
  args: {},
  handler: async ctx => {
    const user = await getCurrentUser(ctx);
    await recordTeamActivity(ctx, { actorId: user._id, kind: "logout", description: "Explicit sign-out requested" });
    // Do not mark the user offline: another session may still be active.
  },
});

export const listUsers = query({
  args: {},
  handler: async ctx => {
    await requireOwner(ctx);
    const users = await ctx.db.query("users").take(1001);
    if (users.length > 1000) throw new ConvexError("User list exceeds the supported size; pagination is required.");
    return users.map(u => ({
      _id: u._id, _creationTime: u._creationTime, name: u.name, image: u.image,
      email: u.email, phone: u.phone, role: u.role, branchId: u.branchId,
      branchIds: u.branchIds, accountDisabled: u.accountDisabled === true,
      loginMethod: u.loginMethod, lastObservedAt: u.lastObservedAt,
      lastPasswordLoginAt: u.lastPasswordLoginAt,
    }));
  },
});

export const editProfile = mutation({
  args: { userId: v.id("users"), name: v.string(), phone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireOwner(ctx);
    const target = await ctx.db.get(args.userId);
    if (!target) throw new ConvexError("User not found.");
    const name = args.name.trim(), phone = args.phone?.trim();
    if (!name || name.length > 120 || (phone && phone.length > 40)) throw new ConvexError("Enter a valid name and phone number.");
    if (target.name === name && (target.phone || undefined) === (phone || undefined)) return;
    await ctx.db.patch(target._id, { name, phone: phone || undefined });
    await recordTeamActivity(ctx, { actorId: actor._id, subjectUserId: target._id, kind: "profile_changed", description: "User profile changed", details: JSON.stringify({ before: { name: target.name, phone: target.phone }, after: { name, phone: phone || undefined } }) });
  },
});

export const timeline = query({
  args: { userId: v.optional(v.id("users")), start: v.optional(v.number()), end: v.optional(v.number()), branchId: v.optional(v.id("branches")), kind: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireOwner(ctx);
    const start = args.start ?? 0, end = args.end ?? Number.MAX_SAFE_INTEGER;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new ConvexError("Invalid activity period.");
    let events = args.userId
      ? ctx.db.query("team_activity").withIndex("by_actor_time", q => q.eq("actorId", args.userId!).gte("occurredAt", start).lt("occurredAt", end))
      : ctx.db.query("team_activity").withIndex("by_time", q => q.gte("occurredAt", start).lt("occurredAt", end));
    if (args.branchId) events = events.filter(q => q.eq(q.field("branchId"), args.branchId));
    if (args.kind) events = events.filter(q => q.eq(q.field("kind"), args.kind));
    const result = await events.order("desc").paginate(args.paginationOpts);
    const page = await Promise.all(result.page.map(async event => {
      const customer = event.driverId ? await ctx.db.get(event.driverId) : null;
      return { ...event, customerName: customer?.fullName };
    }));
    return { ...result, page };
  },
});

export const accountAudit = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireOwner(ctx);
    return await ctx.db.query("account_management_logs").withIndex("by_date").order("desc").paginate(args.paginationOpts);
  },
});

// Read earlier business records without inventing missing activity-log entries.
// The timestamp on customer records is the database creation/import time.
// Branches on older credits and payments are included only when recorded on the
// business record itself; a customer's current branch is not historical proof.
export const historicalRecords = query({
  args: {
    userId: v.id("users"), start: v.number(), end: v.number(),
    branchId: v.optional(v.id("branches")),
    source: v.union(v.literal("credits"), v.literal("payments"), v.literal("customers")),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireOwner(ctx);
    if (!Number.isFinite(args.start) || !Number.isFinite(args.end) || args.start >= args.end || args.end - args.start > 366 * 86400_000) {
      throw new ConvexError("Choose a valid reporting period of at most 366 days.");
    }
    const start = new Date(args.start).toISOString(), end = new Date(args.end).toISOString();
    if (args.source === "credits") {
      let entries = ctx.db.query("transactions").withIndex("by_issuer_date", q => q.eq("issuedBy", args.userId).gte("issuedAt", start).lt("issuedAt", end));
      if (args.branchId) entries = entries.filter(q => q.eq(q.field("issuedBranchId"), args.branchId));
      const result = await entries.order("desc").paginate(args.paginationOpts);
      return { ...result, page: await Promise.all(result.page.map(async item => ({
        id: item._id as string, occurredAt: Date.parse(item.issuedAt), type: "Fuel credit record",
        customerName: (await ctx.db.get(item.driverId))?.fullName, driverId: item.driverId,
        transactionId: item._id, branchId: item.issuedBranchId, amountGhs: item.fuelAmountGhs,
      }))) };
    }
    if (args.source === "payments") {
      let entries = ctx.db.query("payments").withIndex("by_recorder_date", q => q.eq("recordedBy", args.userId).gte("recordedAt", start).lt("recordedAt", end));
      if (args.branchId) entries = entries.filter(q => q.eq(q.field("branchId"), args.branchId));
      const result = await entries.order("desc").paginate(args.paginationOpts);
      return { ...result, page: await Promise.all(result.page.map(async item => ({
        id: item._id as string, occurredAt: Date.parse(item.recordedAt), type: "Repayment record",
        customerName: (await ctx.db.get(item.driverId))?.fullName, driverId: item.driverId,
        transactionId: item.transactionId, branchId: item.branchId, amountGhs: item.amountGhs,
      }))) };
    }
    // A customer's current branch may have changed since the record was created.
    // Do not attribute historical registrations to a branch without a snapshot.
    if (args.branchId) return { page: [], isDone: true, continueCursor: "" };
    const result = await ctx.db.query("drivers").withIndex("by_registrar", q => q.eq("registeredBy", args.userId).gte("_creationTime", args.start).lt("_creationTime", args.end)).order("desc").paginate(args.paginationOpts);
    return { ...result, page: result.page.map(item => ({
      id: item._id as string, occurredAt: item._creationTime, type: "Customer record created or imported",
      customerName: item.fullName, driverId: item._id,
      transactionId: undefined, branchId: undefined, amountGhs: undefined,
    })) };
  },
});

// Report amounts come from the original business records, not from the event log.
// Missing historical component and branch information remains explicitly unknown.
export const report = query({
  args: { userId: v.id("users"), start: v.number(), end: v.number(), branchId: v.optional(v.id("branches")) },
  handler: async (ctx, args) => {
    await requireOwner(ctx);
    if (!Number.isFinite(args.start) || !Number.isFinite(args.end) || args.start >= args.end || args.end - args.start > 366 * 86400_000)
      throw new ConvexError("Choose a valid reporting period of at most 366 days.");
    const start = new Date(args.start).toISOString(), end = new Date(args.end).toISOString();
    const [credits, payments, customers, logins] = await Promise.all([
      ctx.db.query("transactions").withIndex("by_issuer_date", q => q.eq("issuedBy", args.userId).gte("issuedAt", start).lt("issuedAt", end)).take(MAX_REPORT_RECORDS + 1),
      ctx.db.query("payments").withIndex("by_recorder_date", q => q.eq("recordedBy", args.userId).gte("recordedAt", start).lt("recordedAt", end)).take(MAX_REPORT_RECORDS + 1),
      ctx.db.query("drivers").withIndex("by_registrar", q => q.eq("registeredBy", args.userId).gte("_creationTime", args.start).lt("_creationTime", args.end)).take(MAX_REPORT_RECORDS + 1),
      ctx.db.query("team_activity").withIndex("by_actor_time", q => q.eq("actorId", args.userId).gte("occurredAt", args.start).lt("occurredAt", args.end)).take(MAX_REPORT_RECORDS + 1),
    ]);
    const complete = [credits, payments, customers, logins].every(rows => rows.length <= MAX_REPORT_RECORDS);
    if (!complete) return { complete: false as const };
    const selectedCredits = credits.filter(c => !args.branchId || c.issuedBranchId === args.branchId);
    const selectedPayments = payments.filter(p => !args.branchId || p.branchId === args.branchId);
    const unknownBranch = args.branchId ? credits.filter(c => !c.issuedBranchId).length + payments.filter(p => !p.branchId).length : 0;
    const unallocated = selectedPayments.filter(p => p.principalGhs === undefined || p.interestGhs === undefined || p.penaltyGhs === undefined || Math.round((p.principalGhs + p.interestGhs + p.penaltyGhs) * 100) !== Math.round(p.amountGhs * 100)).length;
    const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;
    return {
      complete: true as const, unknownBranch, unallocated,
      creditCount: selectedCredits.length,
      principalIssued: sum(selectedCredits.map(c => c.fuelAmountGhs)),
      paymentCount: selectedPayments.length,
      totalPayments: sum(selectedPayments.map(p => p.amountGhs)),
      upfrontInterest: sum(selectedCredits.filter(c => c.interestCollectedUpfront).map(c => c.interestGhs)),
      totalCollections: sum(selectedPayments.map(p => p.amountGhs).concat(selectedCredits.filter(c => c.interestCollectedUpfront).map(c => c.interestGhs))),
      principalRecovered: unallocated ? null : sum(selectedPayments.map(p => p.principalGhs!)),
      interestCollected: unallocated ? null : sum(selectedPayments.map(p => p.interestGhs!).concat(selectedCredits.filter(c => c.interestCollectedUpfront).map(c => c.interestGhs))),
      penaltiesCollected: unallocated ? null : sum(selectedPayments.map(p => p.penaltyGhs!)),
      // _creationTime is the database creation/import time, not necessarily the original registration time.
      customersCreated: args.branchId ? null : customers.length,
      loginCount: args.branchId ? null : logins.filter(e => e.kind === "password_login").length,
      editsRecorded: args.branchId ? null : logins.filter(e => e.kind === "transaction_adjusted" || (e.kind === "record_corrected" && e.details?.includes('"table":"transactions"'))).length,
      bulkDeletionOperations: args.branchId ? null : logins.filter(e => e.kind === "bulk_deleted").length,
      otherDeletionOperations: args.branchId ? null : logins.filter(e => e.kind === "record_deleted" && !e.details?.includes('"table":"transactions"')).length,
      deletionsRecorded: args.branchId ? null : logins.filter(e => e.kind === "record_deleted" && e.details?.includes('"table":"transactions"')).length,
    };
  },
});
