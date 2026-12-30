import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";
import { hash } from "./websiteMembers";
beforeEach(() => { vi.stubEnv("WEBSITE_MEMBERS_ENABLED", "true"); });
afterEach(() => vi.unstubAllEnvs());
async function fixture() {
  const t = convexTest(schema, modules), sessionToken = "b".repeat(64);
  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", { tokenIdentifier: "owner", role: "owner", name: "Admin" });
    const branch = await ctx.db.insert("branches", { name: "Swedru", code: "SW", isActive: true, nextSequence: 2, createdBy: owner });
    const otherBranch = await ctx.db.insert("branches", { name: "Other", code: "OT", isActive: true, nextSequence: 1, createdBy: owner });
    for (const [name, role, branchId] of [["secretary", "branch_secretary", branch], ["other", "branch_secretary", otherBranch], ["staff", "staff", branch], ["risk", "risk_manager", branch], ["finance", "financial_officer", branch]] as const) await ctx.db.insert("users", { tokenIdentifier: name, role, branchId });
    const driver = await ctx.db.insert("drivers", { fullName: "Kojo Driver", phone: "0541234567", address: "Swedru", vehicleType: "Taxi", vehiclePlate: "GW123", gpsLatitude: 0, gpsLongitude: 0, ghanaCardNumber: "GHA-test-only", branchId: branch, accountNumber: "BBV-SW-000001", sequenceNumber: 1, isActive: true, registeredBy: owner });
    const member = await ctx.db.insert("website_members", { phone: "0541234567", fullName: "Kojo Online", vehicleNumber: "GW123", status: "verified", branchId: branch, driverId: driver, gpsAddress: "GA-123-4567", reviewedBy: owner, reviewedAt: Date.now(), reviewNote: "Identity checked" });
    await ctx.db.insert("website_sessions", { memberId: member, tokenHash: await hash(sessionToken), expiresAt: Date.now() + 86400000, revoked: false });
    return { owner, branch, otherBranch, driver, member };
  });
  return { t, ids, sessionToken, owner: await asPasswordUser(t, "owner"), secretary: await asPasswordUser(t, "secretary"), other: await asPasswordUser(t, "other"), staff: await asPasswordUser(t, "staff"), risk: await asPasswordUser(t, "risk"), finance: await asPasswordUser(t, "finance") };
}
async function request(f: Awaited<ReturnType<typeof fixture>>, requestId = crypto.randomUUID()) {
  return f.t.mutation(api.websiteMembers.requestFuel, { sessionToken: f.sessionToken, amountGhs: 200, requestId });
}
it("generates one stable customer token without creating fuel debt or trading activity", async () => {
  const f = await fixture(), key = crypto.randomUUID(), first = await request(f, key);
  expect(first.token).toMatch(/^BBV-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/);
  expect(await request(f, key)).toEqual(first);
  expect((await f.t.query(api.websiteMembers.myProfile, { sessionToken: f.sessionToken })).latestRequest?.token).toBe(first.token);
  expect(await f.t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(0);
  expect(await f.t.run(ctx => ctx.db.query("smart_trading_requests").collect())).toHaveLength(0);
});
it("shows full details to admin and assigned secretary and hides them from other branches and roles", async () => {
  const f = await fixture(), r = await request(f);
  const details = await f.secretary.query(api.websiteMembers.lookupFuelToken, { token: r.token.toLowerCase().replace(/-/g, " ") });
  expect(details).toMatchObject({ canIssue: true, amountGhs: 200, customer: { fullName: "Kojo Driver", ghanaCardNumber: "GHA-test-only" }, branch: { name: "Swedru" }, registration: { status: "verified", gpsAddress: "GA-123-4567", reviewerName: "Admin" } });
  expect(await f.owner.query(api.websiteMembers.lookupFuelToken, { token: r.token })).not.toBeNull();
  expect(await f.other.query(api.websiteMembers.lookupFuelToken, { token: r.token })).toBeNull();
  for (const user of [f.staff, f.risk, f.finance]) await expect(user.query(api.websiteMembers.lookupFuelToken, { token: r.token })).rejects.toThrow("Only admin");
  expect(await f.secretary.query(api.websiteMembers.lookupFuelToken, { token: "wrong-token" })).toBeNull();
});
it("issues and consumes a token atomically, keeps duplicate retries idempotent and makes the next request unique", async () => {
  const f = await fixture(), r = await request(f);
  const args = { driverId: f.ids.driver, fuelAmountGhs: 200, interestCollectedUpfront: true, expectedInterestRatePercent: 5, websiteFuelToken: r.token };
  const credit = await f.secretary.mutation(api.transactions.issueCredit, args);
  expect(await f.secretary.mutation(api.transactions.issueCredit, args)).toBe(credit);
  expect(await f.owner.mutation(api.transactions.issueCredit, args)).toBe(credit);
  expect(await f.t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(1);
  expect(await f.t.run(ctx => ctx.db.query("smart_trading_requests").collect())).toHaveLength(1);
  expect((await f.secretary.query(api.websiteMembers.lookupFuelToken, { token: r.token }))).toMatchObject({ status: "fulfilled", canIssue: false, transactionId: credit });
  const second = await request(f); expect(second.token).not.toBe(r.token);
  const backup = await f.owner.query(api.backups.download, {});
  expect(backup.data.website_fuel_requests).toHaveLength(2);
  expect((backup.data.website_fuel_requests as { token: string }[]).map(x => x.token)).toContain(r.token);
});
it("rejects bypasses, mismatched amounts, missing interest confirmation and unauthorized issuers without writing debt", async () => {
  const f = await fixture(), r = await request(f);
  const args = { driverId: f.ids.driver, fuelAmountGhs: 200, interestCollectedUpfront: true, expectedInterestRatePercent: 5, websiteFuelToken: r.token };
  const { websiteFuelToken: _token, ...manual } = args; void _token;
  await expect(f.owner.mutation(api.transactions.issueCredit, manual)).rejects.toThrow("fuel request token");
  await expect(f.owner.mutation(api.transactions.issueCredit, { ...args, fuelAmountGhs: 201 })).rejects.toThrow("must match");
  await expect(f.owner.mutation(api.transactions.issueCredit, { ...args, interestCollectedUpfront: false })).rejects.toThrow("interest was collected");
  await expect(f.staff.mutation(api.transactions.issueCredit, args)).rejects.toThrow("Only admin");
  await expect(f.other.mutation(api.transactions.issueCredit, args)).rejects.toThrow("unavailable");
  await expect(f.owner.mutation(api.websiteMembers.completeFuelRequest, { requestId: r.reference, status: "fulfilled", note: "Bypass" })).rejects.toThrow("fuel request token");
  expect(await f.t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(0);
  expect((await f.t.run(ctx => ctx.db.get("website_fuel_requests", r.reference)))?.status).toBe("pending");
});
it("keeps the secretary arrears and rate-change checks and leaves blocked tokens pending", async () => {
  const f = await fixture(), r = await request(f);
  await f.t.run(ctx => ctx.db.insert("transactions", { driverId: f.ids.driver, issuedBranchId: f.ids.branch, fuelAmountGhs: 100, interestGhs: 5, totalOwedGhs: 105, issuedAt: new Date().toISOString(), dueAt: new Date().toISOString(), status: "pending", penaltyGhs: 0, issuedBy: f.ids.owner }));
  const args = { driverId: f.ids.driver, fuelAmountGhs: 200, interestCollectedUpfront: true, expectedInterestRatePercent: 5, websiteFuelToken: r.token };
  await expect(f.secretary.mutation(api.transactions.issueCredit, args)).rejects.toThrow("70%");
  await expect(f.owner.mutation(api.transactions.issueCredit, { ...args, expectedInterestRatePercent: 10 })).rejects.toThrow("percentage changed");
  expect((await f.t.run(ctx => ctx.db.get("website_fuel_requests", r.reference)))?.status).toBe("pending");
  expect(await f.t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(1);
});
it("blocks rejected tokens, inactive/unverified customers and branch transfers", async () => {
  const f = await fixture(), r = await request(f);
  const args = { driverId: f.ids.driver, fuelAmountGhs: 200, interestCollectedUpfront: true, expectedInterestRatePercent: 5, websiteFuelToken: r.token };
  await f.t.run(ctx => ctx.db.patch("drivers", f.ids.driver, { isActive: false }));
  await expect(f.owner.mutation(api.transactions.issueCredit, args)).rejects.toThrow("needs review");
  await f.t.run(ctx => ctx.db.patch("drivers", f.ids.driver, { isActive: true, branchId: f.ids.otherBranch }));
  expect(await f.secretary.query(api.websiteMembers.lookupFuelToken, { token: r.token })).toBeNull();
  await expect(f.owner.mutation(api.transactions.issueCredit, args)).rejects.toThrow("needs review");
  await f.t.run(ctx => ctx.db.patch("drivers", f.ids.driver, { branchId: f.ids.branch }));
  await f.owner.mutation(api.websiteMembers.completeFuelRequest, { requestId: r.reference, status: "rejected", note: "Cancelled" });
  await expect(f.owner.mutation(api.transactions.issueCredit, args)).rejects.toThrow("already been processed");
  expect(await f.t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(0);
});
it("adds a token to a legacy pending request without duplicating it and rejects duplicate tokens on restore", async () => {
  const f = await fixture();
  const old = await f.t.run(ctx => ctx.db.insert("website_fuel_requests", { memberId: f.ids.member, driverId: f.ids.driver, branchId: f.ids.branch, requestId: crypto.randomUUID(), amountGhs: 200, status: "pending", createdAt: Date.now() }));
  const issued = await f.t.mutation(api.websiteMembers.ensureFuelToken, { sessionToken: f.sessionToken });
  expect(issued?.reference).toBe(old); expect(issued?.token).toMatch(/^BBV-/);
  expect(await f.t.mutation(api.websiteMembers.ensureFuelToken, { sessionToken: f.sessionToken })).toEqual(issued);
  await f.t.run(ctx => ctx.db.insert("website_fuel_requests", { memberId: f.ids.member, driverId: f.ids.driver, branchId: f.ids.branch, requestId: crypto.randomUUID(), amountGhs: 201, status: "rejected", createdAt: Date.now() }));
  const backup = await f.owner.query(api.backups.download, {});
  const data = backup.data.website_fuel_requests as { token?: string }[]; data[1].token = data[0].token;
  await expect(f.owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) })).rejects.toThrow("duplicate online fuel token");
  expect(await f.t.run(ctx => ctx.db.query("website_fuel_requests").collect())).toHaveLength(2);
});

it("refuses a backup that reopens a used token and restores a current backup with its credit link", async () => {
  const f = await fixture(), r = await request(f);
  const pending = await f.owner.query(api.backups.download, {});
  const credit = await f.owner.mutation(api.transactions.issueCredit, { driverId: f.ids.driver, fuelAmountGhs: 200, interestCollectedUpfront: true, expectedInterestRatePercent: 5, websiteFuelToken: r.token });
  await expect(f.owner.mutation(api.backups.restore, { backupJson: JSON.stringify(pending) })).rejects.toThrow("used fuel token");
  expect((await f.owner.query(api.websiteMembers.lookupFuelToken, { token: r.token }))?.transactionId).toBe(credit);
  const current = await f.owner.query(api.backups.download, {});
  await f.owner.mutation(api.backups.restore, { backupJson: JSON.stringify(current) });
  const restored = await f.owner.query(api.websiteMembers.lookupFuelToken, { token: r.token });
  expect(restored).toMatchObject({ status: "fulfilled", canIssue: false });
  expect(await f.t.run(ctx => ctx.db.get("transactions", restored!.transactionId!))).not.toBeNull();
});
