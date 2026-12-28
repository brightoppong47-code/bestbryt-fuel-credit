
import { it, expect, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api, internal } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";

afterEach(() => vi.unstubAllEnvs());

it("limits recovery requests per user and reopens the hourly window", async () => {
  const { t, ids } = await fixture();
  const initial = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(initial);
  const args = { userId: ids.staff, accountId: ids.account, email: "staff@example.com" };
  const claim = () => t.mutation(internal.passwordRecovery.claimRecoveryRequest, args);
  try {
    expect(await claim()).toBe(true);
    expect(await claim()).toBe(false);
    for (let n = 1; n < 5; n++) {
      clock.mockReturnValue(initial + n * 60_000);
      expect(await claim()).toBe(true);
    }
    clock.mockReturnValue(initial + 5 * 60_000);
    expect(await claim()).toBe(false);
    clock.mockReturnValue(initial + 60 * 60_000);
    expect(await claim()).toBe(true);
  } finally { clock.mockRestore(); }
});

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
      credentialsUpdatedAt: 100,
    });

    const account = await ctx.db.insert(
      "authAccounts",
      {
        userId: staff,
        provider: "password",
        providerAccountId: "staff@example.com",
        secret: "original-test-hash",
      }
    );

    const expirationTime = Date.now() + 3600000;

    const oldSession = await ctx.db.insert(
      "authSessions",
      {
        userId: staff,
        expirationTime,
      }
    );

    const recoverySession = await ctx.db.insert(
      "authSessions",
      {
        userId: staff,
        expirationTime,
      }
    );

    const oldToken = await ctx.db.insert(
      "authRefreshTokens",
      {
        sessionId: oldSession,
        expirationTime,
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

    return {
      owner,
      branchId,
      staff,
      account,
      oldSession,
      recoverySession,
      oldToken,
      recoveryCode,
    };
  });

  const admin = await asPasswordUser(
    t,
    "test|admin"
  );

  const args = {
    userId: ids.staff,
    accountId: ids.account,
    sessionId: ids.recoverySession,
    expectedEmail: "staff@example.com",
    expectedCredentialsUpdatedAt: 100,
    passwordHash: "replacement-test-hash",
  };

  const recover = () =>
    t.mutation(
      internal.passwordRecovery.completeRecovery,
      args
    );

  return { t, admin, ids, args, recover };
}

// TEST 1: Successful password recovery.

it("completes valid password recovery atomically", async () => {
  const { t, ids, recover } = await fixture();

  const result = await recover();

  expect(result.success).toBe(true);

  const records = await t.run(async ctx => ({
    account: await ctx.db.get(ids.account),
    user: await ctx.db.get(ids.staff),
    recoverySession: await ctx.db.get(
      ids.recoverySession
    ),
  }));

  expect(records.account?.secret)
    .toBe("replacement-test-hash");

  expect(records.user?.credentialsUpdatedAt)
    .toBeGreaterThan(100);

  expect(records.recoverySession).toBeTruthy();
});

// TEST 2: Revoke previous credentials.

it("removes old sessions tokens and recovery codes", async () => {
  const { t, ids, recover } = await fixture();

  await recover();

  const records = await t.run(async ctx => ({
    oldSession: await ctx.db.get(ids.oldSession),
    oldToken: await ctx.db.get(ids.oldToken),
    code: await ctx.db.get(ids.recoveryCode),
    recoverySession: await ctx.db.get(
      ids.recoverySession
    ),
  }));

  expect(records.oldSession).toBeNull();
  expect(records.oldToken).toBeNull();
  expect(records.code).toBeNull();
  expect(records.recoverySession).toBeTruthy();
});

// TEST 3: Preserve staff identity and permissions.

it("preserves staff identity role and branch", async () => {
  const { t, ids, recover } = await fixture();

  await recover();

  const user = await t.run(
    async ctx => await ctx.db.get(ids.staff)
  );

  expect(user?._id).toBe(ids.staff);
  expect(user?.role).toBe("staff");
  expect(user?.branchId).toBe(ids.branchId);
  expect(user?.email).toBe("staff@example.com");
});

// TEST 4: Reject repeated recovery.

it("rejects reuse of an outdated credential version", async () => {
  const { recover } = await fixture();

  await recover();

  await expect(recover()).rejects.toThrow();
});

// TEST 5: Administrator password reset takes priority.

it("rejects stale recovery after administrator password reset", async () => {
  const { t, admin, ids, recover } = await fixture();

  await admin.action(
    api.staffPasswordReset.resetPassword,
    {
      userId: ids.staff,
      newPassword: "Admin-test-password-928!",
      reason: "Concurrent recovery test",
    }
  );

  await expect(recover()).rejects.toThrow();

  const account = await t.run(
    async ctx => await ctx.db.get(ids.account)
  );

  expect(account?.secret).toBeTruthy();

  expect(account?.secret)
    .not.toBe("replacement-test-hash");
});

// TEST 6: Email change invalidates recovery.

it("rejects recovery after staff email changes", async () => {
  const { admin, ids, recover } = await fixture();

  await admin.mutation(
    api.staffCredentials.changeEmail,
    {
      userId: ids.staff,
      newEmail: "corrected@example.com",
      reason: "Concurrent email change test",
      emailConfirmed: true,
    }
  );

  await expect(recover()).rejects.toThrow();
});

// TEST 7: Suspended accounts cannot recover.

it("rejects recovery for suspended staff", async () => {
  const { admin, ids, recover } = await fixture();

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: ids.staff,
      disabled: true,
      reason: "Suspension recovery test",
    }
  );

  await expect(recover()).rejects.toThrow();
});

// TEST 8: Reactivation cannot restore old recovery.

it("rejects stale recovery after reactivation", async () => {
  const { admin, ids, recover } = await fixture();

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: ids.staff,
      disabled: true,
      reason: "Temporary suspension",
    }
  );

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: ids.staff,
      disabled: false,
      reason: "Account reactivated",
    }
  );

  await expect(recover()).rejects.toThrow();
});

// TEST 9: Expired recovery sessions are rejected.

it("rejects expired recovery sessions", async () => {
  const { t, ids, recover } = await fixture();

  await t.run(async ctx => {
    await ctx.db.patch(ids.recoverySession, {
      expirationTime: Date.now() - 1000,
    });
  });

  await expect(recover()).rejects.toThrow();
});

// TEST 10: Deleted recovery sessions are rejected.

it("rejects revoked recovery sessions", async () => {
  const { t, ids, recover } = await fixture();

  await t.run(async ctx => {
    await ctx.db.delete(ids.recoverySession);
  });

  await expect(recover()).rejects.toThrow();
});

// TEST 11: Reject another user's session.

it("rejects recovery using another user's session", async () => {
  const { t, ids, args } = await fixture();

  const foreignSession = await t.run(
    async ctx => {
      return await ctx.db.insert("authSessions", {
        userId: ids.owner,
        expirationTime: Date.now() + 3600000,
      });
    }
  );

  await expect(
    t.mutation(
      internal.passwordRecovery.completeRecovery,
      {
        ...args,
        sessionId: foreignSession,
      }
    )
  ).rejects.toThrow();
});
