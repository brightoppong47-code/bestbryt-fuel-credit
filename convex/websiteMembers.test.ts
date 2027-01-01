import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api, internal } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";
const sms = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("./lib/mnotifyOtp", async original => ({ ...await original<typeof import("./lib/mnotifyOtp")>(), submitMnotifyOtp: sms.send }));
beforeEach(() => { vi.stubEnv("WEBSITE_MEMBERS_ENABLED", "true"); vi.stubEnv("WEBSITE_OTP_SECRET", "test-only-secret-000000000000000000000000"); sms.send.mockReset().mockResolvedValue({ success: true, status: "submitted" }); });
afterEach(() => vi.unstubAllEnvs());
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", { tokenIdentifier: "owner", role: "owner" });
    const branch = await ctx.db.insert("branches", { name: "Swedru", code: "SW", isActive: true, nextSequence: 2, createdBy: owner });
    const other = await ctx.db.insert("branches", { name: "Other", code: "OT", isActive: true, nextSequence: 1, createdBy: owner });
    await ctx.db.insert("users", { tokenIdentifier: "risk", role: "risk_manager", branchId: branch });
    await ctx.db.insert("users", { tokenIdentifier: "other-risk", role: "risk_manager", branchId: other });
    await ctx.db.insert("users", { tokenIdentifier: "staff", role: "staff", branchId: branch });
    const driver = await ctx.db.insert("drivers", { fullName: "Kojo", phone: "0541234567", address: "Swedru", vehicleType: "Taxi", vehiclePlate: "GW123", gpsLatitude: 0, gpsLongitude: 0, branchId: branch, accountNumber: "BBV-SW-000001", sequenceNumber: 1, isActive: true, registeredBy: owner });
    return { branch, other, driver };
  });
  return { t, ids, owner: await asPasswordUser(t, "owner"), risk: await asPasswordUser(t, "risk"), otherRisk: await asPasswordUser(t, "other-risk"), staff: await asPasswordUser(t, "staff") };
}
async function signIn(t: Awaited<ReturnType<typeof setup>>["t"]) {
  const c = await t.action(api.websiteMembers.requestCode, { phone: "0541234567" });
  const code = sms.send.mock.calls[sms.send.mock.calls.length - 1][1].match(/\b\d{6}\b/)![0];
  const session = await t.action(api.websiteMembers.verifyCode, { challengeId: c.challengeId, code });
  return { ...session, ...c, code };
}
const photo = "data:image/jpeg;base64," + btoa(String.fromCharCode(255, 216, 255, ...Array(30).fill(0)));
it("sends SMS without returning the code, consumes it once and keeps customer sessions separate from staff", async () => {
  const { t } = await setup();
  const c = await t.action(api.websiteMembers.requestCode, { phone: "+233541234567" });
  expect(c).not.toHaveProperty("code");
  const code = sms.send.mock.calls[0][1].match(/\b\d{6}\b/)![0];
  const session = await t.action(api.websiteMembers.verifyCode, { challengeId: c.challengeId, code });
  await expect(t.action(api.websiteMembers.verifyCode, { challengeId: c.challengeId, code })).rejects.toThrow("invalid or expired");
  expect(await t.query(api.websiteMembers.myProfile, session)).toMatchObject({ phone: "0541234567", status: "new" });
  expect(await t.run(ctx => ctx.db.query("users").collect())).toHaveLength(4);
  const stored = await t.run(ctx => ctx.db.query("website_sessions").collect());
  expect(stored[0].tokenHash).not.toBe(session.sessionToken);
  await t.mutation(api.websiteMembers.logout, session);
  await expect(t.query(api.websiteMembers.myProfile, session)).rejects.toThrow("sign in");
});
it("persists failed attempts and locks a code after five wrong guesses", async () => {
  const { t } = await setup();
  const c = await t.action(api.websiteMembers.requestCode, { phone: "0541234567" });
  const code = sms.send.mock.calls[0][1].match(/\b\d{6}\b/)![0];
  for (let i = 0; i < 5; i++) await expect(t.action(api.websiteMembers.verifyCode, { challengeId: c.challengeId, code: code === "000000" ? "111111" : "000000" })).rejects.toThrow();
  await expect(t.action(api.websiteMembers.verifyCode, { challengeId: c.challengeId, code })).rejects.toThrow();
  expect(await t.run(ctx => ctx.db.get("website_otp", c.challengeId))).toMatchObject({ attempts: 5 });
});
it("rate limits requests and refuses codes whose SMS delivery was not confirmed", async () => {
  const { t } = await setup();
  sms.send.mockResolvedValueOnce({ success: false, status: "unknown" });
  await expect(t.action(api.websiteMembers.requestCode, { phone: "0541234567" })).rejects.toThrow("could not be confirmed");
  await expect(t.action(api.websiteMembers.requestCode, { phone: "+233541234567" })).rejects.toThrow("wait");
  expect(sms.send).toHaveBeenCalledTimes(1);
});
it("expires codes and customer sessions", async () => {
  const { t } = await setup(), s = await signIn(t);
  await t.run(ctx => ctx.db.patch("website_otp", s.challengeId, { consumed: false, expiresAt: 0 }));
  await expect(t.action(api.websiteMembers.verifyCode, { challengeId: s.challengeId, code: s.code })).rejects.toThrow("expired");
  await t.run(async ctx => { const row = (await ctx.db.query("website_sessions").collect())[0]; await ctx.db.patch("website_sessions", row._id, { expiresAt: 0 }); });
  await expect(t.query(api.websiteMembers.myProfile, { sessionToken: s.sessionToken })).rejects.toThrow();
});
it("notifies owner and assigned risk only; rejects unverified requests then allows a verified customer request without creating debt", async () => {
  const { t, ids, owner, risk, otherRisk, staff } = await setup(), session = await signIn(t);
  const token = { sessionToken: session.sessionToken };
  const profile = { ...token, fullName: "Kojo", vehicleType: "Taxi", vehicleNumber: "GW123", location: "Swedru", gpsAddress: "GA-123-4567", branchId: ids.branch, selfieDataUrl: photo, consent: true };
  await t.action(api.websiteMembers.register, profile);
  await t.action(api.websiteMembers.register, profile);
  const member = (await t.run(ctx => ctx.db.query("website_members").collect()))[0];
  expect(await owner.query(api.websiteMembers.notifications, {})).toHaveLength(1);
  expect(await risk.query(api.websiteMembers.notifications, {})).toHaveLength(1);
  expect(await otherRisk.query(api.websiteMembers.notifications, {})).toHaveLength(0);
  const request = { ...token, requestId: crypto.randomUUID(), amountGhs: 200 };
  await expect(t.mutation(api.websiteMembers.requestFuel, request)).rejects.toThrow("must be verified");
  await expect(otherRisk.query(api.websiteMembers.details, { memberId: member._id })).rejects.toThrow();
  await expect(staff.mutation(api.websiteMembers.review, { memberId: member._id, status: "verified", driverId: ids.driver, note: "Verified" })).rejects.toThrow();
  await risk.mutation(api.websiteMembers.review, { memberId: member._id, status: "verified", driverId: ids.driver, note: "Identity checked" });
  await expect(owner.mutation(api.websiteMembers.review, { memberId: member._id, status: "rejected", note: "Stale tab" })).rejects.toThrow("already");
  const result = await t.mutation(api.websiteMembers.requestFuel, request);
  expect(await t.mutation(api.websiteMembers.requestFuel, request)).toEqual(result);
  expect(await t.run(ctx => ctx.db.query("website_fuel_requests").collect())).toHaveLength(1);
  expect(await t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("payments").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("smart_trading_requests").collect())).toHaveLength(0);
  await expect(otherRisk.mutation(api.websiteMembers.completeFuelRequest, { requestId: result.reference, status: "rejected", note: "Wrong branch" })).rejects.toThrow();
  await expect(risk.mutation(api.websiteMembers.completeFuelRequest, { requestId: result.reference, status: "fulfilled", note: "Cannot bypass token" })).rejects.toThrow("fuel request token");
  const credit = await owner.mutation(api.transactions.issueCredit, { driverId: ids.driver, fuelAmountGhs: 200, interestCollectedUpfront: true, expectedInterestRatePercent: 5, websiteFuelToken: result.token });
  await expect(owner.mutation(api.websiteMembers.completeFuelRequest, { requestId: result.reference, status: "rejected", note: "Stale" })).rejects.toThrow("already");
  const second = await t.mutation(api.websiteMembers.requestFuel, { ...request, requestId: crypto.randomUUID() });
  await expect(owner.mutation(api.websiteMembers.completeFuelRequest, { requestId: second.reference, status: "fulfilled", transactionId: credit, note: "Reused credit" })).rejects.toThrow("fuel request token");
  expect((await t.query(api.websiteMembers.myProfile, token)).latestRequest).toMatchObject({ status: "pending", reference: second.reference });
  await owner.mutation(api.websiteMembers.completeFuelRequest, { requestId: second.reference, status: "rejected", note: "Customer cancelled" });
  expect((await t.query(api.websiteMembers.myProfile, token)).latestRequest).toMatchObject({ status: "rejected", note: "Customer cancelled" });
  await t.run(ctx => ctx.db.patch("branches", ids.branch, { isActive: false }));
  await expect(t.mutation(api.websiteMembers.requestFuel, { ...request, requestId: crypto.randomUUID() })).rejects.toThrow("not accepting");
  expect(await t.run(ctx => ctx.db.query("transactions").collect())).toHaveLength(1);
  const backup = await owner.query(api.backups.download, {});
  expect(backup.data.website_members).toHaveLength(1); expect(backup.data).not.toHaveProperty("website_sessions"); expect(backup.data).not.toHaveProperty("website_otp");
});

