
import { mutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { requireOwner } from "./helpers";
import { revokeUserCredentials, nextCredentialVersion } from "./accountSecurity";

export const changeEmail = mutation({
  args: {
    userId: v.id("users"),
    newEmail: v.string(),
    reason: v.string(),
    emailConfirmed: v.boolean(),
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
        "Administrator email cannot be changed here."
      );
    }

    const email = args.newEmail
      .trim()
      .toLowerCase();

    const reason = args.reason.trim();

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254
    ) {
      throw new ConvexError(
        "Enter a valid email address."
      );
    }

    if (!reason || reason.length > 500) {
      throw new ConvexError(
        "Enter a reason of 1 to 500 characters."
      );
    }

    if (!args.emailConfirmed) {
      throw new ConvexError(
        "Confirm that the new email belongs to this staff member."
      );
    }

    // Prevent duplicate staff email addresses.

    const users = await ctx.db
      .query("users")
      .collect();

    const duplicate = users.find(
      other =>
        other._id !== user._id &&
        other.email?.trim().toLowerCase() === email
    );

    if (duplicate) {
      throw new ConvexError(
        "This email belongs to another user."
      );
    }

    // Locate the existing password account.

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

    const account = accounts[0];

    // Prevent duplicate authentication accounts.

    const allPasswordAccounts = await ctx.db
      .query("authAccounts")
      .collect();

    const collision = allPasswordAccounts.find(
      other =>
        other._id !== account._id &&
        other.provider === "password" &&
        other.providerAccountId
          .trim()
          .toLowerCase() === email
    );

    if (collision) {
      throw new ConvexError(
        "This login email is already registered."
      );
    }

    // Avoid unnecessary changes.

    if (
      user.email === email &&
      account.providerAccountId === email
    ) {
      return {
        success: true,
        changed: false,
      };
    }

    // Revoke old sessions, refresh tokens
    // and outstanding recovery codes.

    const revoked = await revokeUserCredentials(
      ctx,
      user._id
    );

    // Update the login email while preserving
    // the existing password hash.

    await ctx.db.patch(account._id, {
      providerAccountId: email,
      emailVerified: undefined,
    });

    // Preserve the original staff record,
    // branch assignments, role and history.

    await ctx.db.patch(user._id, {
      email,
      emailVerificationTime: undefined,
      credentialsUpdatedAt: nextCredentialVersion(user.credentialsUpdatedAt),
    });

    // Record the administrator's action.

    await ctx.db.insert(
      "account_management_logs",
      {
        userId: user._id,
        performedBy: admin._id,
        action: "email_changed",
        previousEmail: user.email,
        newEmail: email,
        reason,
        createdAt: Date.now(),
      }
    );

    return {
      success: true,
      changed: true,
      ...revoked,
    };
  },
});
