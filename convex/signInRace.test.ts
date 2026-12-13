import { expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { exportJWK, exportPKCS8, generateKeyPair } from "jose";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { asPasswordUser } from "./testAuth.helper";
const gate = vi.hoisted(() => ({ enabled: false, entered: () => {}, release: Promise.resolve() }));
vi.mock("@convex-dev/auth/server", async importOriginal => {
  const original = await importOriginal<typeof import("@convex-dev/auth/server")>();
  return { ...original, retrieveAccount: async (...args: Parameters<typeof original.retrieveAccount>) => {
    const result = await original.retrieveAccount(...args);
    if (gate.enabled && args[1].account.secret) { gate.enabled = false; gate.entered(); await gate.release; }
    return result;
  }};
});
it.each(["password reset", "email change", "suspend and reactivate"] as const)("rejects a stale sign-in after %s between verification and session creation", async change => {
  const pair=await generateKeyPair("RS256", {extractable:true});
  vi.stubEnv("JWT_PRIVATE_KEY",await exportPKCS8(pair.privateKey)); vi.stubEnv("JWKS",JSON.stringify({keys:[await exportJWK(pair.publicKey)]})); vi.stubEnv("CONVEX_SITE_URL","https://example.convex.site");
  const t=convexTest(schema,modules);
  const branchId=await t.run(async ctx=>{const o=await ctx.db.insert("users",{role:"owner",tokenIdentifier:"test|owner"});return ctx.db.insert("branches",{name:"Test",code:"T",isActive:true,nextSequence:1,createdBy:o});});
  const admin=await asPasswordUser(t,"test|owner"), email="race@example.test", oldPassword="Old-local-password-123!", newPassword="New-local-password-456!";
  const {userId}=await admin.action(api.accountAdmin.createUser,{email,name:"Race",password:oldPassword,role:"staff",branchId});
  let release!:()=>void, entered!:()=>void;
  gate.release=new Promise<void>(r=>{release=r;}); const atBoundary=new Promise<void>(r=>{entered=r;}); gate.entered=entered; gate.enabled=true;
  const pending=t.action(api.auth.signIn,{provider:"password",params:{email,password:oldPassword,flow:"signIn"}}).catch(()=>null);
  await atBoundary;
  const targetId = userId as import("./_generated/dataModel").Id<"users">;
  if (change === "password reset") await admin.action(api.staffPasswordReset.resetPassword,{userId:targetId,newPassword,reason:"Race test"});
  else if (change === "email change") await admin.mutation(api.staffCredentials.changeEmail,{userId:targetId,newEmail:"updated@example.test",reason:"Race test",emailConfirmed:true});
  else {
    await admin.mutation(api.accountAdmin.setAccountStatus,{userId:targetId,disabled:true,reason:"Race test"});
    await admin.mutation(api.accountAdmin.setAccountStatus,{userId:targetId,disabled:false,reason:"Race test"});
  }
  release();
  const result=await pending;
  expect(Boolean(result?.tokens)).toBe(false);
  vi.unstubAllEnvs();
});
