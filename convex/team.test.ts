import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";
import { recordTeamActivity } from "./lib/teamActivity";

afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", { tokenIdentifier: "test|owner", role: "owner", name: "Owner" });
    const branch = await ctx.db.insert("branches", { name: "North", code: "N", isActive: true, nextSequence: 1, createdBy: owner });
    const staff = await ctx.db.insert("users", { tokenIdentifier: "test|staff", role: "staff", name: "Staff", branchId: branch });
    const driver = await ctx.db.insert("drivers", { fullName: "Customer", phone: "", address: "", vehicleType: "car", vehiclePlate: "", gpsLatitude: 0, gpsLongitude: 0, accountNumber: "N-1", branchId: branch, sequenceNumber: 1, isActive: true, registeredBy: staff });
    return { owner, branch, staff, driver };
  });
  const admin = await asPasswordUser(t, "test|owner");
  const staff = await asPasswordUser(t, "test|staff");
  return { t, admin, staff, ids };
}

it("restricts team data and profile changes to owners", async () => {
  const { admin, staff, ids } = await fixture();
  expect(await admin.query(api.team.listUsers, {})).toHaveLength(2);
  await expect(staff.query(api.team.listUsers, {})).rejects.toThrow();
  await expect(staff.query(api.team.timeline, { paginationOpts: { cursor: null, numItems: 10 } })).rejects.toThrow();
  await expect(staff.mutation(api.team.editProfile, { userId: ids.owner, name: "Changed" })).rejects.toThrow();
  await expect(staff.query(api.team.accountAudit, { paginationOpts: { cursor: null, numItems: 10 } })).rejects.toThrow();
  await admin.mutation(api.team.editProfile, { userId: ids.staff, name: "Changed", phone: "123" });
  const log = await admin.query(api.team.timeline, { userId: ids.owner, paginationOpts: { cursor: null, numItems: 10 } });
  expect(log.page[0]).toMatchObject({ actorId: ids.owner, subjectUserId: ids.staff, kind: "profile_changed" });
  await expect(admin.mutation(api.users.updateUserRole, { userId: ids.owner, role: "staff", branchId: ids.branch })).rejects.toThrow();
});

it("permits owner-approved promotion while rejecting staff escalation and self-demotion", async () => {
  const { admin, staff, ids } = await fixture();
  await expect(staff.mutation(api.users.updateUserRole, { userId:ids.staff, role:"owner" })).rejects.toThrow();
  await admin.mutation(api.users.updateUserRole, { userId:ids.staff, role:"owner" });
  const users = await admin.query(api.team.listUsers, {});
  expect(users.find(u => u._id === ids.staff)?.role).toBe("owner");
  await expect(admin.mutation(api.users.updateUserRole, { userId:ids.owner, role:"staff", branchId:ids.branch })).rejects.toThrow();
});

it("uses persisted attribution and never estimates missing payment allocations", async () => {
  const { t, admin, ids } = await fixture();
  await t.run(async ctx => {
    const tx = await ctx.db.insert("transactions", { driverId: ids.driver, issuedBranchId: ids.branch, fuelAmountGhs: 100, interestGhs: 5, interestCollectedUpfront: true, totalOwedGhs: 100, issuedAt: "2026-01-15T10:00:00.000Z", dueAt: "2026-01-16T10:00:00.000Z", status: "pending", penaltyGhs: 0, issuedBy: ids.staff });
    await ctx.db.insert("payments", { transactionId: tx, driverId: ids.driver, branchId: ids.branch, recordedBy: ids.staff, recordedAt: "2026-01-16T09:00:00.000Z", amountGhs: 45, principalGhs: 40, interestGhs: 2, penaltyGhs: 3 });
    await ctx.db.insert("payments", { transactionId: tx, driverId: ids.driver, recordedBy: ids.staff, recordedAt: "2026-01-17T09:00:00.000Z", amountGhs: 10 });
  });
  const start = Date.parse("2026-01-15T00:00:00Z");
  const first = await admin.query(api.team.report, { userId: ids.staff, start, end: Date.parse("2026-01-17T00:00:00Z"), branchId: ids.branch });
  expect(first).toMatchObject({ complete: true, creditCount: 1, principalIssued: 100, paymentCount: 1, totalPayments: 45, principalRecovered: 40, interestCollected: 7, penaltiesCollected: 3 });
  const all = await admin.query(api.team.report, { userId: ids.staff, start, end: Date.parse("2026-01-18T00:00:00Z") });
  expect(all).toMatchObject({ complete: true, paymentCount: 2, totalPayments: 55, principalRecovered: null, interestCollected: null, penaltiesCollected: null, unallocated: 1 });
  const filtered = await admin.query(api.team.report, { userId: ids.staff, start, end: Date.parse("2026-01-18T00:00:00Z"), branchId: ids.branch });
  expect(filtered).toMatchObject({ complete: true, unknownBranch: 1, paymentCount: 1 });
  const unrelated = await admin.query(api.team.report, { userId: ids.owner, start, end: Date.parse("2026-01-18T00:00:00Z") });
  expect(unrelated).toMatchObject({ complete: true, creditCount: 0, paymentCount: 0 });
});

