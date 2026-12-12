
import { it, expect, beforeAll, afterAll, vi } from "vitest";
import { convexTest } from "convex-test";
import { generateKeyPair, exportJWK, exportPKCS8 } from "jose";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", {
    extractable: true,
  });

  vi.stubEnv(
    "JWT_PRIVATE_KEY",
    await exportPKCS8(pair.privateKey)
  );

  vi.stubEnv(
    "JWKS",
    JSON.stringify({
      keys: [await exportJWK(pair.publicKey)],
    })
  );

  vi.stubEnv(
    "CONVEX_SITE_URL",
    "https://example.convex.site"
  );
});

afterAll(() => vi.unstubAllEnvs());

async function fixture() {
  const t = convexTest(schema, modules);

  const ids = await t.run(async ctx => {
    const owner = await ctx.db.insert("users", {
      role: "owner",
      tokenIdentifier: "test|admin",
      email: "admin@example.com",
    });

    const branchId = await ctx.db.insert("branches", {
      name: "Test Branch",
      code: "TB",
      isActive: true,
      nextSequence: 1,
      createdBy: owner,
    });

    return { owner, branchId };
  });

  const admin = await asPasswordUser(
    t,
    "test|admin"
  );

  const email = "staff@example.com";
  const password = "Test-only-password-928!";

  await admin.action(
    api.accountAdmin.createUser,
    {
      email,
      password,
      name: "Test Staff",
      role: "staff",
      branchId: ids.branchId,
    }
  );

  const user = await t.run(ctx =>
    ctx.db
      .query("users")
      .withIndex("email", q =>
        q.eq("email", email)
      )
      .unique()
  );

  if (!user) {
    throw new Error("Test staff not created");
  }

  const staff = await asPasswordUser(
    t,
    user.tokenIdentifier
  );

  return {
    t,
    admin,
    staff,
    user,
    ids,
    email,
    password,
  };
}

it("blocks disabled staff and revokes existing sessions", async () => {
  const {
    t,
    admin,
    staff,
    user,
    email,
    password,
  } = await fixture();

  expect(
    await staff.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeTruthy();

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: user._id,
      disabled: true,
      reason: "Security test",
    }
  );

  expect(
    await staff.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeNull();

  const sessions = await t.run(ctx =>
    ctx.db
      .query("authSessions")
      .withIndex("userId", q =>
        q.eq("userId", user._id)
      )
      .collect()
  );

  expect(sessions).toHaveLength(0);

  await expect(
    t.action(api.auth.signIn, {
      provider: "password",
      params: {
        email,
        password,
        flow: "signIn",
      },
    })
  ).rejects.toThrow("account unavailable");
});

it("blocks password recovery for disabled accounts", async () => {
  const {
    t,
    admin,
    user,
    email,
  } = await fixture();

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: user._id,
      disabled: true,
      reason: "Recovery security test",
    }
  );

  await expect(
    t.action(api.auth.signIn, {
      provider: "password",
      params: {
        email,
        flow: "reset",
      },
    })
  ).rejects.toThrow("Password recovery is unavailable");

  await expect(
    t.action(api.auth.signIn, {
      provider: "password",
      params: {
        email,
        flow: "reset-verification",
        code: "123456",
        newPassword: "New-test-password-928!",
      },
    })
  ).rejects.toThrow("Password recovery is unavailable");
});

it("reactivates staff without restoring old sessions", async () => {
  const {
    t,
    admin,
    staff,
    user,
    email,
    password,
  } = await fixture();

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: user._id,
      disabled: true,
      reason: "Temporary suspension",
    }
  );

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: user._id,
      disabled: false,
      reason: "Staff reinstated",
    }
  );

  expect(
    await staff.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeNull();

  const signed = await t.action(
    api.auth.signIn,
    {
      provider: "password",
      params: {
        email,
        password,
        flow: "signIn",
      },
    }
  );

  expect(signed.tokens?.token).toBeTruthy();

  const updated = await t.run(ctx =>
    ctx.db.get(user._id)
  );

  expect(updated?._id).toBe(user._id);
  expect(updated?.role).toBe(user.role);
  expect(updated?.branchId).toBe(user.branchId);
  expect(updated?.accountDisabled).toBe(false);
});

it("prevents staff from disabling accounts", async () => {
  const {
    staff,
    user,
  } = await fixture();

  await expect(
    staff.mutation(
      api.accountAdmin.setAccountStatus,
      {
        userId: user._id,
        disabled: true,
        reason: "Unauthorized attempt",
      }
    )
  ).rejects.toThrow();
});

it("protects the administrator from account suspension", async () => {
  const {
    admin,
    ids,
  } = await fixture();

  await expect(
    admin.mutation(
      api.accountAdmin.setAccountStatus,
      {
        userId: ids.owner,
        disabled: true,
        reason: "Invalid suspension",
      }
    )
  ).rejects.toThrow(
    "Administrator accounts cannot be suspended"
  );
});

