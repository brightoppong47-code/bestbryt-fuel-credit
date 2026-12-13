
import { internalMutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { getAuthSessionId } from "@convex-dev/auth/server";
import { recordTeamActivity } from "./lib/teamActivity";

import {
  revokeUserCredentials,
  nextCredentialVersion,
} from "./accountSecurity";

// Complete password verification and session creation in one database
// transaction. A reset or email change after verification invalidates the
// credential version before a session can be created.
export const createVerifiedPasswordSession = internalMutation({
  args: {
    userId: v.id("users"), accountId: v.id("authAccounts"), email: v.string(),
    expectedCredentialsUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    const account = await ctx.db.get(args.accountId);
    if (!user || user.accountDisabled || user.credentialsUpdatedAt !== args.expectedCredentialsUpdatedAt || !account || account.userId !== user._id || account.provider !== "password" || account.providerAccountId !== args.email || !account.secret) {
      throw new ConvexError("Credentials changed. Please sign in again.");
    }
    // Match Convex Auth's behavior of replacing the caller's current session.
    const oldSessionId = await getAuthSessionId(ctx);
    const normalized = oldSessionId ? ctx.db.normalizeId("authSessions", oldSessionId) : null;
    const oldSession = normalized ? await ctx.db.get(normalized) : null;
    if (oldSession) {
      const tokens = await ctx.db.query("authRefreshTokens").withIndex("sessionId", q => q.eq("sessionId", oldSession._id)).collect();
      for (const token of tokens) await ctx.db.delete(token._id);
      await ctx.db.delete(oldSession._id);
    }
    const configured = process.env.AUTH_SESSION_TOTAL_DURATION_MS;
    const duration = configured === undefined ? 30 * 24 * 60 * 60 * 1000 : Number(configured);
    if (!Number.isFinite(duration) || duration <= 0) throw new ConvexError("Invalid session duration configuration.");
    const now = Date.now();
    const sessionId = await ctx.db.insert("authSessions", { userId: user._id, expirationTime: now + duration });
    await ctx.db.patch(user._id, { lastPasswordLoginAt: now });
    await recordTeamActivity(ctx, { actorId: user._id, kind: "password_login", description: "Password sign-in session created" });
    return sessionId;
  },
});

// Atomically limit recovery emails per existing user. Throttled requests return
// the same public response as accepted and unknown-account requests.
export const claimRecoveryRequest = internalMutation({
  args: { userId: v.id("users"), accountId: v.id("authAccounts"), email: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    const account = await ctx.db.get(args.accountId);
    if (!user || user.accountDisabled || !account || account.userId !== user._id || account.provider !== "password" || account.providerAccountId !== args.email) return false;
    const existing = await ctx.db.query("password_recovery_limits").withIndex("by_user", q => q.eq("userId", user._id)).unique();
    const now = Date.now(), hour = 60 * 60 * 1000;
    if (existing && now - existing.lastRequestedAt < 60 * 1000) return false;
    if (!existing) { await ctx.db.insert("password_recovery_limits", { userId: user._id, windowStartedAt: now, lastRequestedAt: now, count: 1 }); return true; }
    if (now - existing.windowStartedAt >= hour) { await ctx.db.patch(existing._id, { windowStartedAt: now, lastRequestedAt: now, count: 1 }); return true; }
    if (existing.count >= 5) return false;
    await ctx.db.patch(existing._id, { lastRequestedAt: now, count: existing.count + 1 });
    return true;
  },
});

export const completeRecovery = internalMutation({
  args: {
    userId: v.id("users"),
    accountId: v.id("authAccounts"),
    sessionId: v.id("authSessions"),
    expectedEmail: v.string(),
    expectedCredentialsUpdatedAt: v.optional(v.number()),
    passwordHash: v.string(),
  },

  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);

    if (!user || user.accountDisabled === true) {
      throw new ConvexError(
        "Password recovery is unavailable."
      );
    }

    const account = await ctx.db.get(args.accountId);

    if (
      !account ||
      account.userId !== user._id ||
      account.provider !== "password" ||
      account.providerAccountId !== args.expectedEmail ||
      !account.secret
    ) {
      throw new ConvexError(
        "Account details have changed. Request a new recovery code."
      );
    }

    if (
      user.credentialsUpdatedAt !==
      args.expectedCredentialsUpdatedAt
    ) {
      throw new ConvexError(
        "Credentials have changed. Request a new recovery code."
      );
    }

    const session = await ctx.db.get(args.sessionId);

    if (
      !session ||
      session.userId !== user._id ||
      session.expirationTime <= Date.now()
    ) {
      throw new ConvexError(
        "Recovery session expired. Please try again."
      );
    }

    const revoked = await revokeUserCredentials(
      ctx,
      user._id,
      session._id
    );

    await ctx.db.patch(account._id, {
      secret: args.passwordHash,
    });

    await ctx.db.patch(user._id, {
      credentialsUpdatedAt: nextCredentialVersion(
        user.credentialsUpdatedAt
      ),
    });

    return {
      success: true,
      ...revoked,
    };
  },
});
