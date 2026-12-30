import type { Id } from "./_generated/dataModel";
import { requireOperationalStaff } from "./helpers";
import {nextTradingCode, queueRequest, wakeTradingPayment} from "./lib/tradingQueue";
import { assignedBranchIds, canAccessBranch, isBranchStaff, assertDriverAccess, assertTransactionAccess, accessibleDriverIds } from "./helpers";
import { penaltyDays, saturdayMondayPenaltyStart } from "./lib/penaltyDays";
import { adjustedBalance } from "./lib/adjustedBalance";
import { allocatePayment } from "./lib/paymentAllocation";
import { recordTeamActivity } from "./lib/teamActivity";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { requireStaff, requireRiskManagerOrOwner } from "./helpers";
import { paginationOptsValidator } from "convex/server";

import { readInterestRatePercent } from "./appSettings";
import { findFuelToken, checkTokenCustomer } from "./lib/websiteFuelTokens";
const DUE_HOURS = 24;

/** Add hours to an ISO string */
function addHours(isoString: string, hours: number): string {
  return new Date(new Date(isoString).getTime() + hours * 60 * 60 * 1000).toISOString();
}

/** Calculate how many full days overdue a transaction is (0 if not overdue) */
function overdueDays(dueAt: string, now: Date): number {
  const due = new Date(dueAt);
  if (now <= due) return 0;
  return Math.floor((now.getTime() - due.getTime()) / (1000 * 60 * 60 * 24));
}

