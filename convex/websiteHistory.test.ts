import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { hash } from "./websiteMembers";
import { adjustedBalance } from "./lib/adjustedBalance";
beforeEach(() => { vi.stubEnv("WEBSITE_MEMBERS_ENABLED", "true"); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-31T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
async function fixture() {
 const t = convexTest(schema, modules), sessionToken = "a".repeat(64), otherSession = "b".repeat(64);
 const ids = await t.run(async ctx => {
  const owner = await ctx.db.insert("users", { tokenIdentifier: "owner", role: "owner" });
  const branch = await ctx.db.insert("branches", { name: "Swedru", code: "SW", isActive: true, nextSequence: 3, createdBy: owner });
  const driver = await ctx.db.insert("drivers", { fullName: "Kojo", phone: "0541234567", address: "Swedru", vehicleType: "Taxi", vehiclePlate: "GW123", gpsLatitude: 0, gpsLongitude: 0, branchId: branch, accountNumber: "BBV-SW-000001", sequenceNumber: 1, isActive: true, registeredBy: owner });
  const otherDriver = await ctx.db.insert("drivers", { fullName: "Other private customer", phone: "0241234567", address: "Elsewhere", vehicleType: "Taxi", vehiclePlate: "PRIVATE", gpsLatitude: 0, gpsLongitude: 0, branchId: branch, accountNumber: "PRIVATE", sequenceNumber: 2, isActive: true, registeredBy: owner });
  const member = await ctx.db.insert("website_members", { phone: "0541234567", status: "verified", driverId: driver, branchId: branch });
  const otherMember = await ctx.db.insert("website_members", { phone: "0241234567", status: "verified", driverId: otherDriver, branchId: branch });
  for (const [id, token] of [[member, sessionToken], [otherMember, otherSession]] as const) await ctx.db.insert("website_sessions", { memberId: id, tokenHash: await hash(token), expiresAt: Date.now()+86400000, revoked: false });
  const credit = await ctx.db.insert("transactions", { driverId: driver, fuelAmountGhs: 200, interestGhs: 10, interestCollectedUpfront: true, totalOwedGhs: 200, issuedAt: "2026-12-27T12:00:00Z", dueAt: "2026-12-28T12:00:00Z", status: "pending", penaltyGhs: 0, amountPaidGhs: 50, principalAdjustmentGhs: -10, penaltyWaivedThrough: "2026-12-29T12:00:00Z", issuedBy: owner, notes: "PRIVATE INTERNAL NOTE" });
  await ctx.db.insert("transactions", { driverId: driver, fuelAmountGhs: 100, interestGhs: 5, totalOwedGhs: 105, issuedAt: "2026-12-20T12:00:00Z", dueAt: "2026-12-21T12:00:00Z", status: "paid", penaltyGhs: 0, amountPaidGhs: 105, issuedBy: owner });
  await ctx.db.insert("payments", { driverId: driver, transactionId: credit, amountGhs: 50, recordedAt: "2026-12-30T12:00:00Z", recordedBy: owner, receiptNumber: "BBV-RECEIPT-1", note: "PRIVATE STAFF NOTE" });
  await ctx.db.insert("transactions", { driverId: otherDriver, fuelAmountGhs: 999, interestGhs: 50, totalOwedGhs: 1049, issuedAt: "2026-12-20T12:00:00Z", dueAt: "2026-12-21T12:00:00Z", status: "pending", penaltyGhs: 0, issuedBy: owner });
  await ctx.db.insert("website_fuel_requests", { memberId: member, driverId: driver, branchId: branch, requestId: "test", amountGhs: 200, status: "pending", createdAt: Date.now(), token: "BBV-1234-5678-ABCD-EF01" });
  return { driver, otherDriver, member, branch, credit };
 }); return { t, ids, sessionToken, otherSession };
}
it("matches staff balance calculations, adjustments, penalties and due dates without counting settled credit as debt", async () => {
 const f=await fixture(), overview=await f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken});
 const tx=await f.t.run(ctx=>ctx.db.get("transactions",f.ids.credit));
 expect(overview).toMatchObject({ready:true,outstandingGhs:adjustedBalance(tx!,new Date(),.05).remaining,openCount:1,overdueCount:1,paidCount:1,repaymentsGhs:50,nextDueAt:"2026-12-28T12:00:00Z"});
 expect(JSON.stringify(overview)).not.toContain("PRIVATE");
});
it("paginates only the signed-in customer's credits, payments and requests and excludes staff notes", async()=>{
 const f=await fixture(), args={sessionToken:f.sessionToken,paginationOpts:{numItems:1,cursor:null}};
 const first=await f.t.query(api.websiteMembers.accountHistory,{...args,section:"credits"}); expect(first.page).toHaveLength(1); expect(first.isDone).toBe(false);
 const next=await f.t.query(api.websiteMembers.accountHistory,{...args,section:"credits",paginationOpts:{numItems:1,cursor:first.continueCursor}});expect(next.page).toHaveLength(1);expect(next.page[0].reference).not.toBe(first.page[0].reference);
 const payments=await f.t.query(api.websiteMembers.accountHistory,{...args,section:"payments"});expect(payments.page[0]).toMatchObject({kind:"payment",amountGhs:50,reference:"BBV-RECEIPT-1"});
 const requests=await f.t.query(api.websiteMembers.accountHistory,{...args,section:"requests"});expect(requests.page[0]).toMatchObject({kind:"request",token:"BBV-1234-5678-ABCD-EF01"});
 expect(JSON.stringify([first,next,payments,requests])).not.toContain("PRIVATE");
 await expect(f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken,driverId:f.ids.otherDriver} as never)).rejects.toThrow();
 const other=await f.t.query(api.websiteMembers.accountHistory,{...args,sessionToken:f.otherSession,section:"payments"});expect(other.page).toHaveLength(0);
});
it("blocks missing, expired and revoked sessions and unverified account history",async()=>{
 const f=await fixture(); await expect(f.t.query(api.websiteMembers.accountOverview,{sessionToken:"wrong"})).rejects.toThrow("sign in");
 await f.t.run(async ctx=>{const session=(await ctx.db.query("website_sessions").collect()).find(s=>s.memberId===f.ids.member)!;await ctx.db.patch("website_sessions",session._id,{revoked:true});});
 await expect(f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken})).rejects.toThrow("sign in");
 await f.t.run(async ctx=>{const session=(await ctx.db.query("website_sessions").collect()).find(s=>s.memberId===f.ids.member)!;await ctx.db.patch("website_sessions",session._id,{revoked:false});await ctx.db.patch("website_members",f.ids.member,{status:"pending"});});
 expect(await f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken})).toEqual({ready:false,status:"pending"});
 await expect(f.t.query(api.websiteMembers.accountHistory,{sessionToken:f.sessionToken,section:"credits",paginationOpts:{numItems:20,cursor:null}})).rejects.toThrow("verified");
 await f.t.run(async ctx=>{for(const s of await ctx.db.query("website_sessions").collect())await ctx.db.patch("website_sessions",s._id,{expiresAt:0});});
 await expect(f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken})).rejects.toThrow("sign in");
});
it("keeps inactive customers' debts visible but blocks mismatched customer links",async()=>{
 const f=await fixture();await f.t.run(ctx=>ctx.db.patch("drivers",f.ids.driver,{isActive:false}));expect(await f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken})).toMatchObject({ready:true,customer:{active:false}});
 await f.t.run(ctx=>ctx.db.patch("drivers",f.ids.driver,{phone:"0201111111"}));await expect(f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken})).rejects.toThrow("review");
 await expect(f.t.query(api.websiteMembers.accountHistory,{sessionToken:f.sessionToken,section:"requests",paginationOpts:{numItems:20,cursor:null}})).rejects.toThrow("review");
});
it("limits page size and performs no financial writes",async()=>{
 const f=await fixture();const before=await f.t.run(async ctx=>JSON.stringify([await ctx.db.query("transactions").collect(),await ctx.db.query("payments").collect()]));
 await f.t.query(api.websiteMembers.accountOverview,{sessionToken:f.sessionToken});
 await expect(f.t.query(api.websiteMembers.accountHistory,{sessionToken:f.sessionToken,section:"credits",paginationOpts:{numItems:51,cursor:null}})).rejects.toThrow("50");
 expect(await f.t.run(async ctx=>JSON.stringify([await ctx.db.query("transactions").collect(),await ctx.db.query("payments").collect()]))).toBe(before);
});
