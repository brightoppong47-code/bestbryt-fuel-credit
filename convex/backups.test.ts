import { asPasswordUser } from "./testAuth.helper";
import { it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api, internal } from "./_generated/api";

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", { role: "owner", tokenIdentifier: "owner" });
    await ctx.db.insert("users", { role: "staff", tokenIdentifier: "staff" });
    const branch = await ctx.db.insert("branches", { name: "Test", code: "T", isActive: true, nextSequence: 2, createdBy: owner });
    const driver = await ctx.db.insert("drivers", { fullName: "Kojo", phone: "000", address: "Test", vehicleType: "Taxi", vehiclePlate: "TEST", gpsLatitude: 0, gpsLongitude: 0, branchId: branch, accountNumber: "T1", sequenceNumber: 1, isActive: true, registeredBy: owner });
    const tx = await ctx.db.insert("transactions", { driverId: driver, fuelAmountGhs: 200, interestGhs: 20, totalOwedGhs: 200, interestCollectedUpfront: true, penaltyGhs: 0, amountPaidGhs: 50, issuedAt: "2099-01-01", dueAt: "2099-01-02", status: "pending", issuedBy: owner });
    const payment = await ctx.db.insert("payments", { driverId: driver, transactionId: tx, amountGhs: 50, recordedBy: owner, recordedAt: "2099-01-01" });
    return { owner, branch, driver, tx, payment };
  });
  return { t, ids, owner: (await asPasswordUser(t, "owner")), staff: (await asPasswordUser(t, "staff")) };
}
it("allows only the owner to back up and restore", async () => {
  const { t, owner, staff } = await fixture();
  const backupJson = JSON.stringify(await owner.query(api.backups.download, {}));
  await expect(staff.query(api.backups.download, {})).rejects.toThrow();
  await expect(staff.mutation(api.backups.restore, { backupJson })).rejects.toThrow();
  await expect(t.mutation(api.backups.restore, { backupJson })).rejects.toThrow();
});
it("restores exact financial records, remaps deleted links and repeats without duplicates", async () => {
  const { t, owner, ids } = await fixture();
  const backup = await owner.query(api.backups.download, {});
  expect(backup.data).not.toHaveProperty("users");
  await t.run(async ctx => { await ctx.db.delete(ids.payment); await ctx.db.delete(ids.tx); await ctx.db.delete(ids.driver); });
  await owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) });
  await owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) });
  const [drivers, txs, payments] = await t.run(async ctx => Promise.all([ctx.db.query("drivers").collect(), ctx.db.query("transactions").collect(), ctx.db.query("payments").collect()]));
  expect(drivers).toHaveLength(1); expect(txs).toHaveLength(1); expect(payments).toHaveLength(1);
  expect(txs[0]).toMatchObject({ driverId: drivers[0]._id, amountPaidGhs: 50, fuelAmountGhs: 200 });
  expect(payments[0]).toMatchObject({ driverId: drivers[0]._id, transactionId: txs[0]._id, amountGhs: 50 });
  expect(await t.run(ctx => ctx.db.get(ids.owner))).toMatchObject({ role: "owner" });
});
it("rolls back a malformed backup without changing existing data", async () => {
  const { t, owner, ids } = await fixture();
  const backup = await owner.query(api.backups.download, {});
  const before = await t.run(ctx => ctx.db.get(ids.driver));
  (backup.data.drivers[0] as Record<string, unknown>).fullName = "Changed";
  delete (backup.data.payments[0] as Record<string, unknown>).amountGhs;
  await expect(owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) })).rejects.toThrow();
  expect(await t.run(ctx => ctx.db.get(ids.driver))).toEqual(before);
});
it("rejects report-only and broken-reference backups", async () => {
  const { owner } = await fixture();
  await expect(owner.mutation(api.backups.restore, { backupJson: '{"manifest":{"version":"1.0"},"drivers":[]}' })).rejects.toThrow("Older report-only");
  const backup = await owner.query(api.backups.download, {});
  backup.data.drivers = [];
  backup.manifest.records--;
  await expect(owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) })).rejects.toThrow("reference");
});
it("replaces newer financial changes while preserving surviving IDs", async () => {
  const { t, owner, ids } = await fixture();
  const backup = await owner.query(api.backups.download, {});
  await t.run(async ctx => {
    await ctx.db.patch(ids.payment, { amountGhs: 100 });
    await ctx.db.patch(ids.tx, { amountPaidGhs: 100 });
    await ctx.db.insert("payments", { driverId: ids.driver, transactionId: ids.tx, amountGhs: 20, recordedBy: ids.owner, recordedAt: "2099-01-02" });
  });
  await owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) });
  expect(await t.run(ctx => ctx.db.get(ids.tx))).toMatchObject({ amountPaidGhs: 50 });
  expect(await t.run(ctx => ctx.db.get(ids.payment))).toMatchObject({ amountGhs: 50 });
  expect(await t.run(ctx => ctx.db.query("payments").collect())).toHaveLength(1);
});
it("does not replay Smart Trading deliveries or remove newer trading activity", async () => {
  const { t, owner, ids } = await fixture();
  const request = await t.run(ctx => ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: ids.tx, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "queued", nextAttemptAt: 0, attempts: 0 }));
  const backup = await owner.query(api.backups.download, {});
  await t.run(ctx => ctx.db.patch(request, { deliveryStatus: "delivered", deliveredAt: "2099-01-01", attempts: 1 }));
  await owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) });
  expect(await t.run(ctx => ctx.db.get(request))).toMatchObject({ deliveryStatus: "delivered", attempts: 1 });
  await t.run(ctx => ctx.db.delete(request));
  await expect(owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) })).rejects.toThrow("Trading-linked");
  expect(await t.run(ctx => ctx.db.query("smart_trading_requests").collect())).toHaveLength(0);
});
it("backs up and restores more than 1,500 records and 700 KB without per-record database reads", async () => {
  const { t, owner, ids } = await fixture();
  await t.run(async ctx => {
    const original = (await ctx.db.get(ids.driver))!;
    const { _id, _creationTime, ...fields } = original;
    for (let n = 0; n < 1600; n++) {
      await ctx.db.insert("drivers", { ...fields, accountNumber: `T${n + 2}`, sequenceNumber: n + 2, notes: "Test backup notes. ".repeat(40) });
    }
  });
  const backup = await owner.query(api.backups.download, {});
  expect(backup.manifest.records).toBe(1604);
  const backupJson = JSON.stringify(backup);
  expect(new TextEncoder().encode(backupJson).length).toBeGreaterThan(700000);
  await t.run(ctx => ctx.db.patch(ids.driver, { fullName: "Changed" }));
  await owner.mutation(api.backups.restore, { backupJson });
  expect(await t.run(ctx => ctx.db.get(ids.driver))).toMatchObject({ fullName: "Kojo" });
  expect(await t.run(ctx => ctx.db.query("drivers").collect())).toHaveLength(1601);
});
it("returns a client-readable error instead of truncating an oversized backup", async () => {
  const { t, owner } = await fixture();
  await t.run(async ctx => {
    for (let n = 0; n < 6001; n++) await ctx.db.insert("app_settings", { key: `test-${n}` });
  });
  await expect(owner.query(api.backups.download, {})).rejects.toThrow("6,000 records or 4 MB");
});
it("restores unchanged Smart Trading and audit history linked to a deleted credit", async () => {
  const { t, owner, ids } = await fixture();
  const history = await t.run(async ctx => {
    const request = await ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: ids.tx, previousCreditId: ids.tx, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "delivered", deliveredAt: "2099-01-01", nextAttemptAt: 0, attempts: 1 });
    const adjustment = await ctx.db.insert("transaction_adjustments", { transactionId: ids.tx, driverId: ids.driver, component: "principal", deltaGhs: -10, previousAdjustmentTotalGhs: 0, newAdjustmentTotalGhs: -10, reason: "Historical correction", actorId: ids.owner, createdAt: "2099-01-01" });
    // Reproduce admin credit deletion: history remains after credit/payments go.
    await ctx.db.delete(ids.payment);
    await ctx.db.delete(ids.tx);
    return { request, adjustment };
  });
  const backupJson = JSON.stringify(await owner.query(api.backups.download, {}));
  const before = await t.run(async ctx => [await ctx.db.get(history.request), await ctx.db.get(history.adjustment)]);
  const result = await owner.mutation(api.backups.restore, { backupJson });
  expect(result.retainedHistoricalLinks).toBe(3);
  expect(await t.run(async ctx => [await ctx.db.get(history.request), await ctx.db.get(history.adjustment)])).toEqual(before);
  expect(await t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("payments").collect())).toHaveLength(0);
  await owner.mutation(api.backups.restore, { backupJson });
  expect(await t.run(ctx => ctx.db.query("smart_trading_requests").collect())).toHaveLength(1);
});
it("rejects a missing payment transaction and leaves all data unchanged", async () => {
  const { t, owner, ids } = await fixture();
  const backup = await owner.query(api.backups.download, {});
  backup.data.transactions = [];
  backup.manifest.records--;
  const before = await t.run(ctx => ctx.db.get(ids.payment));
  await expect(owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) })).rejects.toThrow("payments.transactionId");
  expect(await t.run(ctx => ctx.db.get(ids.payment))).toEqual(before);
  expect(await t.run(ctx => ctx.db.get(ids.tx))).not.toBeNull();
});
it("does not allow edited or invented history to introduce a missing transaction link", async () => {
  const { t, owner, ids } = await fixture();
  await t.run(async ctx => {
    await ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: ids.tx, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "delivered", nextAttemptAt: 0, attempts: 1 });
    await ctx.db.delete(ids.payment); await ctx.db.delete(ids.tx);
  });
  const backup = await owner.query(api.backups.download, {});
  (backup.data.smart_trading_requests[0] as Record<string, unknown>).requestedAmountGhs = 999;
  await expect(owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) })).rejects.toThrow("smart_trading_requests.transactionId");
  expect(await t.run(ctx => ctx.db.query("smart_trading_requests").first())).toMatchObject({ requestedAmountGhs: 200 });
});
it("preserves message history after credit reset without creating a transaction", async () => {
  const { t, owner, ids } = await fixture();
  const log = await t.run(async ctx => {
    const id = await ctx.db.insert("message_logs", { transactionId: ids.tx, driverId: ids.driver, phone: "000", channel: "sms", messageType: "balance_due", body: "Historical message", success: true, sentAt: "2099-01-01" });
    await ctx.db.delete(ids.payment); await ctx.db.delete(ids.tx);
    return id;
  });
  const backup = await owner.query(api.backups.download, {});
  await owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) });
  expect(await t.run(ctx => ctx.db.get(log))).toMatchObject({ transactionId: ids.tx, body: "Historical message" });
  expect(await t.run(ctx => ctx.db.get(ids.tx))).toBeNull();
});
it("keeps a new integration request when its credit and receipts match the backup", async () => {
  const { t, owner, ids } = await fixture();
  const backupJson = JSON.stringify(await owner.query(api.backups.download, {}));
  const request = await t.run(ctx => ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: ids.tx, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "delivered", nextAttemptAt: 0, attempts: 1 }));
  const before = await t.run(ctx => ctx.db.get(request));
  const result = await owner.mutation(api.backups.restore, { backupJson });
  expect(result.preservedTradingRequests).toBe(1);
  expect(await t.run(ctx => ctx.db.get(request))).toEqual(before);
  expect(await t.run(ctx => ctx.db.get(ids.payment))).toMatchObject({ amountGhs: 50 });
  await owner.mutation(api.backups.restore, { backupJson });
  expect(await t.run(ctx => ctx.db.query("smart_trading_requests").collect())).toHaveLength(1);
});
it("blocks restore when a newer trading request's payment changed after backup", async () => {
  const { t, owner, ids } = await fixture();
  const backupJson = JSON.stringify(await owner.query(api.backups.download, {}));
  await t.run(async ctx => {
    await ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: ids.tx, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "delivered", nextAttemptAt: 0, attempts: 1 });
    await ctx.db.patch(ids.payment, { amountGhs: 100 });
    await ctx.db.patch(ids.tx, { amountPaidGhs: 100 });
  });
  await expect(owner.mutation(api.backups.restore, { backupJson })).rejects.toThrow("New trading activity conflicts");
  expect(await t.run(ctx => ctx.db.get(ids.tx))).toMatchObject({ amountPaidGhs: 100 });
  expect(await t.run(ctx => ctx.db.get(ids.payment))).toMatchObject({ amountGhs: 100 });
});
it("blocks restore that would delete a newer request's fuel credit", async () => {
  const { t, owner, ids } = await fixture();
  const backupJson = JSON.stringify(await owner.query(api.backups.download, {}));
  await t.run(async ctx => {
    const old = (await ctx.db.get(ids.tx))!;
    const { _id, _creationTime, ...fields } = old;
    const nextCredit = await ctx.db.insert("transactions", { ...fields, issuedAt: "2099-01-03" });
    await ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: nextCredit, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-03", deliveryStatus: "delivered", nextAttemptAt: 0, attempts: 1 });
  });
  await expect(owner.mutation(api.backups.restore, { backupJson })).rejects.toThrow("New trading activity conflicts");
  expect(await t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(2);
});

it("recovers a deleted unpaid GH200 credit under its original trade identity and repeats safely", async () => {
  const { t, owner, ids } = await fixture();
  const request = await t.run(async ctx => {
    await ctx.db.delete(ids.payment);
    await ctx.db.patch(ids.tx, { amountPaidGhs: 0 });
    const original = (await ctx.db.get(ids.tx))!;
    const { _id, _creationTime, ...fields } = original;
    const previousCreditId = await ctx.db.insert("transactions", fields);
    await ctx.db.delete(previousCreditId);
    return ctx.db.insert("smart_trading_requests", { previousCreditId, driverId: ids.driver, transactionId: ids.tx, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "delivered", deliveredAt: "2099-01-01", nextAttemptAt: 0, nextActivityAt: 0, attempts: 1 });
  });
  const beforeEvent = await t.mutation(internal.smartTrading.claimActivity, {});
  expect(beforeEvent && !beforeEvent.skip).toBeTruthy();
  if (!beforeEvent || beforeEvent.skip) throw new Error("Missing baseline activity");
  await t.mutation(internal.smartTrading.finishActivity, { requestId: request, fingerprint: beforeEvent.fingerprint });
  const backupJson = JSON.stringify(await owner.query(api.backups.download, {}));
  const expected = await t.run(async ctx => JSON.stringify(await ctx.db.get(ids.tx)));
  await owner.mutation(api.admin.deleteCorrectionEntry, { table: "transactions", id: ids.tx, expected });
  expect(await t.run(ctx => ctx.db.get(ids.tx))).toBeNull();
  const result = await owner.mutation(api.backups.restore, { backupJson });
  expect(result.recoveredTradingCredits).toBe(1);
  const recovered = (await t.run(ctx => ctx.db.query("transactions").collect()))[0];
  expect(recovered).toMatchObject({ fuelAmountGhs: 200, amountPaidGhs: 0, tradingSourceCreditId: ids.tx, status: "pending" });
  expect(recovered._id).not.toBe(ids.tx);
  expect(await t.run(ctx => ctx.db.get(request))).toMatchObject({ transactionId: recovered._id, deliveryStatus: "delivered", attempts: 1, lastActivityHash: beforeEvent.fingerprint });
  expect(await t.mutation(internal.smartTrading.claimRequest, {})).toBeNull();
  await t.run(ctx => ctx.db.patch(request, { nextActivityAt: 0 }));
  const afterEvent = await t.mutation(internal.smartTrading.claimActivity, {});
  if (!afterEvent || afterEvent.skip) throw new Error("Missing recovered activity");
  expect(afterEvent.payload.creditId).toBe(ids.tx);
  expect(afterEvent.fingerprint).toBe(beforeEvent.fingerprint);
  expect(afterEvent.previous).toBe(beforeEvent.fingerprint);
  await owner.mutation(api.backups.restore, { backupJson });
  expect(await t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(1);
  expect(await t.run(ctx => ctx.db.get(request))).toMatchObject({ transactionId: recovered._id });
  expect(await t.run(ctx => ctx.db.query("payments").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("smart_trading_requests").collect())).toHaveLength(1);
  // A new backup also preserves the source identity on an ordinary later restore.
  const fresh = JSON.stringify(await owner.query(api.backups.download, {}));
  await owner.mutation(api.backups.restore, { backupJson: fresh });
  expect(await t.run(ctx => ctx.db.get(recovered._id))).toMatchObject({ tradingSourceCreditId: ids.tx });
  await t.run(async ctx => {
    await ctx.db.patch(recovered._id, { amountPaidGhs: 10 });
    await ctx.db.insert("payments", { transactionId: recovered._id, driverId: ids.driver, amountGhs: 10, recordedBy: ids.owner, recordedAt: "2099-01-02" });
  });
  await expect(owner.mutation(api.backups.restore, { backupJson })).rejects.toThrow("has changed since this backup");
  expect(await t.run(ctx => ctx.db.get(recovered._id))).toMatchObject({ amountPaidGhs: 10 });
});
it("does not automatically recover deleted trading credit with repayment history", async () => {
  const { t, owner, ids } = await fixture();
  await t.run(ctx => ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: ids.tx, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "delivered", nextAttemptAt: 0, attempts: 1 }));
  const backupJson = JSON.stringify(await owner.query(api.backups.download, {}));
  await t.run(async ctx => { await ctx.db.delete(ids.payment); await ctx.db.delete(ids.tx); });
  await expect(owner.mutation(api.backups.restore, { backupJson })).rejects.toThrow("payment history needs review");
  expect(await t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(0);
});
it("keeps original issued and previous credit IDs in future bridge payloads after recovery", async () => {
  const { t, ids } = await fixture();
  const request = await t.run(async ctx => {
    const original = (await ctx.db.get(ids.tx))!;
    const { _id, _creationTime, ...fields } = original;
    await ctx.db.delete(ids.payment); await ctx.db.delete(ids.tx);
    const restored = await ctx.db.insert("transactions", { ...fields, amountPaidGhs: 0, tradingSourceCreditId: ids.tx });
    return ctx.db.insert("smart_trading_requests", { driverId: ids.driver, transactionId: restored, previousCreditId: restored, branchId: ids.branch, tradingCode: "S1", vehicleType: "Taxi", requestedAmountGhs: 200, createdBy: ids.owner, createdAt: "2099-01-01", deliveryStatus: "queued", nextAttemptAt: 0, attempts: 0 });
  });
  const payload = await t.mutation(internal.smartTrading.claimRequest, {});
  expect(payload).toMatchObject({ requestId: request, issuedCreditId: ids.tx, previousCreditId: ids.tx });
  const history = await t.query(internal.smartTrading.demoHistory, { driver: ids.driver });
  expect(history?.credits[0].id).toBe(ids.tx);
});
