import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireOwner } from "./helpers";
import type { Id } from "./_generated/dataModel";

// Credentials, logins and integration secrets are deliberately never exported.
export const tables = ["branches", "drivers", "transactions", "payments", "transaction_adjustments", "branch_cash_counts", "collection_handovers", "collection_reconciliation_events", "eod_reports", "complaints", "message_logs", "app_settings", "smart_trading_counters", "smart_trading_requests"] as const;
type Table = typeof tables[number];
const limit = 1500;
const references: Record<string, string> = {
  branchId: "branches", driverId: "drivers", transactionId: "transactions", previousCreditId: "transactions",
  paymentId: "payments", handoverId: "collection_handovers", previousRequestId: "smart_trading_requests",
  createdBy: "users", registeredBy: "users", reportedBy: "users", resolvedBy: "users", updatedBy: "users",
  penaltyPausedBy: "users", paidBy: "users", issuedBy: "users", actorId: "users", recordedBy: "users",
  reconciledBy: "users", staffId: "users", verifiedBy: "users", submittedBy: "users", sentBy: "users",
  photoStorageId: "_storage", logoStorageId: "_storage",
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
      if (count > limit) throw new Error("This backup exceeds the in-app restore limit. Contact support for a full database backup.");
    }
    const backup = { manifest: { app: "bestbryt-fuel-credit", version: "2.0", exportedAt: new Date().toISOString(), sourceOwnerId: owner._id, records: count }, data };
    if (new TextEncoder().encode(JSON.stringify(backup)).length > 700000) throw new Error("This backup is too large for in-app restore. Contact support for a full database backup.");
    return backup;
  },
});

export const restore = mutation({
  args: { backupJson: v.string() },
  handler: async (ctx, { backupJson }) => {
    await requireOwner(ctx);
    if (new TextEncoder().encode(backupJson).length > 700000) throw new Error("Backup is too large for in-app restore.");
    const backup = JSON.parse(backupJson);
    if (backup?.manifest?.app !== "bestbryt-fuel-credit" || backup.manifest.version !== "2.0" || !backup.data) {
      throw new Error("Choose a Full Backup made with the updated fuel app. Older report-only backups cannot safely restore balances.");
    }
    const sourceOwner = typeof backup.manifest.sourceOwnerId === "string" ? ctx.db.normalizeId("users", backup.manifest.sourceOwnerId) : null;
    if (!sourceOwner || !(await ctx.db.get(sourceOwner))) throw new Error("This backup belongs to another database. Contact support to migrate it.");
    if (Object.keys(backup.data).length !== tables.length || Object.keys(backup.data).some(t => !tables.includes(t as Table))) throw new Error("Backup tables are incomplete or unsupported.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = backup.data as Record<Table, any[]>;
    const ids = new Map<string, { table: Table; id: string }>();
    let count = 0;
    for (const table of tables) {
      if (!Array.isArray(data[table])) throw new Error(`Missing ${table} records.`);
      count += data[table].length;
      if (count > limit) throw new Error("Too many records for in-app restore.");
      for (const row of data[table]) {
        if (!row || typeof row._id !== "string" || !ctx.db.normalizeId(table, row._id) || ids.has(row._id)) throw new Error(`Invalid or duplicate ${table} record.`);
        ids.set(row._id, { table, id: row._id });
      }
    }
    if (count !== backup.manifest.records) throw new Error("Backup record count does not match.");
    // Validate links before writing; unresolved users are never silently reassigned.
    for (const table of tables) for (const row of data[table]) {
      for (const [field, target] of Object.entries(references)) {
        const value = row[field];
        if (value === undefined) continue;
        if (typeof value !== "string") throw new Error(`Invalid ${field}.`);
        if (target === "users") {
          const id = ctx.db.normalizeId("users", value);
          if (!id || !(await ctx.db.get(id))) throw new Error("A staff account referenced by this backup no longer exists. Contact support to restore it safely.");
        } else if (target === "_storage") {
          if (!(await ctx.db.system.get(value as Id<"_storage">))) throw new Error("An image in this backup is no longer stored. Contact support to recover the image before restoring.");
        } else if (ids.get(value)?.table !== target) throw new Error(`Backup has a missing ${target} reference.`);
      }
    }
    const existing = new Map<Table, Array<{ _id: Id<Table> }>>();
    let existingCount = 0;
    for (const table of tables) {
      const rows = await ctx.db.query(table).take(limit + 1);
      existingCount += rows.length;
      if (existingCount > limit) throw new Error("Current data exceeds the in-app restore limit. Contact support.");
      existing.set(table, rows);
    }
    const users = await ctx.db.query("users").collect();
    for (const user of users) for (const branchId of [...(user.branchIds ?? []), ...(user.branchId ? [user.branchId] : [])]) {
      if (!ids.has(branchId)) throw new Error("A staff member is assigned to a branch missing from this backup. Update their branch assignment first.");
    }
    // Keep surviving IDs so external trading references remain stable. Missing
    // documents receive new IDs and every internal relationship is remapped.
    const remap = new Map<string, string>();
    for (const table of tables) for (const row of data[table]) {
      const oldId = row._id as Id<Table>;
      if (await ctx.db.get(oldId)) remap.set(oldId, oldId);
      else {
        const { _id, _creationTime, ...fields } = row;
        remap.set(oldId, await ctx.db.insert(table, fields));
      }
    }
    for (const table of tables) for (const row of data[table]) {
      const { _id, _creationTime, ...fields } = row;
      for (const [field, target] of Object.entries(references)) {
        if (target !== "users" && target !== "_storage" && fields[field] !== undefined) fields[field] = remap.get(fields[field]);
      }
      // Replaying queue deliveries could fund the same driver again externally.
      // Existing delivery state belongs to the live integration, not the backup.
      if (table === "smart_trading_requests") {
        const live = await ctx.db.get(_id as Id<"smart_trading_requests">);
        if (!live || ["driverId", "transactionId", "previousRequestId", "previousCreditId"].some(field => row[field] && remap.get(row[field]) !== row[field])) throw new Error("Trading-linked records were deleted. Contact support to restore without duplicating trades.");
        for (const field of ["deliveryStatus", "nextAttemptAt", "attempts", "deliveredAt", "lastError", "nextActivityAt", "lastActivityHash", "activityError"] as const) {
          if (live[field] === undefined) delete fields[field]; else fields[field] = live[field];
        }
      }
      await ctx.db.replace(remap.get(_id)! as Id<Table>, fields);
    }
    for (const table of tables) for (const row of existing.get(table)!) {
      if (!ids.has(row._id)) {
        if (table === "smart_trading_requests") throw new Error("New trading activity exists since this backup. Contact support to reconcile it before restoring.");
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
    return { records: count };
  },
});
