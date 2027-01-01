import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";
afterEach(()=>vi.unstubAllEnvs());
async function fixture(){
 const t=convexTest(schema,modules);
 await t.run(async ctx=>{await ctx.db.insert("users",{role:"owner",tokenIdentifier:"owner"});await ctx.db.insert("users",{role:"staff",tokenIdentifier:"staff"});});
 return {t,owner:await asPasswordUser(t,"owner"),staff:await asPasswordUser(t,"staff")};
}
it("uses the approved default logo while preserving old stored logo and business settings",async()=>{
 const {t,owner}=await fixture();
 const old=await t.run(async ctx=>{const storageId=await ctx.storage.store(new Blob(["old"]));const id=await ctx.db.insert("app_settings",{key:"global",logoStorageId:storageId,interestRatePercent:10});return {id,storageId};});
 const result=await owner.query(api.appSettings.getAppSettings,{});
 expect(result.logoUrl).toBe("https://fuel.bestbrytventures.com/brand/bbv-logo-2027.png");
 expect(result.hasCustomLogo).toBe(false);expect(result.interestRatePercent).toBe(10);
 expect(await t.run(ctx=>ctx.db.get(old.id))).toMatchObject({logoStorageId:old.storageId,interestRatePercent:10});
});
it("keeps future owner uploads usable and restores the approved logo when removed",async()=>{
 const {t,owner}=await fixture();const storageId=await t.run(ctx=>ctx.storage.store(new Blob(["new"])));
 await owner.mutation(api.appSettings.saveLogoStorageId,{storageId});
 expect((await owner.query(api.appSettings.getAppSettings,{})).hasCustomLogo).toBe(true);
 await owner.mutation(api.appSettings.removeLogo,{});
 expect(await owner.query(api.appSettings.getAppSettings,{})).toMatchObject({hasCustomLogo:false,logoUrl:"https://fuel.bestbrytventures.com/brand/bbv-logo-2027.png"});
});
it("does not grant staff logo editing access",async()=>{
 const {t,staff}=await fixture();const storageId=await t.run(ctx=>ctx.storage.store(new Blob(["not allowed"])));
 await expect(staff.mutation(api.appSettings.saveLogoStorageId,{storageId})).rejects.toThrow("Only owners");
});
