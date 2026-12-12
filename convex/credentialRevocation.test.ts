
import { it, expect, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";

afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  const t = convexTest(schema, modules);

  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", {
      role: "owner",
      name: "Test Administrator",
      email: "admin@example.com",
      tokenIdentifier: "test|admin",
    });

    const branchId = await ctx.db.insert("branches", {
      name: "Test Branch",
      code: "TB",
      isActive: true,
      nextSequence: 1,
      createdBy: owner,
    });

    const staff = await ctx.db.insert("users", {
      role: "staff",
      name: "Test Staff",
      email: "staff@example.com",
      tokenIdentifier: "test|staff",
      loginMethod: "password",
      branchId,
    });

    const account = await ctx.db.insert(
      "authAccounts",
      {
        userId: staff,
        provider: "password",
        providerAccountId: "staff@example.com",
        secret: "test-placeholder-hash",
      }
    );

    const expirationTime =
      Date.now() + 3600000;

    const session = await ctx.db.insert(
      "authSessions",
      {
        userId: staff,
        expirationTime,
      }
    );

    const refreshToken = await ctx.db.insert(
      "authRefreshTokens",
      {
        sessionId: session,
        expirationTime,
      }
    );

    const childToken = await ctx.db.insert(
      "authRefreshTokens",
      {
        sessionId: session,
        expirationTime,
        parentRefreshTokenId: refreshToken,
      }
    );

    const recoveryCode = await ctx.db.insert(
      "authVerificationCodes",
      {
        accountId: account,
        provider: "resend-password-reset",
        code: "test-recovery-code",
        expirationTime,
      }
    );

    const ownerSession = await ctx.db.insert(
      "authSessions",
      {
        userId: owner,
        expirationTime,
      }
    );

    const ownerToken = await ctx.db.insert(
      "authRefreshTokens",
      {
        sessionId: ownerSession,
        expirationTime,
      }
    );

    return {
      owner,
      staff,
      branchId,
      account,
      session,
      refreshToken,
      childToken,
      recoveryCode,
      ownerSession,
      ownerToken,
    };
  });

  const admin = await asPasswordUser(
    t,
    "test|admin"
  );

  return { t, admin, ids };
}

it("revokes staff sessions, refresh tokens and recovery codes when disabled", async () => {
  const { t, admin, ids } = await fixture();

  const result = await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: ids.staff,
      disabled: true,
      reason: "Credential revocation test",
    }
  );

  expect(result).toMatchObject({
    success: true,
    changed: true,
    revokedSessions: 1,
    revokedTokens: 2,
    revokedCodes: 1,
  });

  const records = await t.run(async ctx => ({
    session: await ctx.db.get(ids.session),
    token: await ctx.db.get(ids.refreshToken),
    child: await ctx.db.get(ids.childToken),
    code: await ctx.db.get(ids.recoveryCode),
    user: await ctx.db.get(ids.staff),
    account: await ctx.db.get(ids.account),
  }));

  expect(records.session).toBeNull();
  expect(records.token).toBeNull();
  expect(records.child).toBeNull();
  expect(records.code).toBeNull();

  expect(records.user?.accountDisabled).toBe(true);
  expect(records.user?.branchId).toBe(ids.branchId);
  expect(records.account).toBeTruthy();
});

it("revokes credentials when the staff login email changes", async () => {
  const { t, admin, ids } = await fixture();

  const result = await admin.mutation(
    api.staffCredentials.changeEmail,
    {
      userId: ids.staff,
      newEmail: "corrected@example.com",
      reason: "Correct staff login email",
      emailConfirmed: true,
    }
  );

  expect(result).toMatchObject({
    success: true,
    changed: true,
    revokedSessions: 1,
    revokedTokens: 2,
    revokedCodes: 1,
  });

  const records = await t.run(async ctx => ({
    session: await ctx.db.get(ids.session),
    token: await ctx.db.get(ids.refreshToken),
    child: await ctx.db.get(ids.childToken),
    code: await ctx.db.get(ids.recoveryCode),
    account: await ctx.db.get(ids.account),
    user: await ctx.db.get(ids.staff),
  }));

  expect(records.session).toBeNull();
  expect(records.token).toBeNull();
  expect(records.child).toBeNull();
  expect(records.code).toBeNull();

  expect(records.account?.providerAccountId)
    .toBe("corrected@example.com");

  expect(records.user?._id).toBe(ids.staff);
  expect(records.user?.branchId).toBe(ids.branchId);
});

it("does not revoke another user's authentication credentials", async () => {
  const { t, admin, ids } = await fixture();

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: ids.staff,
      disabled: true,
      reason: "Account isolation test",
    }
  );

  const records = await t.run(async ctx => ({
    ownerSession: await ctx.db.get(
      ids.ownerSession
    ),
    ownerToken: await ctx.db.get(
      ids.ownerToken
    ),
    staffSession: await ctx.db.get(
      ids.session
    ),
  }));

  expect(records.ownerSession).toBeTruthy();
  expect(records.ownerToken).toBeTruthy();
  expect(records.staffSession).toBeNull();

  const currentAdmin = await admin.query(
    api.users.getCurrentUserData,
    {}
  );

  expect(currentAdmin?._id).toBe(ids.owner);
  expect(currentAdmin?.role).toBe("owner");
});

it("revokes refresh tokens and recovery codes during administrator password reset", async () => {
  const { t, admin, ids } = await fixture();

  const result = await admin.action(
    api.staffPasswordReset.resetPassword,
    {
      userId: ids.staff,
      newPassword: "Replacement-test-password-928!",
      reason: "Password reset revocation test",
    }
  );

  expect(result).toMatchObject({
    success: true,
    revokedSessions: 1,
    revokedTokens: 2,
    revokedCodes: 1,
  });

  const records = await t.run(async ctx => ({
    session: await ctx.db.get(ids.session),
    token: await ctx.db.get(ids.refreshToken),
    child: await ctx.db.get(ids.childToken),
    code: await ctx.db.get(ids.recoveryCode),
    account: await ctx.db.get(ids.account),
    user: await ctx.db.get(ids.staff),
    ownerToken: await ctx.db.get(ids.ownerToken),
  }));

  expect(records.session).toBeNull();
  expect(records.token).toBeNull();
  expect(records.child).toBeNull();
  expect(records.code).toBeNull();

  expect(records.account?.secret).toBeTruthy();
  expect(records.account?.secret)
    .not.toBe("test-placeholder-hash");

  expect(records.user?._id).toBe(ids.staff);
  expect(records.user?.branchId).toBe(ids.branchId);
  expect(records.ownerToken).toBeTruthy();
});