it("requires configured SMS sign-in and feature activation before contacting the SMS provider", async () => {
  const { t } = await setup();
  vi.stubEnv("WEBSITE_OTP_SECRET", "");
  await expect(t.action(api.websiteMembers.requestCode, { phone: "0541234567" })).rejects.toThrow("not configured");
  vi.stubEnv("WEBSITE_MEMBERS_ENABLED", "false");
  await expect(t.action(api.websiteMembers.requestCode, { phone: "0541234567" })).rejects.toThrow("not available");
  expect(sms.send).not.toHaveBeenCalled();
});
it("removes expired credentials without deleting customer records", async () => {
  const { t } = await setup(), session = await signIn(t);
  await t.run(async ctx => {
    await ctx.db.patch("website_otp", session.challengeId, { createdAt: 0 });
    const row = (await ctx.db.query("website_sessions").collect())[0];
    await ctx.db.patch("website_sessions", row._id, { expiresAt: 0 });
  });
  await t.mutation(internal.websiteMembers.cleanupCredentials, {});
  expect(await t.run(ctx => ctx.db.query("website_otp").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("website_sessions").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("website_members").collect())).toHaveLength(1);
});

it("admin approval automatically moves a registration from pending to verified online customers", async () => {
  const {t,ids,owner,otherRisk,staff}=await setup(), session=await signIn(t);
  await t.action(api.websiteMembers.register,{sessionToken:session.sessionToken,fullName:"Kojo Online",vehicleType:"Taxi",vehicleNumber:"GW123",location:"Swedru",gpsAddress:"GA-123-4567",branchId:ids.branch,selfieDataUrl:photo,consent:true});
  const member=(await t.run(ctx=>ctx.db.query("website_members").collect()))[0];
  const page={paginationOpts:{numItems:20,cursor:null}};
  expect((await owner.query(api.websiteMembers.inbox,{...page,status:"verified"})).page).toHaveLength(0);
  expect((await owner.query(api.websiteMembers.inbox,{...page,status:"pending"})).page).toHaveLength(1);
  await owner.mutation(api.websiteMembers.review,{memberId:member._id,status:"verified",driverId:ids.driver,note:"Identity verified by admin"});
  expect((await owner.query(api.websiteMembers.inbox,{...page,status:"pending"})).page).toHaveLength(0);
  const verified=await owner.query(api.websiteMembers.inbox,{...page,status:"verified"});
  expect(verified.page).toHaveLength(1);expect(verified.page[0]).toMatchObject({_id:member._id,status:"verified",branchName:"Swedru",driverId:ids.driver,accountNumber:"BBV-SW-000001"});
  expect(verified.page[0].reviewedAt).toBeTypeOf("number");
  expect((await t.query(api.websiteMembers.myProfile,{sessionToken:session.sessionToken})).status).toBe("verified");
  expect((await owner.query(api.websiteMembers.details,{memberId:member._id})).linkedCustomer?.accountNumber).toBe("BBV-SW-000001");
  expect((await otherRisk.query(api.websiteMembers.inbox,{...page,status:"verified"})).page).toHaveLength(0);
  await expect(staff.query(api.websiteMembers.inbox,{...page,status:"verified"})).rejects.toThrow();
  await expect(owner.mutation(api.websiteMembers.review,{memberId:member._id,status:"verified",driverId:ids.driver,note:"Duplicate approval"})).rejects.toThrow("already");
  expect(await t.run(ctx=>ctx.db.query("drivers").collect())).toHaveLength(1);
  expect(await t.run(ctx=>ctx.db.query("transactions").collect())).toHaveLength(0);
  expect(await t.run(ctx=>ctx.db.query("website_member_reviews").collect())).toHaveLength(1);
  await t.run(ctx=>ctx.db.patch("drivers",ids.driver,{branchId:ids.other}));
  expect((await owner.query(api.websiteMembers.inbox,{...page,status:"verified"})).page[0].driverId).toBeUndefined();
  expect(await owner.query(api.websiteMembers.details,{memberId:member._id})).toMatchObject({linkedCustomer:null,credits:[]});
});
