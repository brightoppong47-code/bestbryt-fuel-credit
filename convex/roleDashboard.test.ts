import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";

beforeEach(()=>{vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-12-30T12:00:00.000Z"));});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
async function fixture(){
 const t=convexTest(schema,modules);
 const ids=await t.run(async ctx=>{
  const owner=await ctx.db.insert("users",{role:"owner",tokenIdentifier:"owner"});
  const a=await ctx.db.insert("branches",{name:"North",code:"NOR",isActive:true,nextSequence:1,createdBy:owner});
  const b=await ctx.db.insert("branches",{name:"East",code:"EAS",isActive:true,nextSequence:1,createdBy:owner});
  const c=await ctx.db.insert("branches",{name:"Private",code:"PRI",isActive:true,nextSequence:1,createdBy:owner});
  const staff=await ctx.db.insert("users",{role:"staff",tokenIdentifier:"staff",branchId:a,branchIds:[b]});
  await ctx.db.insert("users",{role:"branch_secretary",tokenIdentifier:"secretary",branchId:a});
  await ctx.db.insert("users",{role:"risk_manager",tokenIdentifier:"risk",branchIds:[a,b]});
  await ctx.db.insert("users",{role:"risk_manager",tokenIdentifier:"emptyRisk",branchId:a,branchIds:[]});
  await ctx.db.insert("users",{role:"staff",tokenIdentifier:"unassigned",branchIds:[b]});
  await ctx.db.insert("users",{role:"financial_officer",tokenIdentifier:"finance"});
  await ctx.db.insert("users",{role:"staff",tokenIdentifier:"disabled",branchId:a,accountDisabled:true});
  const driver=async(name:string,branchId:typeof a,isActive:boolean,registeredBy=owner)=>ctx.db.insert("drivers",{fullName:name,phone:"000",address:"Test",vehicleType:"Taxi",vehiclePlate:name,gpsLatitude:0,gpsLongitude:0,branchId,accountNumber:name,sequenceNumber:1,isActive,registeredBy});
  const a1=await driver("North active",a,true),a2=await driver("North inactive",a,false,staff),clear=await driver("North clear",a,true,staff);
  const b1=await driver("East customer",b,true),c1=await driver("Private customer",c,true);
  const tx=async(driverId:typeof a1,amount:number,dueAt:string,paid=0,status:"pending"|"paid"|"overdue"="pending",issuedAt="2026-12-20T10:00:00.000Z")=>ctx.db.insert("transactions",{driverId,fuelAmountGhs:amount,interestGhs:0,totalOwedGhs:amount,penaltyGhs:0,issuedAt,dueAt,status,amountPaidGhs:paid,issuedBy:owner});
  const old=await tx(a1,100,"2026-12-29T12:00:00.000Z");
  await tx(a1,50,"2027-01-01T12:00:00.000Z");
  await tx(a2,40,"2026-12-30T18:00:00.000Z");
  await tx(clear,100,"2026-12-29T12:00:00.000Z",100);
  const other=await tx(b1,200,"2026-12-29T12:00:00.000Z");
  await tx(c1,900,"2026-12-29T12:00:00.000Z");
  for(let i=0;i<205;i++)await tx(a1,1,"2026-12-31T10:00:00.000Z",1,"paid","2026-12-30T10:00:00.000Z");
  await ctx.db.insert("payments",{transactionId:old,driverId:a1,amountGhs:10,recordedAt:"2026-12-30T11:00:00.000Z",recordedBy:staff});
  await ctx.db.insert("payments",{transactionId:other,driverId:b1,amountGhs:20,recordedAt:"2026-12-30T11:00:00.000Z",recordedBy:owner});
  await ctx.db.insert("payments",{transactionId:other,driverId:a1,amountGhs:999,recordedAt:"2026-12-30T11:00:00.000Z",recordedBy:owner});
  return {owner,staff,a,b,c,a1,a2,clear};
 });
 return {t,ids,as:(token:string)=>asPasswordUser(t,token)};
}
it.each(["staff","secretary"])("scopes %s to one branch and counts distinct owing customers including inactive customers",async role=>{
 const {as,ids}=await fixture();const user=await as(role);
 const data=await user.query(api.transactions.getRoleDashboard,{});
 expect(data.branches.map(b=>b._id)).toEqual([ids.a]);
 expect(data.customers).toMatchObject({total:3,active:2,inactive:1,owing:2,overdue:1,dueToday:1});
 expect(data.balances.openCredits).toBe(3);
 expect(data.attention.map(c=>c.driverId).sort()).toEqual([ids.a1,ids.a2].sort());
 expect(data.attention[0].driverId).toBe(ids.a1);
 expect(data.today).toEqual({creditsCount:205,creditsGhs:205,repaymentsCount:1,repaymentsGhs:10});
 await expect(user.query(api.transactions.getRoleDashboard,{branchId:ids.b})).rejects.toThrow("Branch access denied");
});
it("shows personal registration counts only inside the permitted and selected branch",async()=>{
 const {as,ids}=await fixture();
 const data=await (await as("staff")).query(api.transactions.getRoleDashboard,{});
 expect(data.personalCustomers).toEqual({total:2,active:1,inactive:1});
 const owner=await as("owner");const east=await owner.query(api.transactions.getRoleDashboard,{branchId:ids.b});
 expect(east.customers.total).toBe(1);expect(east.personalCustomers.total).toBe(1);
 expect(east.scopeLabel).toBe("East");expect(east.attention).toHaveLength(1);
});
it("restricts a risk manager to assigned branches and refuses a forged third branch",async()=>{
 const {as,ids}=await fixture();const risk=await as("risk");
 const data=await risk.query(api.transactions.getRoleDashboard,{});
 expect(data.customers.total).toBe(4);expect(data.customers.owing).toBe(3);
 expect(data.branches.map(b=>b._id).sort()).toEqual([ids.a,ids.b].sort());
 expect(data.attention.some(c=>c.name==="Private customer")).toBe(false);
 await expect(risk.query(api.transactions.getRoleDashboard,{branchId:ids.c})).rejects.toThrow("Branch access denied");
});
it.each(["emptyRisk","unassigned"])("returns no customer data for %s instead of all branches",async role=>{
 const {as}=await fixture();const data=await (await as(role)).query(api.transactions.getRoleDashboard,{});
 expect(data.hasScope).toBe(false);expect(data.branches).toEqual([]);
 expect(data.customers.total).toBe(0);expect(data.balances.outstandingGhs).toBe(0);expect(data.attention).toEqual([]);
});
it.each(["owner","finance"])("allows %s the existing all-branch scope and a branch filter",async role=>{
 const {as,ids}=await fixture();const user=await as(role);
 expect((await user.query(api.transactions.getRoleDashboard,{})).customers.total).toBe(5);
 const filtered=await user.query(api.transactions.getRoleDashboard,{branchId:ids.b});
 expect(filtered.customers.total).toBe(1);expect(filtered.today.repaymentsGhs).toBe(20);
});
it("rejects anonymous, disabled and expired accounts without modifying business records",async()=>{
 const {t,as}=await fixture();
 await expect(t.query(api.transactions.getRoleDashboard,{})).rejects.toThrow();
 await expect((await as("disabled")).query(api.transactions.getRoleDashboard,{})).rejects.toThrow();
 const user=await as("staff");
 const before=await t.run(ctx=>ctx.db.query("transactions").collect());
 await user.query(api.transactions.getRoleDashboard,{});
 expect(await t.run(ctx=>ctx.db.query("transactions").collect())).toEqual(before);
 vi.setSystemTime(new Date("2026-12-30T14:00:00.000Z"));
 await expect(user.query(api.transactions.getRoleDashboard,{})).rejects.toThrow();
});
