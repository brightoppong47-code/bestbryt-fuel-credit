
import {
  action,
  internalMutation,
  internalQuery,
} from "./_generated/server";

import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { Scrypt } from "lucia";
import { requireOwner } from "./helpers";
import { revokeUserCredentials, nextCredentialVersion } from "./accountSecurity";

export const authorizeReset = internalQuery({
  args: {
    userId: v.id("users"),
  },

  handler: async (ctx, args) => {
    const admin = await requireOwner(ctx);

    const user = await ctx.db.get(args.userId);

    if (!user) {
      throw new ConvexError(
        "Staff account not found."
      );
    }

    if (
      user.role === "owner" ||
      user._id === admin._id
    ) {
      throw new ConvexError(
        "Administrator passwords cannot be reset here."
      );
    }

    const accounts = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", q =>
        q.eq("userId", user._id)
      )
      .collect();

    if (
      accounts.length !== 1 ||
      accounts[0].provider !== "password" ||
      !accounts[0].secret
    ) {
      throw new ConvexError(
        "This account requires manual authentication review."
      );
    }

    return {
      accountId: accounts[0]._id,
      email: accounts[0].providerAccountId,
      credentialsUpdatedAt:
        user.credentialsUpdatedAt,
    };
  },
});

// Public administrator password reset action.

export const resetPassword = action({
  args: {
    userId: v.id("users"),
    newPassword: v.string(),
    reason: v.string(),
  },

  handler: async (
    ctx,
    args
  ): Promise<{
    success: boolean;
    revokedSessions: number;
    revokedTokens: number;
    revokedCodes: number;
  }> => {
    const target = await ctx.runQuery(
      internal.staffPasswordReset.authorizeReset,
      {
        userId: args.userId,
      }
    );

    const reason = args.reason.trim();

    if (!reason || reason.length > 500) {
      throw new ConvexError(
        "Enter a reason of 1 to 500 characters."
      );
    }

    if (
      args.newPassword.length < 12 ||
      args.newPassword.length > 128
    ) {
      throw new ConvexError(
        "Use a password between 12 and 128 characters."
      );
    }

    // Hash the password before storing it.

    const passwordHash = await new Scrypt().hash(
      args.newPassword
    );

    return await ctx.runMutation(
      internal.staffPasswordReset.applyReset,
      {
        userId: args.userId,
        accountId: target.accountId,
        expectedEmail: target.email,
        expectedCredentialsUpdatedAt:
          target.credentialsUpdatedAt,
        passwordHash,
        reason,
      }
    );
  },
});

// Apply the credential change atomically.

export const applyReset = internalMutation({
  args: {
    userId: v.id("users"),
    accountId: v.id("authAccounts"),
    expectedEmail: v.string(),

    expectedCredentialsUpdatedAt:
      v.optional(v.number()),

    passwordHash: v.string(),
    reason: v.string(),
  },

  handler: async (ctx, args) => {
    // Verify administrator permission again.

    const admin = await requireOwner(ctx);

    const user = await ctx.db.get(args.userId);

    if (!user) {
      throw new ConvexError(
        "Staff account not found."
      );
    }

    if (
      user.role === "owner" ||
      user._id === admin._id
    ) {
      throw new ConvexError(
        "Administrator passwords cannot be reset here."
      );
    }

    const reason = args.reason.trim();

    if (!reason || reason.length > 500) {
      throw new ConvexError(
        "Enter a valid reset reason."
      );
    }

    const accounts = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", q =>
        q.eq("userId", user._id)
      )
      .collect();

    const account = accounts[0];

    if (
      accounts.length !== 1 ||
      !account ||
      account._id !== args.accountId ||
      account.userId !== user._id ||
      account.provider !== "password" ||
      account.providerAccountId !== args.expectedEmail ||
      !account.secret
    ) {
      throw new ConvexError(
        "Account details have changed. Please try again."
      );
    }

    if (
      user.credentialsUpdatedAt !==
      args.expectedCredentialsUpdatedAt
    ) {
      throw new ConvexError(
        "Credentials have changed. Please try again."
      );
    }

    // Revoke all existing sessions,
    // refresh tokens and recovery codes.

    const revoked = await revokeUserCredentials(
      ctx,
      user._id
    );

    // Replace only the password hash.

    await ctx.db.patch(account._id, {
      secret: args.passwordHash,
    });

    const now = Date.now();

    await ctx.db.patch(user._id, {
      credentialsUpdatedAt: nextCredentialVersion(user.credentialsUpdatedAt),
    });

    // Record the administrator's activity.
    // Never include passwords in audit records.

    await ctx.db.insert(
      "account_management_logs",
      {
        userId: user._id,
        performedBy: admin._id,
        action: "password_reset",
        reason,
        createdAt: now,
      }
    );

    return {
      success: true,
      ...revoked,
    };
  },
});
