import { ConvexError, v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireOwner } from "./helpers";
import type { Id } from "./_generated/dataModel";
import { BACKUP_RECORD_LIMIT as limit, BACKUP_BYTE_LIMIT, BACKUP_LIMIT_MESSAGE } from "../shared/backupLimits";

// Credentials, logins and integration secrets are deliberately never exported.
const legacyTables = ["branches", "drivers", "transactions", "payments", "transaction_adjustments", "branch_cash_counts", "collection_handovers", "collection_reconciliation_events", "eod_reports", "complaints", "message_logs", "app_settings", "smart_trading_counters", "smart_trading_requests"] as const;
const websiteTables = ["website_applications", "website_application_events", "website_members", "website_notifications", "website_member_reviews", "website_fuel_requests"] as const;
export const tables = [...legacyTables, ...websiteTables] as const;
type Table = typeof tables[number];
function fail(message: string): never { throw new ConvexError(message); }
const tradingDeliveryFields = ["deliveryStatus", "nextAttemptAt", "attempts", "deliveredAt", "lastError", "nextActivityAt", "lastActivityHash", "activityError"] as const;
const historicalReferenceFields: Partial<Record<Table, readonly string[]>> = {
  message_logs: ["transactionId"],
  smart_trading_requests: ["transactionId", "previousCreditId", "previousRequestId"],
  transaction_adjustments: ["transactionId"],
  collection_reconciliation_events: ["paymentId", "handoverId"],
};
const references: Record<string, string> = {
  branchId: "branches", driverId: "drivers", transactionId: "transactions", previousCreditId: "transactions",
  paymentId: "payments", handoverId: "collection_handovers", previousRequestId: "smart_trading_requests",
  createdBy: "users", registeredBy: "users", reportedBy: "users", resolvedBy: "users", updatedBy: "users",
  penaltyPausedBy: "users", paidBy: "users", issuedBy: "users", actorId: "users", recordedBy: "users",
  reconciledBy: "users", staffId: "users", verifiedBy: "users", submittedBy: "users", sentBy: "users",
  photoStorageId: "_storage", logoStorageId: "_storage", selfieStorageId: "_storage",
  applicationId: "website_applications", reviewedBy: "users",
  memberId: "website_members", recipientId: "users",
};

export const download = query({
  args: {},
  handler: async ctx => {
    const owner = await requireOwner(ctx);
    const data: Record<string, unknown[]> = {};
    let count = 0;
    for (const table of tables) {
      data[table] = await ctx.db.query(table).take(limit + 1);
      count += data[table].length;
      if (count > limit) fail(BACKUP_LIMIT_MESSAGE);
    }
    const backup = { manifest: { app: "bestbryt-fuel-credit", version: "2.0", exportedAt: new Date().toISOString(), sourceOwnerId: owner._id, records: count }, data };
    if (new TextEncoder().encode(JSON.stringify(backup)).length > BACKUP_BYTE_LIMIT) fail(BACKUP_LIMIT_MESSAGE);
    return backup;
  },
});

