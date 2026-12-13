
import {
  action,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";

import {
  createAccount,
} from "@convex-dev/auth/server";

import { internal } from "./_generated/api";
import { requireOwner } from "./helpers";
import { revokeUserCredentials, nextCredentialVersion } from "./accountSecurity";
import { v, ConvexError } from "convex/values";

// Verify administrator access and email availability.

export const authorize = internalQuery({
  args: {
    email: v.string(),
  },

  handler: async (ctx, args) => {
    await requireOwner(ctx);

    const existing = await ctx.db
      .query("users")
      .withIndex("email", q =>
        q.eq("email", args.email)
      )
      .first();

    if (existing) {
      throw new Error(
        "A user with this email already exists. Their existing login has not been changed."
      );
    }

    return true;
  },
});

// Create a new staff account.

export const createUser = action({
  args: {
    email: v.string(),
    name: v.string(),
    password: v.string(),

    branchId: v.optional(
      v.id("branches")
    ),

    branchIds: v.optional(
      v.array(v.id("branches"))
    ),

    role: v.union(
      v.literal("staff"),
      v.literal("branch_secretary"),
      v.literal("risk_manager"),
      v.literal("financial_officer")
    ),
  },

  handler: async (
    ctx,
    args
  ): Promise<{ userId: string }> => {
    const email = args.email
      .trim()
      .toLowerCase();

    await ctx.runQuery(
      internal.accountAdmin.authorize,
      { email }
    );

    if (
      !process.env.JWT_PRIVATE_KEY ||
      !process.env.JWKS
    ) {
      throw new Error(
        "Account creation is not activated yet."
      );
    }

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new Error(
        "Enter a valid email address"
      );
    }

    if (!args.name.trim()) {
      throw new Error(
        "Enter the user's full name"
      );
    }

    if (
      args.password.length < 12 ||
      args.password.length > 128
    ) {
      throw new Error(
        "Use a password between 12 and 128 characters"
      );
    }

    const result = await createAccount(ctx, {
      provider: "password",

      account: {
        id: email,
        secret: args.password,
      },

      profile: {
        tokenIdentifier: `local:${email}`,
        email,
        name: args.name.trim(),
        role: args.role,
        branchId: args.branchId,

        ...(args.branchIds
          ? { branchIds: args.branchIds }
          : {}),

        loginMethod: "password",
      },

      shouldLinkViaEmail: false,
      shouldLinkViaPhone: false,
    });

    return {
      userId: result.user._id,
    };
  },
});

// Retrieve safe account management information.
// Never expose password hashes or authentication secrets.

export const listAccounts = query({
  args: {},

  handler: async ctx => {
    await requireOwner(ctx);

    const users = await ctx.db
      .query("users")
      .collect();

    return users.map(user => ({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      branchId: user.branchId,
      branchIds: user.branchIds,
      loginMethod: user.loginMethod,

      accountDisabled:
        user.accountDisabled === true,

      accountDisabledAt:
        user.accountDisabledAt,

      credentialsUpdatedAt:
        user.credentialsUpdatedAt,
    }));
  },
});

// Disable or reactivate an existing staff account.

export const setAccountStatus = mutation({
  args: {
    userId: v.id("users"),
    disabled: v.boolean(),
    reason: v.string(),
  },

  handler: async (ctx, args) => {
    const admin = await requireOwner(ctx);

    const user = await ctx.db.get(
      args.userId
    );

    if (!user) {
      throw new ConvexError(
        "Staff account not found"
      );
    }

    // Protect administrator accounts.

    if (
      user._id === admin._id ||
      user.role === "owner"
    ) {
      throw new ConvexError(
        "Administrator accounts cannot be suspended here."
      );
    }

    const reason = args.reason.trim();

    if (!reason || reason.length > 500) {
      throw new ConvexError(
        "Enter a reason of 1 to 500 characters."
      );
    }

    // Avoid unnecessary status changes.

    if (
      (user.accountDisabled === true) ===
      args.disabled
    ) {
      return {
        success: true,
        changed: false,
      };
    }

    const now = Date.now();

    // Revoke existing sessions, refresh tokens
    // and outstanding password recovery codes.
    //
    // This applies to both suspension
    // and reactivation.

    const revoked = await revokeUserCredentials(
      ctx,
      user._id
    );

    // Update account status without deleting
    // the staff record or business history.

    await ctx.db.patch(user._id, {
      accountDisabled: args.disabled,
      // An earlier heartbeat cannot establish presence after sessions are revoked.
      lastObservedAt: undefined,
      credentialsUpdatedAt: nextCredentialVersion(user.credentialsUpdatedAt),

      accountDisabledAt:
        args.disabled ? now : undefined,

      accountDisabledBy:
        args.disabled ? admin._id : undefined,
    });

    // Record the administrative activity.

    await ctx.db.insert(
      "account_management_logs",
      {
        userId: user._id,
        performedBy: admin._id,

        action: args.disabled
          ? "account_disabled"
          : "account_reactivated",

        reason,
        createdAt: now,
      }
    );

    return {
      success: true,
      changed: true,
      ...revoked,
    };
  },
});

// Retrieve administrative account activity.

export const listAccountLogs = query({
  args: {
    userId: v.id("users"),
  },

  handler: async (ctx, args) => {
    await requireOwner(ctx);

    return await ctx.db
      .query("account_management_logs")
      .withIndex("by_user", q =>
        q.eq("userId", args.userId)
      )
      .order("desc")
      .take(100);
  },
});
