import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { exportJWK, exportPKCS8, generateKeyPair } from "jose";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { asPasswordUser } from "./testAuth.helper";

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  vi.stubEnv("JWT_PRIVATE_KEY", await exportPKCS8(pair.privateKey));
  vi.stubEnv("JWKS", JSON.stringify({ keys: [await exportJWK(pair.publicKey)] }));
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
  vi.stubEnv("SITE_URL", "https://example.test");
  vi.stubEnv("RESEND_API_KEY", "local-test-only");
});
afterAll(() => vi.unstubAllEnvs());

it("sends a recovery code, rejects a wrong code, resets the password, and rejects replay", async () => {
  let code = "";
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    code = String(body.text).match(/is: ([^\s\\]+)/)?.[1] ?? "";
    return new Response("{}", { status: 200 });
  });
  try {
    const t = convexTest(schema, modules);
    const branchId = await t.run(async ctx => {
      const owner = await ctx.db.insert("users", { role: "owner", tokenIdentifier: "test|owner", email: "owner@example.test" });
      return ctx.db.insert("branches", { name: "Test", code: "T", isActive: true, nextSequence: 1, createdBy: owner });
    });
    const admin = await asPasswordUser(t, "test|owner");
    const email = "recovery@example.test", oldPassword = "Old-local-password-928!", newPassword = "New-local-password-937!";
    await admin.action(api.accountAdmin.createUser, { email, password: oldPassword, name: "Test", role: "staff", branchId });
    const old = await t.action(api.auth.signIn, { provider: "password", params: { email, password: oldPassword, flow: "signIn" } });
    const unknown = await t.action(api.auth.signIn, { provider: "password", params: { email: "unknown@example.test", flow: "reset" } });
    expect(code).toBe("");
    const requested = await t.action(api.auth.signIn, { provider: "password", params: { email, flow: "reset" } });
    expect(unknown).toEqual(requested);
    expect(code).not.toBe("");
    const throttled = await t.action(api.auth.signIn, { provider: "password", params: { email, flow: "reset" } });
    expect(throttled).toEqual(requested);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const verify = (value: string) => t.action(api.auth.signIn, { provider: "password", params: { email, code: value, newPassword, flow: "reset-verification" } });
    await expect(verify("invalid-code")).rejects.toThrow();
    const recovered = await verify(code);
    expect(recovered.tokens?.token).toBeTruthy();
    await expect(verify(code)).rejects.toThrow();
    const replay = await t.action(api.auth.signIn, { refreshToken: old.tokens!.refreshToken }).catch(() => null);
    expect(Boolean(replay?.tokens)).toBe(false);
    await expect(t.action(api.auth.signIn, { provider: "password", params: { email, password: oldPassword, flow: "signIn" } })).rejects.toThrow();
    const login = await t.action(api.auth.signIn, { provider: "password", params: { email, password: newPassword, flow: "signIn" } });
    expect(login.tokens?.token).toBeTruthy();
  } finally { fetchMock.mockRestore(); }
});