export const restore = mutation({
  args: { backupJson: v.string() },
  handler: async (ctx, { backupJson }) => {
    await requireOwner(ctx);
    if (new TextEncoder().encode(backupJson).length > BACKUP_BYTE_LIMIT) fail(BACKUP_LIMIT_MESSAGE);
    let backup;
    try { backup = JSON.parse(backupJson); }
    catch { fail("This file is not valid JSON. Choose a fuel app backup file."); }
    if (backup?.manifest?.app !== "bestbryt-fuel-credit" || backup.manifest.version !== "2.0" || !backup.data) {
      fail("Choose a Full Backup made with the updated fuel app. Older report-only backups cannot safely restore balances.");
    }
    const sourceOwner = typeof backup.manifest.sourceOwnerId === "string" ? ctx.db.normalizeId("users", backup.manifest.sourceOwnerId) : null;
    if (!sourceOwner || !(await ctx.db.get(sourceOwner))) fail("This backup belongs to another database. Contact support to migrate it.");
    if (legacyTables.some(t => !Array.isArray(backup.data[t])) || Object.keys(backup.data).some(t => !tables.includes(t as Table))) fail("Backup tables are incomplete or unsupported.");
    // Older Full Backups remain valid only while no website records would be lost.
    for (const table of websiteTables) {
      if (backup.data[table] === undefined) {
        if (await ctx.db.query(table).first()) fail("This backup predates your website applications. Download a fresh Full Backup before restoring. No data has been changed.");
        backup.data[table] = [];
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = backup.data as Record<Table, any[]>;
    const ids = new Map<string, { table: Table; id: string }>();
    let count = 0;
    for (const table of tables) {
      if (!Array.isArray(data[table])) fail(`Missing ${table} records.`);
      count += data[table].length;
      if (count > limit) fail(BACKUP_LIMIT_MESSAGE);
      for (const row of data[table]) {
        if (!row || typeof row._id !== "string" || !ctx.db.normalizeId(table, row._id) || ids.has(row._id)) fail(`Invalid or duplicate ${table} record.`);
        ids.set(row._id, { table, id: row._id });
      }
    }
    const fuelTokens = new Set<string>();
    for (const row of data.website_fuel_requests) {
      if (row.token !== undefined) {
        if (typeof row.token !== "string" || !/^BBV-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/.test(row.token) || fuelTokens.has(row.token)) fail("Invalid or duplicate online fuel token in backup. No data has been changed.");
        fuelTokens.add(row.token);
      }
    }
    if (count !== backup.manifest.records) fail("Backup record count does not match.");
    const existing = new Map<Table, Array<{ _id: Id<Table> }>>();
    const liveRows = new Map<string, Record<string, unknown>>();
    let existingCount = 0;
    for (const table of tables) {
      const rows = await ctx.db.query(table).take(limit + 1);
      existingCount += rows.length;
      if (existingCount > limit) fail(BACKUP_LIMIT_MESSAGE);
      existing.set(table, rows);
      for (const row of rows) liveRows.set(row._id, row);
    }
    if (new TextEncoder().encode(JSON.stringify(Object.fromEntries(existing))).length > BACKUP_BYTE_LIMIT) fail(BACKUP_LIMIT_MESSAGE);
    // A backup must not make a token that already issued fuel reusable.
    for (const record of existing.get("website_fuel_requests") ?? []) {
      const live = liveRows.get(record._id)!;
      if (typeof live.token !== "string" || live.status !== "fulfilled") continue;
      const restored = data.website_fuel_requests.find(row => row.token === live.token);
      if (!restored || restored.status !== "fulfilled" || typeof restored.transactionId !== "string") {
        fail("This backup would reopen or remove a used fuel token. Download a fresh Full Backup. No data has been changed.");
      }
    }
    const users = await ctx.db.query("users").take(501);
    if (users.length > 500) fail("Too many staff accounts for in-app restore. Contact support.");
    const userIds = new Set(users.map(user => user._id as string));
    const storageIds = new Set<string>();
    const creditBySource = new Map<string, Record<string, unknown>>();
    for (const record of existing.get("transactions") ?? []) {
      const live = liveRows.get(record._id)!;
      if (typeof live.tradingSourceCreditId === "string") {
        if (creditBySource.has(live.tradingSourceCreditId)) fail("Duplicate recovered trading credit. Contact support before restoring.");
        creditBySource.set(live.tradingSourceCreditId, live);
      }
    }
    const retainedLinks = new Set<string>();
    const linkKey = (id: string, field: string) => `${id}:${field}`;
    // Delete-credit operations retain audit and integration history. A snapshot
    // may faithfully contain those old IDs. Preserve them only for unchanged
    // live history when the referenced record is also absent from the live DB.
    const matchesLiveHistory = (table: Table, row: Record<string, unknown>) => {
      const live = liveRows.get(row._id as string) ?? (table === "transactions" ? creditBySource.get(row._id as string) : undefined);
      if (!live) return false;
      const ignored = new Set<string>(table === "smart_trading_requests" ? tradingDeliveryFields : []);
      if (table === "transactions" && live._id !== row._id) {
        ignored.add("_id"); ignored.add("_creationTime"); ignored.add("tradingSourceCreditId");
      }
      const normalized = (key: string, value: unknown) => references[key] === "transactions" && typeof value === "string"
        ? liveRows.get(value)?.tradingSourceCreditId ?? value : value;
      return [...new Set([...Object.keys(row), ...Object.keys(live)])]
        .every(key => ignored.has(key) || JSON.stringify(normalized(key, row[key])) === JSON.stringify(normalized(key, live[key])));
    };
    // Validate all references before writing; unresolved users are not reassigned.
    for (const table of tables) for (const row of data[table]) {
      for (const [field, target] of Object.entries(references)) {
        const value = row[field];
        if (value === undefined) continue;
        if (typeof value !== "string") fail(`Invalid ${field}.`);
        if (target === "users") {
          if (!userIds.has(value)) fail("A staff account referenced by this backup no longer exists. Contact support to restore it safely.");
        } else if (target === "_storage") storageIds.add(value);
        else if (ids.get(value)?.table !== target) {
          if (historicalReferenceFields[table]?.includes(field)
            && ctx.db.normalizeId(target as Table, value)
            && !liveRows.has(value) && matchesLiveHistory(table, row)) {
            retainedLinks.add(linkKey(row._id, field));
          } else {
            fail(`Backup has a missing ${target} reference in ${table}.${field}. No data has been changed. Choose a complete backup or contact support to recover the missing record.`);
          }
        }
      }
    }
    if (storageIds.size > 3000) fail("Too many image references for in-app restore. Contact support.");
    for (const id of storageIds) {
      if (!(await ctx.db.system.get(id as Id<"_storage">))) fail("An image in this backup is no longer stored. Contact support to recover the image before restoring.");
    }
    for (const user of users) for (const branchId of [...(user.branchIds ?? []), ...(user.branchId ? [user.branchId] : [])]) {
      if (!ids.has(branchId)) fail("A staff member is assigned to a branch missing from this backup. Update their branch assignment first.");
    }
    // Integration sync can add a request after download for an unchanged credit.
    // Keep those live requests, but refuse to roll back any record they depend on.
    const snapshotRows = new Map<string, Record<string, unknown>>();
    for (const table of tables) for (const row of data[table]) snapshotRows.set(row._id, row);
    const newerTradingRequests = (existing.get("smart_trading_requests") ?? [])
      .filter(row => !ids.has(row._id));
    const newerTradingIds = new Set(newerTradingRequests.map(row => row._id as string));
    const snapshotPaymentsByCredit = new Map<string, Record<string, unknown>[]>();
    const livePaymentsByCredit = new Map<string, Record<string, unknown>[]>();
    for (const payment of data.payments) {
      const list = snapshotPaymentsByCredit.get(payment.transactionId) ?? [];
      list.push(payment); snapshotPaymentsByCredit.set(payment.transactionId, list);
    }
    for (const payment of existing.get("payments") ?? []) {
      const row = liveRows.get(payment._id)!;
      const list = livePaymentsByCredit.get(row.transactionId as string) ?? [];
      list.push(row); livePaymentsByCredit.set(row.transactionId as string, list);
    }
    const checkedTradingTargets = new Set<string>();
    const tradingConflict = () => fail("New trading activity conflicts with this backup. Download a fresh Full Backup and use Restore Last Backup. No data has been changed.");
    for (const request of newerTradingRequests) {
      const live = liveRows.get(request._id)!;
      for (const [field, target] of Object.entries(references)) {
        const value = live[field];
        if (typeof value !== "string" || target === "users" || target === "_storage") continue;
        // Keep existing historical links to earlier deleted requests/credits.
        if ((field === "previousRequestId" || field === "previousCreditId") && !liveRows.has(value) && !ids.has(value)) continue;
        if (target === "smart_trading_requests" && newerTradingIds.has(value)) continue;
        if (checkedTradingTargets.has(value)) continue;
        const snapshot = snapshotRows.get(value);
        if (!snapshot || ids.get(value)?.table !== target || !matchesLiveHistory(target as Table, snapshot)) tradingConflict();
        if (target === "transactions") {
          const snapshotPayments = snapshotPaymentsByCredit.get(value) ?? [];
          const livePayments = livePaymentsByCredit.get(value) ?? [];
          if (snapshotPayments.length !== livePayments.length || snapshotPayments.some(payment => !matchesLiveHistory("payments", payment))) tradingConflict();
        }
        checkedTradingTargets.add(value);
      }
    }
    // A deleted unpaid credit can be recovered under a new local ID only when
    // its original request still anchors the same driver, amount and trading code.
    const recoveredCreditSources = new Map<string, string>();
    for (const request of data.smart_trading_requests) {
      const creditId = request.transactionId;
      const credit = creditId ? snapshotRows.get(creditId) : undefined;
      if (!credit || liveRows.has(creditId)) continue;
      const liveRequest = liveRows.get(request._id);
      const sourceId = typeof credit.tradingSourceCreditId === "string" ? credit.tradingSourceCreditId : creditId;
      const recovered = creditBySource.get(sourceId);
      const sameLink = liveRequest?.transactionId === creditId || (recovered && liveRequest?.transactionId === recovered._id);
      if (recovered && (!matchesLiveHistory("transactions", credit)
        || (livePaymentsByCredit.get(recovered._id as string)?.length ?? 0) !== 0)) {
        fail("The recovered trading credit has changed since this backup. Download a fresh backup before restoring. No data has been changed.");
      }
      if (!liveRequest || !sameLink || liveRequest.driverId !== credit.driverId
        || liveRequest.tradingCode !== request.tradingCode || liveRequest.requestedAmountGhs !== credit.fuelAmountGhs
        || liveRequest.branchId !== request.branchId || liveRequest.deliveryStatus !== "delivered"
        || credit.status === "paid" || (credit.amountPaidGhs ?? 0) !== 0
        || (snapshotPaymentsByCredit.get(creditId)?.length ?? 0) !== 0) {
        fail("This deleted trading credit cannot be recovered automatically. Its original request, amount or payment history needs review. No data has been changed.");
      }
      if (liveRequest.lastActivityHash) {
        let sent;
        try { sent = JSON.parse(liveRequest.lastActivityHash as string); } catch { fail("Trading history needs review before recovering this credit."); }
        if (sent.creditId !== sourceId || sent.principalPaidGhs !== 0 || sent.penaltyPaidGhs !== 0 || sent.journey?.settled) {
          fail("This trading credit has newer payment history. Contact support before recovering it. No data has been changed.");
        }
      }
      recoveredCreditSources.set(creditId, sourceId);
    }
    // A backup must not alter an already assigned external trading identity.
    for (const credit of data.transactions) {
      const live = liveRows.get(credit._id) ?? creditBySource.get(credit._id);
      if (live && credit.tradingSourceCreditId && credit.tradingSourceCreditId !== (live.tradingSourceCreditId ?? live._id)) fail("Trading credit identity does not match this backup.");
    }
    // Keep surviving IDs so external trading references remain stable. Missing
    // documents receive new IDs and every internal relationship is remapped.
    const remap = new Map<string, string>();
    for (const table of tables) for (const row of data[table]) {
      const oldId = row._id as Id<Table>;
      if (liveRows.has(oldId)) remap.set(oldId, oldId);
      else if (table === "transactions" && recoveredCreditSources.has(oldId) && creditBySource.has(recoveredCreditSources.get(oldId)!)) {
        remap.set(oldId, creditBySource.get(recoveredCreditSources.get(oldId)!)!._id as string);
      }
      else {
        const { _id, _creationTime, ...fields } = row;
        if (table === "transactions") {
          if (recoveredCreditSources.has(oldId)) fields.tradingSourceCreditId = recoveredCreditSources.get(oldId);
          else if (fields.tradingSourceCreditId) fail("A recovered trading credit needs its original live request before it can be restored.");
        }
        remap.set(oldId, await ctx.db.insert(table, fields));
      }
    }
    for (const table of tables) for (const row of data[table]) {
      const { _id, _creationTime, ...fields } = row;
      for (const [field, target] of Object.entries(references)) {
        if (target !== "users" && target !== "_storage" && fields[field] !== undefined) {
          fields[field] = retainedLinks.has(linkKey(_id, field)) ? row[field] : remap.get(fields[field]);
        }
      }
      if (table === "transactions") {
        const sourceId = recoveredCreditSources.get(_id) ?? liveRows.get(_id)?.tradingSourceCreditId;
        if (sourceId) fields.tradingSourceCreditId = sourceId;
      }
      // Replaying queue deliveries could fund the same driver again externally.
      // Existing delivery state belongs to the live integration, not the backup.
      if (table === "smart_trading_requests") {
        const live = liveRows.get(_id);
        if (!live || ["driverId", "transactionId", "previousRequestId", "previousCreditId"].some(field => row[field] && !retainedLinks.has(linkKey(_id, field)) && !((field === "transactionId" || field === "previousCreditId") && recoveredCreditSources.has(row[field])) && remap.get(row[field]) !== row[field])) fail("Trading-linked records were deleted. Contact support to restore without duplicating trades.");
        for (const field of tradingDeliveryFields) {
          if (live[field] === undefined) delete fields[field]; else fields[field] = live[field];
        }
      }
      await ctx.db.replace(remap.get(_id)! as Id<Table>, fields);
    }
    const restoredIds = new Set(remap.values());
    for (const table of tables) for (const row of existing.get(table)!) {
      if (!restoredIds.has(row._id)) {
        if (table === "smart_trading_requests" && newerTradingIds.has(row._id)) continue;
        await ctx.db.delete(row._id);
      }
    }
    for (const user of users) {
      const branchId = user.branchId ? remap.get(user.branchId) as Id<"branches"> : undefined;
      const branchIds = user.branchIds?.map(id => remap.get(id)! as Id<"branches">);
      if (branchId !== user.branchId || branchIds?.some((id, i) => id !== user.branchIds?.[i])) {
        await ctx.db.patch(user._id, { branchId, branchIds });
      }
    }
    // Convex commits this entire restore atomically; any error rolls it all back.
    return { records: count, retainedHistoricalLinks: retainedLinks.size, preservedTradingRequests: newerTradingRequests.length, recoveredTradingCredits: recoveredCreditSources.size };
  },
});