export const issueCredit = mutation({
  args: {
    websiteFuelToken: v.optional(v.string()),
    smartTradingRequestId: v.optional(v.id("smart_trading_requests")),
    driverId: v.id("drivers"),
    fuelAmountGhs: v.number(),
    interestCollectedUpfront: v.optional(v.boolean()),
    expectedInterestRatePercent: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireOperationalStaff(ctx);

    const onlineRequest = args.websiteFuelToken !== undefined ? await findFuelToken(ctx, args.websiteFuelToken, user) : null;
    if (args.websiteFuelToken !== undefined && !onlineRequest) throw new ConvexError("Fuel token not found or unavailable in your assigned branch.");
    if (onlineRequest) {
      if (onlineRequest.driverId !== args.driverId || onlineRequest.amountGhs !== args.fuelAmountGhs) throw new ConvexError("The customer and fuel amount must match the online token.");
      if (onlineRequest.status === "fulfilled" && onlineRequest.transactionId) {
        const issued = await ctx.db.get("transactions", onlineRequest.transactionId);
        if (!issued || issued.driverId !== args.driverId || issued.fuelAmountGhs !== args.fuelAmountGhs || args.interestCollectedUpfront !== true) throw new ConvexError("This token has already been used. Open its existing fuel credit.");
        return issued._id;
      }
      if (onlineRequest.status !== "pending") throw new ConvexError("This token has already been processed and cannot issue fuel.");
      if (!(await checkTokenCustomer(ctx, onlineRequest)).eligible) throw new ConvexError("This customer's verification, active status or branch needs review before fuel can be issued.");
      if (args.interestCollectedUpfront !== true) throw new ConvexError("Confirm that the interest was collected before issuing this online request.");
    }
    const pendingOnlineRequest = await ctx.db.query("website_fuel_requests").withIndex("by_driver_status", q => q.eq("driverId", args.driverId).eq("status", "pending")).first();
    if (pendingOnlineRequest && pendingOnlineRequest._id !== onlineRequest?._id) throw new ConvexError("Enter the customer's online fuel request token before issuing this credit.");

    if (args.fuelAmountGhs <= 0) {
      throw new ConvexError({ message: "Amount must be greater than 0", code: "BAD_REQUEST" });
    }

    const driver = await assertDriverAccess(ctx, user, args.driverId);
    if (!driver || !driver.isActive) {
      throw new ConvexError({ message: "Driver not found or inactive", code: "NOT_FOUND" });
    }

    // Branch secretaries can only issue credits to drivers in their assigned branch
    if (isBranchStaff(user)) {
      if (!canAccessBranch(user, driver.branchId)) {
        throw new ConvexError({ message: "You can only issue credits to drivers in your assigned branch", code: "FORBIDDEN" });
      }
    }

    // Branch secretaries: block if customer has not paid at least 70% of their arrears
    if (isBranchStaff(user)) {
      const openTxs = await ctx.db
        .query("transactions")
        .withIndex("by_driver", (q) => q.eq("driverId", args.driverId))
        .collect();

      const now = new Date();
      let totalArrears = 0;
      let totalPaid = 0;

      for (const tx of openTxs) {
        if (tx.status === "paid") continue;
        const days = overdueDays(tx.dueAt, now);
        const liveTotal = adjustedBalance(tx, now, penaltyRate).total;
        totalArrears += liveTotal;
        totalPaid += tx.amountPaidGhs ?? 0;
      }

      if (totalArrears > 0) {
        const paidPercent = totalPaid / totalArrears;
        if (paidPercent < 0.7) {
          const paidFormatted = totalPaid.toFixed(2);
          const totalFormatted = totalArrears.toFixed(2);
          const pctFormatted = Math.round(paidPercent * 100);
          throw new ConvexError({
            message: `Customer has only paid ${pctFormatted}% (GHS ${paidFormatted}) of their outstanding arrears (GHS ${totalFormatted}). At least 70% must be paid before issuing a new credit.`,
            code: "FORBIDDEN",
          });
        }
      }
    }

    const interestRatePercent = await readInterestRatePercent(ctx);
    if ((args.expectedInterestRatePercent ?? 5) !== interestRatePercent) throw new ConvexError({message:"The interest percentage changed. Refresh the credit form and confirm the new interest amount before issuing.",code:"RATE_CHANGED"});
    if (args.smartTradingRequestId) {
      const request = await ctx.db.get(args.smartTradingRequestId);
      if (!request || request.driverId !== args.driverId || request.transactionId || Math.round(request.requestedAmountGhs * 100) !== Math.round(args.fuelAmountGhs * 100) || interestRatePercent !== 10) throw new ConvexError({ message: "Smart Trading request must belong to this driver, be unused, match the fuel amount and use 10% interest", code: "BAD_REQUEST" });
    }
    const interestGhs = Math.round(args.fuelAmountGhs * interestRatePercent) / 100;
    if (!Number.isFinite(interestGhs)) throw new Error("Interest amount is too large");
    const issuedAt = new Date().toISOString();
    const dueAt = addHours(issuedAt, DUE_HOURS);

    // If interest was collected upfront, driver only owes the principal tomorrow
    const totalOwedGhs = args.interestCollectedUpfront
      ? args.fuelAmountGhs
      : Math.round((args.fuelAmountGhs + interestGhs) * 100) / 100;

    const transactionId = await ctx.db.insert("transactions", {
      driverId: args.driverId,
      issuedBranchId: driver.branchId,
      fuelAmountGhs: args.fuelAmountGhs,
      interestGhs,
      interestRatePercent,
      totalOwedGhs,
      interestCollectedUpfront: args.interestCollectedUpfront ?? false,
      issuedAt,
      dueAt,
      status: "pending",
      penaltyGhs: 0,
      notes: args.notes,
      issuedBy: user._id,
    });
    await recordTeamActivity(ctx, { actorId: user._id, branchId: driver.branchId, driverId: driver._id, transactionId, amountGhs: args.fuelAmountGhs, kind: "fuel_issued", description: "Fuel credit issued", sourceKey: `credit:${transactionId}` });
    const latest = await ctx.db.query("smart_trading_requests")
      .withIndex("by_driver", q => q.eq("driverId", driver._id)).order("desc").first();
    let requestId = args.smartTradingRequestId;
    if (!requestId && latest && !latest.transactionId && latest.requestedAmountGhs === args.fuelAmountGhs) {
      requestId = latest._id;
    }
    if (!requestId) {
      const code = driver.smartTradingCode ?? await nextTradingCode(ctx);
      if (!driver.smartTradingCode) await ctx.db.patch(driver._id, { smartTradingCode: code });
      requestId = await queueRequest(ctx, driver._id, code, driver.branchId, driver.vehicleType,
        args.fuelAmountGhs, user._id, { previousRequestId: latest?._id, previousCreditId: latest?.transactionId,
          afterDriverPause: !!driver.pausedTradingAt });
    }
    if (driver.pausedTradingAt) await ctx.db.patch(driver._id, {pausedTradingAt: undefined});
    await ctx.db.patch(requestId, {transactionId, nextActivityAt: Date.now()});
    if (latest?._id === requestId && latest.deliveryStatus === "delivered") {
      await ctx.scheduler.runAfter(0, internal.smartTrading.deliverActivities, {});
    }
    if (onlineRequest) {
      await ctx.db.patch("website_fuel_requests", onlineRequest._id, { status: "fulfilled", transactionId, reviewedBy: user._id, reviewedAt: Date.now(), reviewNote: "Fuel issued after token confirmation" });
      await recordTeamActivity(ctx, { actorId: user._id, branchId: onlineRequest.branchId, driverId: driver._id, transactionId, amountGhs: args.fuelAmountGhs, kind: "online_fuel_request_issued", description: "Online fuel token confirmed and fuel issued", sourceKey: `website-fuel:${onlineRequest._id}` });
    }
    return transactionId;
  },
});

