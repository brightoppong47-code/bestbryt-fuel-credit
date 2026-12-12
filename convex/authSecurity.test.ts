
import { it, expect, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import {
  asPasswordUser,
  configureTestAuth,
  TEST_AUTH_ISSUER,
} from "./testAuth.helper";

afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  configureTestAuth();

  const t = convexTest(schema, modules);

  const ownerId = await t.run(async ctx => {
    return await ctx.db.insert("users", {
      role: "owner",
      name: "Test Administrator",
      email: "admin@example.com",
      tokenIdentifier: "legacy|admin",
      loginMethod: "password",
    });
  });

  return { t, ownerId };
}

it("rejects legacy token identities", async () => {
  const { t } = await fixture();

  const legacy = t.withIdentity({
    issuer: "https://legacy.example.com",
    tokenIdentifier: "legacy|admin",
  });

  expect(
    await legacy.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeNull();

  await expect(
    legacy.query(api.users.listStaff, {})
  ).rejects.toThrow();
});

it("rejects identities from an incorrect issuer", async () => {
  const { t, ownerId } = await fixture();

  const wrongIssuer = t.withIdentity({
    issuer: "https://invalid.example.com",
    subject: `${ownerId}|invalid-session`,
  });

  expect(
    await wrongIssuer.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeNull();
});

it("rejects malformed Convex identities", async () => {
  const { t } = await fixture();

  const invalid = t.withIdentity({
    issuer: TEST_AUTH_ISSUER,
    subject: "invalid-user|invalid-session",
  });

  expect(
    await invalid.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeNull();
});

it("accepts valid Convex administrator identities", async () => {
  const { t, ownerId } = await fixture();

  const admin = await asPasswordUser(
    t,
    "legacy|admin"
  );

  const user = await admin.query(
    api.users.getCurrentUserData,
    {}
  );

  expect(user?._id).toBe(ownerId);
  expect(user?.role).toBe("owner");
});

it("legacy identities cannot create new users", async () => {
  const { t } = await fixture();

  const legacy = t.withIdentity({
    issuer: "https://legacy.example.com",
    tokenIdentifier: "legacy|unknown",
    email: "unknown@example.com",
  });

  expect(
    await legacy.mutation(
      api.users.updateCurrentUser,
      {}
    )
  ).toBeNull();

  const users = await t.run(async ctx =>
    ctx.db.query("users").collect()
  );

  expect(users).toHaveLength(1);
});
