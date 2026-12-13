import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { decodeJwt, exportJWK, exportPKCS8, generateKeyPair } from "jose";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { asPasswordUser } from "./testAuth.helper";

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(pair.privateKey));
  vi.stubEnv("JWKS", JSON.stringify({ keys: [await exportJWK(pair.publicKey)] }));
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
}, 20_000);
afterAll(() => vi.unstubAllEnvs());

it("rejects an issued browser identity and refresh token after an administrator password reset", async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", { role: "owner", tokenIdentifier: "test|owner", email: "owner@example.test" });
    const branchId = await ctx.db.insert("branches", { name: "Test", code: "T", isActive: true, nextSequence: 1, createdBy: owner });
    return { branchId };
  });
  const admin = await asPasswordUser(t, "test|owner");
  const email = "replay@example.test";
  const oldPassword = "Local-test-password-928!";
  const newPassword = "Local-test-password-937!";
  await admin.action(api.accountAdmin.createUser, { email, name: "Replay Test", password: oldPassword, role: "staff", branchId: ids.branchId });
  const user = await t.run(ctx => ctx.db.query("users").withIndex("email", q => q.eq("email", email)).unique());
  if (!user) throw new Error("Missing test user");
  const login = await t.action(api.auth.signIn, { provider: "password", params: { flow: "signIn", email, password: oldPassword } });
  if (!login.tokens) throw new Error("Missing test tokens");
  const claims = decodeJwt(login.tokens.token);
  if (typeof claims.sub !== "string" || typeof claims.iss !== "string") throw new Error("Missing test claims");
  const oldBrowser = t.withIdentity({ issuer: claims.iss, subject: claims.sub });
  expect((await oldBrowser.query(api.users.getCurrentUserData, {}))?._id).toBe(user._id);
  await admin.action(api.staffPasswordReset.resetPassword, { userId: user._id, newPassword, reason: "Replay test" });
  expect(await oldBrowser.query(api.users.getCurrentUserData, {})).toBeNull();
  const replay = await t.action(api.auth.signIn, { refreshToken: login.tokens.refreshToken }).catch(() => null);
  expect(Boolean(replay?.tokens)).toBe(false);
  await expect(t.action(api.auth.signIn, { provider: "password", params: { flow: "signIn", email, password: oldPassword } })).rejects.toThrow();
  const replacement = await t.action(api.auth.signIn, { provider: "password", params: { flow: "signIn", email, password: newPassword } });
  expect(replacement.tokens?.token).toBeTruthy();
}, 20_000);