export const markPaid = mutation({
  args: {
    transactionId: v.id("transactions"),
    paymentMethod: v.optional(v.union(v.literal("cash"), v.literal("company_momo"), v.literal("staff_momo"))),
    externalReference: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireOperationalStaff(ctx);
    await assertTransactionAccess(ctx, user, args.transactionId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) throw new ConvexError({ message: "Transaction not found", code: "NOT_FOUND" });
    if (tx.status === "paid") throw new ConvexError({ message: "Already paid", code: "CONFLICT" });

    if (args.paymentMethod && args.paymentMethod !== "cash" && !args.externalReference?.trim())
      throw new ConvexError({ message: "Enter the MoMo transaction reference", code: "BAD_REQUEST" });
    if (args.externalReference && args.externalReference.trim().length > 120)
      throw new ConvexError({ message: "Payment reference is too long", code: "BAD_REQUEST" });
    const now = new Date();
    const days = overdueDays(tx.dueAt, now);
    const balance = adjustedBalance(tx, now, penaltyRate);
    if (!balance.valid) throw new ConvexError({ message: "Invalid adjusted balance; owner review required", code: "CONFLICT" });
    const penaltyGhs = balance.penalty;
    const liveTotal = balance.total;
    const existingPaid = tx.amountPaidGhs ?? 0;
    const remaining = Math.max(0, Math.round((liveTotal - existingPaid) * 100) / 100);

    // Record the final payment entry if there's still something to pay
    if (remaining > 0) {
      const paymentId = await ctx.db.insert("payments", {
        transactionId: args.transactionId,
        driverId: tx.driverId,
        amountGhs: remaining,
        dailyPenaltyGhs: Math.round(balance.base * penaltyRate * 100) / 100,
        ...allocatePayment(remaining, existingPaid, balance.principal, tx.interestCollectedUpfront ? 0 : balance.interest),
        branchId: (await ctx.db.get(tx.driverId))?.branchId,
        note: args.notes,
        recordedBy: user._id,
        recordedAt: now.toISOString(),
        paymentMethod: args.paymentMethod,
        externalReference: args.externalReference?.trim() || undefined,
        reconciliationStatus: "pending",
      });
      await ctx.db.patch(paymentId, { receiptNumber: `BBV-${paymentId}` });
      await recordTeamActivity(ctx, { actorId: user._id, branchId: (await ctx.db.get(tx.driverId))?.branchId, driverId: tx.driverId, transactionId: tx._id, amountGhs: remaining, kind: "payment_recorded", description: "Repayment recorded", sourceKey: `payment:${paymentId}` });
    }

    await ctx.db.patch(args.transactionId, {
      status: "paid",
      penaltyGhs,
      amountPaidGhs: liveTotal,
      paidAt: now.toISOString(),
      paidBy: user._id,
      notes: args.notes ?? tx.notes,
    });
    await wakeTradingPayment(ctx, args.transactionId);
  },
});

export const recordPayment = mutation({
  args: {
    transactionId: v.id("transactions"),
    amountGhs: v.number(),
    paymentMethod: v.optional(v.union(v.literal("cash"), v.literal("company_momo"), v.literal("staff_momo"))),
    externalReference: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireOperationalStaff(ctx);
    await assertTransactionAccess(ctx, user, args.transactionId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) throw new ConvexError({ message: "Transaction not found", code: "NOT_FOUND" });
    if (tx.status === "paid") throw new ConvexError({ message: "Transaction already fully paid", code: "CONFLICT" });
    if (args.amountGhs <= 0) throw new ConvexError({ message: "Payment amount must be greater than 0", code: "BAD_REQUEST" });

    if (args.paymentMethod && args.paymentMethod !== "cash" && !args.externalReference?.trim())
      throw new ConvexError({ message: "Enter the MoMo transaction reference", code: "BAD_REQUEST" });
    if (args.externalReference && args.externalReference.trim().length > 120)
      throw new ConvexError({ message: "Payment reference is too long", code: "BAD_REQUEST" });
    const now = new Date();
    const days = overdueDays(tx.dueAt, now);
    const balance = adjustedBalance(tx, now, penaltyRate);
    if (!balance.valid) throw new ConvexError({ message: "Invalid adjusted balance; owner review required", code: "CONFLICT" });
    const penaltyGhs = balance.penalty;
    const liveTotal = balance.total;
    const existingPaid = tx.amountPaidGhs ?? 0;
    if (Math.round(args.amountGhs * 100) > Math.round((liveTotal - existingPaid) * 100)) {
      throw new ConvexError({ message: "Payment exceeds the remaining balance", code: "BAD_REQUEST" });
    }
    const paymentAmount = Math.round(args.amountGhs * 100) / 100;
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      throw new ConvexError({ message: "Enter a valid payment amount", code: "BAD_REQUEST" });
    }
    const newAmountPaid = Math.min(
      Math.round((existingPaid + args.amountGhs) * 100) / 100,
      liveTotal
    );
    const isFullyPaid = newAmountPaid >= liveTotal;

    // Log this payment
    const paymentId = await ctx.db.insert("payments", {
      transactionId: args.transactionId,
      driverId: tx.driverId,
      amountGhs: paymentAmount,
      dailyPenaltyGhs: Math.round(balance.base * penaltyRate * 100) / 100,
        ...allocatePayment(paymentAmount, existingPaid, balance.principal, tx.interestCollectedUpfront ? 0 : balance.interest),
      branchId: (await ctx.db.get(tx.driverId))?.branchId,
      note: args.note,
      recordedBy: user._id,
      recordedAt: now.toISOString(),
      paymentMethod: args.paymentMethod,
      externalReference: args.externalReference?.trim() || undefined,
      reconciliationStatus: "pending",
    });
    await ctx.db.patch(paymentId, { receiptNumber: `BBV-${paymentId}` });
    await recordTeamActivity(ctx, { actorId: user._id, branchId: (await ctx.db.get(tx.driverId))?.branchId, driverId: tx.driverId, transactionId: tx._id, amountGhs: paymentAmount, kind: "payment_recorded", description: "Repayment recorded", sourceKey: `payment:${paymentId}` });

    // Update the transaction
    await ctx.db.patch(args.transactionId, {
      amountPaidGhs: newAmountPaid,
      penaltyGhs,
      ...(isFullyPaid
        ? { status: "paid", paidAt: now.toISOString(), paidBy: user._id }
        : { status: days > 0 ? "overdue" : "pending" }),
    });

    await wakeTradingPayment(ctx, args.transactionId);
    return { isFullyPaid, newAmountPaid, remaining: Math.max(0, liveTotal - newAmountPaid) };
  },
});