it("paginates historical records by the real actor and excludes unknown historical branches", async () => {
  const { t, admin, staff, ids } = await fixture();
  await t.run(async ctx => {
    const makeCredit = (issuedBy: typeof ids.staff, issuedAt: string, issuedBranchId?: typeof ids.branch) => ctx.db.insert("transactions", { driverId: ids.driver, issuedBranchId, fuelAmountGhs: 100, interestGhs: 5, totalOwedGhs: 105, issuedAt, dueAt: "2026-02-20T00:00:00.000Z", status: "pending", penaltyGhs: 0, issuedBy });
    const first = await makeCredit(ids.staff, "2026-02-01T10:00:00.000Z", ids.branch);
    await makeCredit(ids.staff, "2026-02-02T10:00:00.000Z");
    await makeCredit(ids.owner, "2026-02-03T10:00:00.000Z", ids.branch);
    await ctx.db.insert("payments", { transactionId:first, driverId:ids.driver, recordedBy:ids.staff, branchId:ids.branch, recordedAt:"2026-02-04T10:00:00.000Z", amountGhs:25 });
  });
  const range = { userId:ids.staff, start:Date.parse("2026-02-01T00:00:00.000Z"), end:Date.parse("2026-02-05T00:00:00.000Z") };
  await expect(staff.query(api.team.historicalRecords, { ...range, source:"credits", paginationOpts:{cursor:null,numItems:2} })).rejects.toThrow();
  const first = await admin.query(api.team.historicalRecords, { ...range, source:"credits", paginationOpts:{cursor:null,numItems:1} });
  expect(first.page).toHaveLength(1);
  expect(first.page[0]).toMatchObject({ type:"Fuel credit record", customerName:"Customer" });
  expect(first.page[0].branchId).toBeUndefined();
  expect(first.isDone).toBe(false);
  const second = await admin.query(api.team.historicalRecords, { ...range, source:"credits", paginationOpts:{cursor:first.continueCursor,numItems:1} });
  expect(second.page).toHaveLength(1);
  expect(second.page[0]).toMatchObject({ branchId:ids.branch, transactionId:expect.any(String) });
  const branch = await admin.query(api.team.historicalRecords, { ...range, source:"credits", branchId:ids.branch, paginationOpts:{cursor:null,numItems:10} });
  expect(branch.page).toHaveLength(1);
  const payments = await admin.query(api.team.historicalRecords, { ...range, source:"payments", paginationOpts:{cursor:null,numItems:10} });
  expect(payments.page).toHaveLength(1);
  expect(payments.page[0]).toMatchObject({ type:"Repayment record", amountGhs:25, customerName:"Customer" });
  const customersByBranch = await admin.query(api.team.historicalRecords, { ...range, source:"customers", branchId:ids.branch, paginationOpts:{cursor:null,numItems:10} });
  expect(customersByBranch.page).toHaveLength(0);
});

it("deduplicates source events and rejects suspended heartbeat access", async () => {
  const { t, admin, staff, ids } = await fixture();
  await t.run(async ctx => {
    await recordTeamActivity(ctx, { actorId: ids.staff, kind: "test", description: "Test event", sourceKey: "test:1" });
    await recordTeamActivity(ctx, { actorId: ids.staff, kind: "test", description: "Test event", sourceKey: "test:1" });
  });
  const log = await admin.query(api.team.timeline, { userId: ids.staff, paginationOpts: { cursor: null, numItems: 10 } });
  expect(log.page).toHaveLength(1);
  await staff.mutation(api.team.heartbeat, {});
  expect((await admin.query(api.team.listUsers, {})).find(u => u._id === ids.staff)?.lastObservedAt).toBeTypeOf("number");
  await admin.mutation(api.accountAdmin.setAccountStatus, { userId: ids.staff, disabled: true, reason: "Test suspension" });
  await expect(staff.mutation(api.team.heartbeat, {})).rejects.toThrow();
  expect((await admin.query(api.team.listUsers, {})).find(u => u._id === ids.staff)?.lastObservedAt).toBeUndefined();
  await admin.mutation(api.accountAdmin.setAccountStatus, { userId: ids.staff, disabled: false, reason: "Test reactivation" });
  expect((await admin.query(api.team.listUsers, {})).find(u => u._id === ids.staff)?.lastObservedAt).toBeUndefined();
  await expect(staff.mutation(api.team.heartbeat, {})).rejects.toThrow();
});

