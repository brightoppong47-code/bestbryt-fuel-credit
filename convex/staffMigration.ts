
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { Scrypt } from "lucia";

const DEV_URL =
  "https://acoustic-meerkat-220.convex.site";

export const checkStaff = internalQuery({
  args: {},

  handler: async (ctx) => {
    if (process.env.CONVEX_SITE_URL !== DEV_URL) {
      throw new Error("Development deployment only.");
    }

    const users = await ctx.db.query("users").collect();

    return users
      .filter((user) => user.role !== "owner")
      .map((user) => ({
        userId: user._id,
        name: user.name,
        role: user.role,
        branchId: user.branchId,
        branchIds: user.branchIds,
        hasEmail: Boolean(user.email),
        loginMethod: user.loginMethod ?? "legacy",
      }));
  },
});

export const migrateStaff = internalMutation({
  args: {
    userId: v.id("users"),
    passwordHash: v.string(),
  },

  handler: async (ctx, args) => {
    if (process.env.CONVEX_SITE_URL !== DEV_URL) {
      throw new Error("Development deployment only.");
    }

    const user = await ctx.db.get(args.userId);

    if (!user) {
      throw new Error("Staff account not found.");
    }

    if (user.role === "owner") {
      throw new Error("Administrator migration is separate.");
    }

    if (user.name !== "Migration Test Staff") {
      throw new Error("Only the temporary test staff is allowed.");
    }

    const email = (user.email ?? "").trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("Staff email is invalid.");
    }

    const users = await ctx.db.query("users").collect();

    const matches = users.filter(
      (item) =>
        (item.email ?? "").trim().toLowerCase() === email
    );

    if (matches.length !== 1) {
      throw new Error("Duplicate email detected.");
    }

    if (user.loginMethod === "password") {
      throw new Error("Staff already uses password authentication.");
    }

    const existing = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", "password")
          .eq("providerAccountId", email)
      )
      .unique();

    if (existing) {
      throw new Error("Password account already exists.");
    }

    if (user.role !== "financial_officer") {
      if (!user.branchId) {
        throw new Error("Staff has no assigned branch.");
      }

      const branch = await ctx.db.get(user.branchId);

      if (!branch || !branch.isActive) {
        throw new Error("Assigned branch is not active.");
      }
    }

    if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(args.passwordHash)) {
      throw new Error("Invalid password hash.");
    }

    await ctx.db.insert("authAccounts", {
      userId: user._id,
      provider: "password",
      providerAccountId: email,
      secret: args.passwordHash,
    });

    await ctx.db.patch(user._id, {
      loginMethod: "password",
    });

    return {
      success: true,
      userId: user._id,
      role: user.role,
      branchId: user.branchId,
      originalUserPreserved: true,
      passwordResetRequired: true,
    };
  },
});