export const getPayments = query({
  args: { transactionId: v.id("transactions") },
  handler: async (ctx, args) => {
    const user = await requireStaff(ctx);
    await assertTransactionAccess(ctx, user, args.transactionId);
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_transaction", (q) => q.eq("transactionId", args.transactionId))
      .order("asc")
      .collect();
    const withUser = await Promise.all(
      payments.map(async (p) => {
        const user = await ctx.db.get(p.recordedBy);
        return { ...p, recordedByName: user?.name ?? "Staff" };
      })
    );
    return withUser;
  },
});

export const refreshPenalties = mutation({
  args: { transactionId: v.id("transactions") },
  handler: async (ctx, args) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireOperationalStaff(ctx);
    await assertTransactionAccess(ctx, user, args.transactionId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx || tx.status === "paid") return;

    const now = new Date();
    const days = overdueDays(tx.dueAt, now);
    const newStatus = days > 0 ? "overdue" : "pending";
    const balance = adjustedBalance(tx, now, penaltyRate);
    if (!balance.valid) throw new ConvexError({ message: "Invalid adjusted balance", code: "CONFLICT" });
    const penaltyGhs = balance.penalty;

    await ctx.db.patch(args.transactionId, {
      status: newStatus,
      penaltyGhs,
      lastPenaltyCalculatedAt: now.toISOString(),
    });
  },
});

export const listTransactions = query({
  args: {
    paginationOpts: paginationOptsValidator,
    branchId: v.optional(v.id("branches")),
    driverId: v.optional(v.id("drivers")),
    status: v.optional(v.union(v.literal("pending"), v.literal("paid"), v.literal("overdue"))),
  },
  handler: async (ctx, args) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireStaff(ctx);

    // Branch secretaries are scoped to their branch's drivers
    const isBranchSecretary = isBranchStaff(user);

    if (isBranchStaff(user) && (!assignedBranchIds(user).length || (args.branchId && !canAccessBranch(user,args.branchId)))) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const selectedBranch = args.branchId ?? (isBranchSecretary && assignedBranchIds(user).length === 1 ? assignedBranchIds(user)[0] : undefined);
    if (args.driverId) await assertDriverAccess(ctx, user, args.driverId);
    let q;
    if (args.driverId) {
      // If branch secretary, verify this driver belongs to their branch
      if (isBranchSecretary) {
        const driver = await ctx.db.get(args.driverId);
        if (!driver || !canAccessBranch(user, driver.branchId)) {
          return { page: [], isDone: true, continueCursor: "" };
        }
      }
      q = ctx.db.query("transactions").withIndex("by_driver", (qi) => qi.eq("driverId", args.driverId!));
    } else if (args.status) {
      q = ctx.db.query("transactions").withIndex("by_status", (qi) => qi.eq("status", args.status!));
    } else {
      q = ctx.db.query("transactions").withIndex("by_issued_at");
    }

    if (selectedBranch) {
      const drivers = await ctx.db.query("drivers").withIndex("by_branch", qi => qi.eq("branchId", selectedBranch)).collect();
      if (!drivers.length) return { page: [], isDone: true, continueCursor: "" };
      q = q.filter(qi => qi.or(...drivers.map(driver => qi.eq(qi.field("driverId"), driver._id))));
    }
    const result = await q.order("desc").paginate(args.paginationOpts);

    // Enrich with driver info (and filter for branch secretaries)
    const page = (await Promise.all(
      result.page.map(async (tx) => {
        const driver = await ctx.db.get(tx.driverId);

        // Branch secretaries: skip transactions from other branches
        if (isBranchSecretary && !canAccessBranch(user, driver?.branchId)) return null;

        const now = new Date();
        const days = tx.status !== "paid" ? overdueDays(tx.dueAt, now) : 0;
        const adjusted = adjustedBalance(tx, now, penaltyRate);
        const livePenalty = adjusted.penalty;
        const liveTotal = adjusted.total;
        const liveStatus: "pending" | "paid" | "overdue" =
          tx.status === "paid" ? "paid" : days > 0 ? "overdue" : "pending";

        return {
          ...tx,
          livePenalty,
          liveTotal,
          liveStatus,
          overdueDays: days,
          driverName: driver?.fullName ?? "Unknown",
          driverAccountNumber: driver?.accountNumber ?? "",
          driverPhone: driver?.phone ?? "",
        };
      })
    )).filter((tx): tx is NonNullable<typeof tx> => tx !== null);

    return { ...result, page };
  },
});

