
import { internalQuery, internalMutation } from "./_generated/server";
import { v } from "convex/values";

export const checkOwner = internalQuery({
  args: { email: v.string() },

  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();

    const users = await ctx.db
      .query("users")
      .withIndex("email", q => q.eq("email", email))
      .take(2);

    if (users.length !== 1) {
      throw new Error("Expected exactly one existing user.");
    }

    const user = users[0];

    if (user.role !== "owner") {
      throw new Error("This account is not an administrator.");
    }

    const account = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", q =>
        q.eq("provider", "password")
          .eq("providerAccountId", email)
      )
      .unique();

    return {
      email,
      role: user.role,
      ownerFound: true,
      passwordAccountExists: account !== null,
      linkedToCorrectUser: account
        ? account.userId === user._id
        : false,
      readyForMigration: account === null,
    };
  },
});

export const linkOwner = internalMutation({
  args: {
    email: v.string(),
    passwordHash: v.string(),
  },

  handler: async (ctx, args) => {
    if (
      process.env.CONVEX_SITE_URL !==
      "https://acoustic-meerkat-220.convex.site"
    ) {
      throw new Error("Development deployment only.");
    }

    const email = args.email.trim().toLowerCase();

    if (email !== "brightoppong47@gmail.com") {
      throw new Error("Administrator email not authorized.");
    }

    if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(args.passwordHash)) {
      throw new Error("Invalid Scrypt password hash.");
    }

    const users = await ctx.db
      .query("users")
      .withIndex("email", q => q.eq("email", email))
      .take(2);

    if (users.length !== 1) {
      throw new Error("Expected exactly one existing user.");
    }

    const user = users[0];

    if (user.role !== "owner") {
      throw new Error("Existing user is not an owner.");
    }

    const existing = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", q =>
        q.eq("provider", "password")
          .eq("providerAccountId", email)
      )
      .unique();

    if (existing) {
      throw new Error("Password account already exists.");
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
      email,
      role: user.role,
      originalUserPreserved: true,
    };
  },
});