it("changes staff login email while preserving identity and permissions", async () => {
  const {
    t,
    admin,
    staff,
    user,
    email,
    password,
  } = await fixture();

  const newEmail = "corrected@example.com";

  await admin.mutation(
    api.staffCredentials.changeEmail,
    {
      userId: user._id,
      newEmail,
      reason: "Correct staff email",
      emailConfirmed: true,
    }
  );

  const updated = await t.run(ctx =>
    ctx.db.get(user._id)
  );

  expect(updated?._id).toBe(user._id);
  expect(updated?.email).toBe(newEmail);
  expect(updated?.role).toBe(user.role);
  expect(updated?.branchId).toBe(user.branchId);

  expect(
    await staff.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeNull();

  await expect(
    t.action(api.auth.signIn, {
      provider: "password",
      params: {
        email,
        password,
        flow: "signIn",
      },
    })
  ).rejects.toThrow();

  const signed = await t.action(
    api.auth.signIn,
    {
      provider: "password",
      params: {
        email: newEmail,
        password,
        flow: "signIn",
      },
    }
  );

  expect(signed.tokens?.token).toBeTruthy();
});

it("rejects duplicate and unconfirmed email changes", async () => {
  const {
    admin,
    user,
  } = await fixture();

  await expect(
    admin.mutation(
      api.staffCredentials.changeEmail,
      {
        userId: user._id,
        newEmail: "admin@example.com",
        reason: "Duplicate email test",
        emailConfirmed: true,
      }
    )
  ).rejects.toThrow(
    "This email belongs to another user"
  );

  await expect(
    admin.mutation(
      api.staffCredentials.changeEmail,
      {
        userId: user._id,
        newEmail: "another@example.com",
        reason: "Unconfirmed email test",
        emailConfirmed: false,
      }
    )
  ).rejects.toThrow(
    "Confirm that the new email belongs"
  );
});

it("records administrator account management activities", async () => {
  const {
    admin,
    user,
    ids,
  } = await fixture();

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: user._id,
      disabled: true,
      reason: "Audit test suspension",
    }
  );

  await admin.mutation(
    api.accountAdmin.setAccountStatus,
    {
      userId: user._id,
      disabled: false,
      reason: "Audit test reactivation",
    }
  );

  const logs = await admin.query(
    api.accountAdmin.listAccountLogs,
    {
      userId: user._id,
    }
  );

  expect(logs).toHaveLength(2);

  expect(
    logs.map(log => log.action)
  ).toContain("account_disabled");

  expect(
    logs.map(log => log.action)
  ).toContain("account_reactivated");

  expect(
    logs.every(
      log => log.performedBy === ids.owner
    )
  ).toBe(true);
});

it("admin can reset a staff password and revoke old sessions", async () => {
  const {
    t,
    admin,
    staff,
    user,
    email,
    password,
  } = await fixture();

  const newPassword = "Replacement-test-password-928!";

  await admin.action(
    api.staffPasswordReset.resetPassword,
    {
      userId: user._id,
      newPassword,
      reason: "Staff forgot password",
    }
  );

  expect(
    await staff.query(
      api.users.getCurrentUserData,
      {}
    )
  ).toBeNull();

  await expect(
    t.action(api.auth.signIn, {
      provider: "password",
      params: {
        email,
        password,
        flow: "signIn",
      },
    })
  ).rejects.toThrow();

  const signed = await t.action(
    api.auth.signIn,
    {
      provider: "password",
      params: {
        email,
        password: newPassword,
        flow: "signIn",
      },
    }
  );

  expect(signed.tokens?.token).toBeTruthy();

  const updated = await t.run(ctx =>
    ctx.db.get(user._id)
  );

  expect(updated?._id).toBe(user._id);
  expect(updated?.role).toBe(user.role);
  expect(updated?.branchId).toBe(user.branchId);
  expect(updated?.email).toBe(user.email);
  expect(updated?.credentialsUpdatedAt).toBeTruthy();
});

it("prevents staff from resetting passwords through admin tools", async () => {
  const {
    staff,
    user,
  } = await fixture();

  await expect(
    staff.action(
      api.staffPasswordReset.resetPassword,
      {
        userId: user._id,
        newPassword: "Unauthorized-password-928!",
        reason: "Unauthorized reset attempt",
      }
    )
  ).rejects.toThrow();
});

it("protects administrator passwords from staff reset tools", async () => {
  const {
    admin,
    ids,
  } = await fixture();

  await expect(
    admin.action(
      api.staffPasswordReset.resetPassword,
      {
        userId: ids.owner,
        newPassword: "Replacement-password-928!",
        reason: "Administrator protection test",
      }
    )
  ).rejects.toThrow(
    "Administrator passwords cannot be reset here"
  );
});

it("rejects weak passwords and missing reset reasons", async () => {
  const {
    admin,
    user,
  } = await fixture();

  await expect(
    admin.action(
      api.staffPasswordReset.resetPassword,
      {
        userId: user._id,
        newPassword: "short",
        reason: "Weak password test",
      }
    )
  ).rejects.toThrow(
    "12 and 128 characters"
  );

  await expect(
    admin.action(
      api.staffPasswordReset.resetPassword,
      {
        userId: user._id,
        newPassword: "Replacement-password-928!",
        reason: " ",
      }
    )
  ).rejects.toThrow(
    "Enter a reason"
  );
});

it("records password resets without exposing passwords", async () => {
  const {
    t,
    admin,
    user,
    ids,
  } = await fixture();

  const newPassword = "Private-test-password-928!";

  await admin.action(
    api.staffPasswordReset.resetPassword,
    {
      userId: user._id,
      newPassword,
      reason: "Password reset audit test",
    }
  );

  const logs = await admin.query(
    api.accountAdmin.listAccountLogs,
    {
      userId: user._id,
    }
  );

  expect(logs).toHaveLength(1);
  expect(logs[0].action).toBe("password_reset");
  expect(logs[0].performedBy).toBe(ids.owner);
  expect(JSON.stringify(logs)).not.toContain(newPassword);

  const accounts = await t.run(ctx =>
    ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", q =>
        q.eq("userId", user._id)
      )
      .collect()
  );

  expect(accounts).toHaveLength(1);
  expect(accounts[0].secret).toBeTruthy();
  expect(accounts[0].secret).not.toBe(newPassword);
});