export const getTransaction = query({
  args: { transactionId: v.id("transactions") },
  handler: async (ctx, args) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireStaff(ctx);
    await assertTransactionAccess(ctx, user, args.transactionId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) return null;
    const driver = await ctx.db.get(tx.driverId);
    const now = new Date();
    const days = tx.status !== "paid" ? overdueDays(tx.dueAt, now) : 0;
    const adjusted = adjustedBalance(tx, now, penaltyRate);
    const livePenalty = adjusted.penalty;
    const liveTotal = adjusted.total;
    const liveStatus: "pending" | "paid" | "overdue" =
      tx.status === "paid" ? "paid" : days > 0 ? "overdue" : "pending";
    return {
      ...tx,
      livePenalty,
      liveTotal,
      liveStatus,
      overdueDays: days,
      amountPaidGhs: tx.amountPaidGhs ?? 0,
      remainingGhs: adjusted.remaining,
      mondayGraceUntil: saturdayMondayPenaltyStart(tx.dueAt, tx.issuedAt),
      penaltyRatePercent: penaltyRate * 100,
      driver,
    };
  },
});

export const getDriverBalance = query({
  args: { driverId: v.id("drivers") },
  handler: async (ctx, args): Promise<{
    totalOwed: number;
    pendingCount: number;
    overdueCount: number;
    paidCount: number;
  }> => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireStaff(ctx);
    await assertDriverAccess(ctx, user, args.driverId);
    const txs = await ctx.db
      .query("transactions")
      .withIndex("by_driver", (q) => q.eq("driverId", args.driverId))
      .collect();

    const now = new Date();
    let totalOwed = 0;
    let pendingCount = 0;
    let overdueCount = 0;
    let paidCount = 0;

    for (const tx of txs) {
      if (tx.status === "paid") { paidCount++; continue; }
      const days = overdueDays(tx.dueAt, now);
      const balance = adjustedBalance(tx, now, penaltyRate);
      const remaining = balance.remaining;
      totalOwed += remaining;
      if (days > 0) overdueCount++;
      else pendingCount++;
    }

    return {
      totalOwed: Math.round(totalOwed * 100) / 100,
      pendingCount,
      overdueCount,
      paidCount,
    };
  },
});

export const getDashboardStats = query({
  args: {},
  handler: async (ctx): Promise<{
    totalOutstandingGhs: number;
    overdueCount: number;
    activeDrivers: number;
    creditsTodayCount: number;
    creditsTodayGhs: number;
    pendingCount: number;
  }> => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireStaff(ctx);
    const allowedDrivers = await accessibleDriverIds(ctx, user);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

    // All open (non-paid) transactions
    const pending = await ctx.db.query("transactions").withIndex("by_status", (q) => q.eq("status", "pending")).collect();
    const overdue = await ctx.db.query("transactions").withIndex("by_status", (q) => q.eq("status", "overdue")).collect();
    const open = [...pending, ...overdue].filter(tx => !allowedDrivers || allowedDrivers.has(tx.driverId));

    let totalOutstandingGhs = 0;
    let overdueCount = 0;
    for (const tx of open) {
      const days = overdueDays(tx.dueAt, now);
      const balance = adjustedBalance(tx, now, penaltyRate);
      const remaining = balance.remaining;
      totalOutstandingGhs += remaining;
      if (days > 0) overdueCount++;
    }

    // Active drivers
    const drivers = await ctx.db.query("drivers").collect();
    const activeDrivers = drivers.filter((d) => d.isActive && (!allowedDrivers || allowedDrivers.has(d._id))).length;

    // Credits issued today
    const allTxs = await ctx.db.query("transactions").withIndex("by_issued_at").order("desc").take(200);
    const todayTxs = allTxs.filter((tx) => (!allowedDrivers || allowedDrivers.has(tx.driverId)) && tx.issuedAt >= todayStart && tx.issuedAt < todayEnd);

    return {
      totalOutstandingGhs: Math.round(totalOutstandingGhs * 100) / 100,
      overdueCount,
      activeDrivers,
      creditsTodayCount: todayTxs.length,
      creditsTodayGhs: Math.round(todayTxs.reduce((s, tx) => s + tx.fuelAmountGhs, 0) * 100) / 100,
      pendingCount: pending.filter(tx => !allowedDrivers || allowedDrivers.has(tx.driverId)).length,
    };
  },
});