it("does not create duplicate audit events for repeated no-op changes", async () => {
  const { admin, staff, ids } = await fixture();
  const profile = { userId:ids.staff, name:"Changed", phone:"123" };
  await admin.mutation(api.team.editProfile, profile);
  await admin.mutation(api.team.editProfile, profile);
  const role = { userId:ids.staff, role:"branch_secretary" as const, branchId:ids.branch };
  await admin.mutation(api.users.updateUserRole, role);
  await admin.mutation(api.users.updateUserRole, role);
  const ownerLog = await admin.query(api.team.timeline, { userId:ids.owner, paginationOpts:{cursor:null,numItems:20} });
  expect(ownerLog.page.filter(e => e.kind === "profile_changed")).toHaveLength(1);
  expect(ownerLog.page.filter(e => e.kind === "role_changed")).toHaveLength(1);
  const update = { driverId:ids.driver, fullName:"Updated customer" };
  await staff.mutation(api.drivers.updateDriver, update);
  await staff.mutation(api.drivers.updateDriver, update);
  const staffLog = await admin.query(api.team.timeline, { userId:ids.staff, paginationOpts:{cursor:null,numItems:20} });
  expect(staffLog.page.filter(e => e.kind === "customer_updated")).toHaveLength(1);
});

it("records a repayment and its actual authenticated actor atomically", async () => {
  const { t, admin, staff, ids } = await fixture();
  const tx = await t.run(ctx => ctx.db.insert("transactions", { driverId: ids.driver, issuedBranchId: ids.branch, fuelAmountGhs: 100, interestGhs: 5, totalOwedGhs: 105, issuedAt: new Date().toISOString(), dueAt: new Date(Date.now() + 86400_000).toISOString(), status: "pending", penaltyGhs: 0, issuedBy: ids.owner }));
  await staff.mutation(api.transactions.recordPayment, { transactionId: tx, amountGhs: 30 });
  const entries = await admin.query(api.team.timeline, { userId: ids.staff, paginationOpts: { cursor: null, numItems: 10 } });
  expect(entries.page).toHaveLength(1);
  expect(entries.page[0]).toMatchObject({ actorId: ids.staff, branchId: ids.branch, transactionId: tx, driverId: ids.driver, customerName: "Customer", amountGhs: 30, kind: "payment_recorded" });
  await expect(staff.mutation(api.transactions.recordPayment, { transactionId: tx, amountGhs: 10000 })).rejects.toThrow();
  const after = await admin.query(api.team.timeline, { userId: ids.staff, paginationOpts: { cursor: null, numItems: 10 } });
  expect(after.page).toHaveLength(1);
  const noMatches = await admin.query(api.team.timeline, { userId: ids.staff, start: Date.now() + 1000, end: Date.now() + 2000, paginationOpts: { cursor: null, numItems: 10 } });
  expect(noMatches.page).toHaveLength(0);
});

it("reports individual and bulk deletion operations separately", async () => {
  const { t, admin, ids } = await fixture();
  const start = Date.now() - 60000;
  await t.run(async ctx => {
    await recordTeamActivity(ctx, { actorId: ids.owner, kind: "record_deleted", description: "Credit deleted", details: JSON.stringify({table:"transactions"}) });
    await recordTeamActivity(ctx, { actorId: ids.owner, kind: "record_deleted", description: "Customer deleted", details: JSON.stringify({table:"drivers"}) });
    await recordTeamActivity(ctx, { actorId: ids.owner, kind: "bulk_deleted", description: "Credits cleared", details: JSON.stringify({transactions:20,payments:30}) });
  });
  const range = {userId:ids.owner,start,end:Date.now()+60000};
  expect(await admin.query(api.team.report,range)).toMatchObject({complete:true,deletionsRecorded:1,otherDeletionOperations:1,bulkDeletionOperations:1});
  expect(await admin.query(api.team.report,{...range,branchId:ids.branch})).toMatchObject({complete:true,deletionsRecorded:null,otherDeletionOperations:null,bulkDeletionOperations:null});
  expect(await admin.query(api.team.report,{...range,userId:ids.staff})).toMatchObject({complete:true,deletionsRecorded:0,otherDeletionOperations:0,bulkDeletionOperations:0});
});