export const getDailySummary = query({
  args: { days: v.number() },
  handler: async (ctx, args): Promise<Array<{
    date: string;
    creditsCount: number;
    creditsGhs: number;
    paymentsGhs: number;
    paymentsCount: number;
  }>> => {
    const user = await requireStaff(ctx);
    const allowedDrivers = await accessibleDriverIds(ctx, user);
    const now = new Date();
    const result: Array<{
      date: string; creditsCount: number; creditsGhs: number;
      paymentsGhs: number; paymentsCount: number;
    }> = [];

    for (let i = args.days - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const dayStart = d.toISOString();
      const dayEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).toISOString();
      const label = d.toLocaleDateString("en-GH", { month: "short", day: "numeric" });

      const txs = await ctx.db.query("transactions").withIndex("by_issued_at").order("asc").collect();
      const dayTxs = txs.filter((tx) => (!allowedDrivers || allowedDrivers.has(tx.driverId)) && tx.issuedAt >= dayStart && tx.issuedAt < dayEnd);

      const payments = await ctx.db.query("payments").withIndex("by_transaction").order("asc").collect();
      const dayPayments = payments.filter((p) => (!allowedDrivers || allowedDrivers.has(p.driverId)) && p.recordedAt >= dayStart && p.recordedAt < dayEnd);

      result.push({
        date: label,
        creditsCount: dayTxs.length,
        creditsGhs: Math.round(dayTxs.reduce((s, tx) => s + tx.fuelAmountGhs, 0) * 100) / 100,
        paymentsGhs: Math.round(dayPayments.reduce((s, p) => s + p.amountGhs, 0) * 100) / 100,
        paymentsCount: dayPayments.length,
      });
    }
    return result;
  },
});

export const getOutstandingBalances = query({
  args: { paginationOpts: paginationOptsValidator, branchId: v.optional(v.id("branches")) },
  handler: async (ctx, args) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireStaff(ctx);
    if (args.branchId && !canAccessBranch(user, args.branchId)) throw new ConvexError("Branch access denied");
    const allowedDrivers = await accessibleDriverIds(ctx, user);
    const now = new Date();

    const pending = await ctx.db.query("transactions").withIndex("by_status", (q) => q.eq("status", "pending")).collect();
    const overdue = await ctx.db.query("transactions").withIndex("by_status", (q) => q.eq("status", "overdue")).collect();
    const open = [...overdue, ...pending].filter(tx => !allowedDrivers || allowedDrivers.has(tx.driverId)); // overdue first

    const enriched = await Promise.all(open.map(async (tx) => {
      const driver = await ctx.db.get(tx.driverId);
      const days = overdueDays(tx.dueAt, now);
      const balance = adjustedBalance(tx, now, penaltyRate);
      const penalty = balance.penalty;
      const liveTotal = balance.total;
      const remaining = balance.remaining;
      return {
        ...tx,
        driverName: driver?.fullName ?? "Unknown",
        driverAccountNumber: driver?.accountNumber ?? "",
        driverPhone: driver?.phone ?? "",
        branchId: driver?.branchId,
        branchName: driver ? (await ctx.db.get(driver.branchId))?.name ?? "Unknown branch" : "Unknown branch",
        principalRemaining: Math.max(0, balance.principal - (tx.amountPaidGhs ?? 0)),
        isOverdue: days > 0,
        overdueDays: days,
        liveTotal,
        remaining,
        penalty,
      };
    }));

    const filtered = enriched.filter(tx => tx.remaining > 0 && (!args.branchId || tx.branchId === args.branchId));
    const branchSummary = Array.from(new Set(filtered.map(tx => tx.branchId))).map(branchId => {
      const items = filtered.filter(tx => tx.branchId === branchId);
      return { branchId, branchName: items[0].branchName, principalGhs: Math.round(items.reduce((sum, tx) => sum + tx.principalRemaining, 0) * 100) / 100, totalGhs: Math.round(items.reduce((sum, tx) => sum + tx.remaining, 0) * 100) / 100, count: items.length };
    }).sort((a,b) => a.branchName.localeCompare(b.branchName));
    // Sort by remaining desc
    filtered.sort((a, b) => b.remaining - a.remaining);

    // Manual pagination
    const { numItems, cursor } = args.paginationOpts;
    const startIdx = cursor ? parseInt(cursor) : 0;
    const page = filtered.slice(startIdx, startIdx + numItems);
    const nextCursor = startIdx + numItems < filtered.length ? String(startIdx + numItems) : null;

    return {
      branchSummary,
      principalGhs: Math.round(filtered.reduce((sum, tx) => sum + tx.principalRemaining, 0) * 100) / 100,
      page,
      isDone: nextCursor === null,
      continueCursor: nextCursor ?? "",
    };
  },
});

/**
 * Returns all open transactions that are 3+ days overdue — the Risk Manager alert list.
 */
export const getOverdueAlerts = query({
  args: {},
  handler: async (ctx) => {
    const penaltyRate = (await readInterestRatePercent(ctx)) / 100;
    const user = await requireRiskManagerOrOwner(ctx);
    const allowedDrivers = await accessibleDriverIds(ctx, user);
    const now = new Date();
    const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

    const pending = await ctx.db
      .query("transactions")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    const overdue = await ctx.db
      .query("transactions")
      .withIndex("by_status", (q) => q.eq("status", "overdue"))
      .collect();
    const open = [...pending, ...overdue].filter(tx => !allowedDrivers || allowedDrivers.has(tx.driverId));

    const alerts = [];
    for (const tx of open) {
      const due = new Date(tx.dueAt);
      const msOverdue = now.getTime() - due.getTime();
      if (msOverdue < THREE_DAYS_MS) continue;

      const days = Math.floor(msOverdue / (1000 * 60 * 60 * 24));
      const balance = adjustedBalance(tx, now, penaltyRate);
      const penalty = balance.penalty;
      const liveTotal = balance.total;
      const remaining = balance.remaining;

      if (remaining <= 0) continue;
      const driver = await ctx.db.get(tx.driverId);
      alerts.push({
        ...tx,
        overdueDays: days,
        penalty,
        liveTotal,
        remaining,
        driverName: driver?.fullName ?? "Unknown",
        driverPhone: driver?.phone ?? "",
        driverAccountNumber: driver?.accountNumber ?? "",
        driverIsActive: driver?.isActive ?? false,
        branchId: driver?.branchId,
        branchName: driver ? (await ctx.db.get("branches",driver.branchId))?.name ?? "Unknown branch" : "Unknown branch",
      });
    }

    alerts.sort((a, b) => b.overdueDays - a.overdueDays);
    return alerts;
  },
});

/**
 * Pause penalty accrual on a transaction until a given date/time.
 * Only owner and risk_manager can call this.
 */
export const setPenaltyPause = mutation({
  args: {
    transactionId: v.id("transactions"),
    pauseUntil: v.string(),   // ISO string — when the pause should lift
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireRiskManagerOrOwner(ctx);
    await assertTransactionAccess(ctx, user, args.transactionId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) throw new ConvexError({ message: "Transaction not found", code: "NOT_FOUND" });
    if (tx.status === "paid") {
      throw new ConvexError({ message: "Cannot pause penalty on a paid transaction", code: "BAD_REQUEST" });
    }
    if (tx.penaltyPausedUntil && !tx.penaltyPausedAt) {
      throw new ConvexError({ message: "Legacy penalty pause requires owner review before changing its dates or recorded penalty", code: "CONFLICT" });
    }
    const pauseDate = new Date(args.pauseUntil);
    if (isNaN(pauseDate.getTime()) || pauseDate <= new Date()) {
      throw new ConvexError({ message: "Pause-until date must be in the future", code: "BAD_REQUEST" });
    }
    await ctx.db.patch(args.transactionId, {
      penaltyPausedUntil: pauseDate.toISOString(),
      penaltyPausedAt: new Date().toISOString(),
      penaltyPausedBy: user._id,
      penaltyPauseReason: args.reason ?? undefined,
    });
  },
});

/**
 * Clear/resume an active penalty pause on a transaction.
 * Only owner and risk_manager can call this.
 */
export const clearPenaltyPause = mutation({
  args: { transactionId: v.id("transactions") },
  handler: async (ctx, args) => {
    const user = await requireRiskManagerOrOwner(ctx);
    await assertTransactionAccess(ctx, user, args.transactionId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) throw new ConvexError({ message: "Transaction not found", code: "NOT_FOUND" });
    if (tx.penaltyPausedUntil && !tx.penaltyPausedAt) {
      throw new ConvexError({ message: "Legacy penalty pause requires owner review before resuming penalties", code: "CONFLICT" });
    }
    await ctx.db.patch(args.transactionId, {
      penaltyPausedUntil: undefined,
      penaltyPausedAt: undefined,
      penaltyPausedBy: undefined,
      penaltyPauseReason: undefined,
    });
  },
});

/** Role-scoped dashboard. Customer branch assignments are the access boundary. */
export const getRoleDashboard = query({
  args: { branchId: v.optional(v.id("branches")), refreshKey: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const user = await requireStaff(ctx);
    if (args.branchId && !canAccessBranch(user, args.branchId)) throw new ConvexError("Branch access denied");
    const availableBranches = (await ctx.db.query("branches").collect())
      .filter(branch => canAccessBranch(user, branch._id))
      .sort((a,b) => a.name.localeCompare(b.name));
    if (args.branchId && !availableBranches.some(b => b._id === args.branchId)) throw new ConvexError("Branch not found");
    const selectedBranches = availableBranches.filter(b => !args.branchId || b._id === args.branchId);
    const ids = new Set(selectedBranches.map(b => b._id));
    const drivers = (isBranchStaff(user) || args.branchId
      ? (await Promise.all(selectedBranches.map(branch => ctx.db.query("drivers")
          .withIndex("by_branch", q => q.eq("branchId", branch._id)).collect()))).flat()
      : await ctx.db.query("drivers").collect()).filter(d => ids.has(d.branchId));
    const customerMap = new Map(drivers.map(d => [d._id,d]));
    const personal = drivers.filter(d => d.registeredBy === user._id);
    const now = new Date();
    const day = now.toISOString().slice(0,10); // Ghana uses UTC throughout the year.
    const from = day + "T00:00:00.000Z";
    const to = new Date(Date.parse(from) + 86400000).toISOString();
    const round = (n:number) => Math.round(n*100)/100;
    const empty = {
      role:user.role, branches:availableBranches.map(b => ({_id:b._id,name:b.name,isActive:b.isActive})),
      selectedBranchId:args.branchId ?? null, hasScope:selectedBranches.length > 0,
      scopeLabel:args.branchId ? selectedBranches[0].name : isBranchStaff(user) ? selectedBranches.map(b=>b.name).join(", ") || "No assigned branch" : "All branches",
      generatedAt:now.toISOString(),
      customers:{total:drivers.length,active:drivers.filter(d=>d.isActive).length,inactive:drivers.filter(d=>!d.isActive).length,
        owing:0,overdue:0,dueToday:0,registeredToday:drivers.filter(d=>d._creationTime>=Date.parse(from)&&d._creationTime<Date.parse(to)).length},
      personalCustomers:{total:personal.length,active:personal.filter(d=>d.isActive).length,inactive:personal.filter(d=>!d.isActive).length},
      balances:{outstandingGhs:0,overdueGhs:0,dueTodayGhs:0,openCredits:0},
      today:{creditsCount:0,creditsGhs:0,repaymentsCount:0,repaymentsGhs:0},
      attention:[] as Array<{driverId:Id<"drivers">;name:string;accountNumber:string;branchName:string;remainingGhs:number;overdue:boolean;earliestDueAt:string}>,
    };
    if (!drivers.length) return empty;
    const rate = (await readInterestRatePercent(ctx))/100;
    const [pending,overdue,todayCredits,todayPayments] = await Promise.all([
      ctx.db.query("transactions").withIndex("by_status",q=>q.eq("status","pending")).collect(),
      ctx.db.query("transactions").withIndex("by_status",q=>q.eq("status","overdue")).collect(),
      ctx.db.query("transactions").withIndex("by_issued_at",q=>q.gte("issuedAt",from).lt("issuedAt",to)).collect(),
      ctx.db.query("payments").withIndex("by_recorded_at",q=>q.gte("recordedAt",from).lt("recordedAt",to)).collect(),
    ]);
    const owing = new Map<string,typeof empty.attention[number]>();
    const overdueCustomers = new Set<string>(),dueCustomers = new Set<string>();
    for (const tx of [...pending,...overdue]) {
      const customer=customerMap.get(tx.driverId);
      if (!customer) continue;
      const balance=adjustedBalance(tx,now,rate);
      if (!Number.isFinite(balance.remaining) || balance.remaining<=0) continue;
      const late=Date.parse(tx.dueAt)<now.getTime();
      const dueToday=tx.dueAt>=from && tx.dueAt<to;
      empty.balances.openCredits++;
      empty.balances.outstandingGhs+=balance.remaining;
      if(late){overdueCustomers.add(customer._id);empty.balances.overdueGhs+=balance.remaining;}
      if(dueToday){dueCustomers.add(customer._id);empty.balances.dueTodayGhs+=balance.remaining;}
      const previous=owing.get(customer._id);
      owing.set(customer._id,{
        driverId:customer._id,name:customer.fullName,accountNumber:customer.accountNumber,
        branchName:selectedBranches.find(b=>b._id===customer.branchId)?.name ?? "Unknown branch",
        remainingGhs:round((previous?.remainingGhs??0)+balance.remaining),
        overdue:late || previous?.overdue===true,
        earliestDueAt:previous && previous.earliestDueAt<tx.dueAt ? previous.earliestDueAt : tx.dueAt,
      });
    }
    empty.customers.owing=owing.size;
    empty.customers.overdue=overdueCustomers.size;
    empty.customers.dueToday=dueCustomers.size;
    empty.attention=[...owing.values()].sort((a,b)=>Number(b.overdue)-Number(a.overdue)||b.remainingGhs-a.remainingGhs||a.driverId.localeCompare(b.driverId)).slice(0,5);
    const credits=todayCredits.filter(tx=>customerMap.has(tx.driverId));
    // A payment must reference both an accessible customer and that customer's transaction.
    const transactionCache=new Map<string,import("./_generated/dataModel").Doc<"transactions"> | null>();
    let repayments=0,repaymentCount=0;
    for(const p of todayPayments){
      if(!customerMap.has(p.driverId))continue;
      let tx=transactionCache.get(p.transactionId);
      if(tx===undefined){tx=await ctx.db.get(p.transactionId);transactionCache.set(p.transactionId,tx);}
      if(!tx || tx.driverId!==p.driverId)continue;
      repayments+=p.amountGhs;repaymentCount++;
    }
    empty.today={creditsCount:credits.length,creditsGhs:round(credits.reduce((sum,tx)=>sum+tx.fuelAmountGhs,0)),repaymentsCount:repaymentCount,repaymentsGhs:round(repayments)};
    for(const key of ["outstandingGhs","overdueGhs","dueTodayGhs"] as const)empty.balances[key]=round(empty.balances[key]);
    return empty;
  },
});

