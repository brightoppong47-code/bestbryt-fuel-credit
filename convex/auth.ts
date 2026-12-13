
import {
  convexAuth,
} from "@convex-dev/auth/server";

import {
  requireOwner,
  validateBranchAssignments,
} from "./helpers";

import type {
  MutationCtx,
} from "./_generated/server";

import type {
  Id,
} from "./_generated/dataModel";

import {
  SecurePassword,
} from "./securePassword";
import { recordTeamActivity } from "./lib/teamActivity";

export const {
  auth,
  signIn,
  signOut,
  store,
  isAuthenticated,
} = convexAuth({

  providers: [
    SecurePassword,
  ],

  signIn: {
    maxFailedAttempsPerHour: 5,
  },

  callbacks: {

async beforeSessionCreation(rawCtx, { userId }) {
  const ctx = rawCtx as MutationCtx;

  const user = await ctx.db.get(userId);

  if (!user || user.accountDisabled === true) {
    throw new Error(
      "Account unavailable. Contact your administrator."
    );
  }
},

    async createOrUpdateUser(rawCtx, args) {
      const ctx = rawCtx as MutationCtx;

      // Protect existing user accounts.

      if (args.existingUserId) {
        const user = await ctx.db.get(
          args.existingUserId
        );

        if (
          !user ||
          user.accountDisabled === true
        ) {
          throw new Error(
            "Account unavailable. Contact your administrator."
          );
        }

        return args.existingUserId;
      }

      // Only administrators can create
      // new staff accounts.

      const creator = await requireOwner(ctx);

      const profile = args.profile;

      const email = String(
        profile.email ?? ""
      ).trim().toLowerCase();

      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      ) {
        throw new Error(
          "Enter a valid email address."
        );
      }

      const existing = await ctx.db
        .query("users")
        .withIndex("email", q =>
          q.eq("email", email)
        )
        .first();

      if (existing) {
        throw new Error(
          "A user with this email already exists. Their existing login has not been changed."
        );
      }

      const role = profile.role;

      if (
        role !== "staff" &&
        role !== "branch_secretary" &&
        role !== "risk_manager" &&
        role !== "financial_officer"
      ) {
        throw new Error(
          "Choose a staff role."
        );
      }

      const branchId = ctx.db.normalizeId(
        "branches",
        String(profile.branchId ?? "")
      );

      const zone = Array.isArray(
        profile.branchIds
      )
        ? profile.branchIds.map(id =>
            ctx.db.normalizeId(
              "branches",
              String(id)
            )
          )
        : undefined;

      if (zone?.some(id => !id)) {
        throw new Error(
          "Choose valid branches."
        );
      }

      const assignments =
        await validateBranchAssignments(
          ctx,
          role,
          branchId ?? undefined,
          zone as Id<"branches">[] | undefined
        );

      if (
        role !== "financial_officer" &&
        !assignments.branchId
      ) {
        throw new Error(
          "Choose an active branch."
        );
      }

      const userId = await ctx.db.insert(
        "users",
        {
          tokenIdentifier: `local:${email}`,

          email,

          name: String(
            profile.name ?? ""
          ).trim(),

          role,

          ...assignments,

          loginMethod: "password",

          accountDisabled: false,
        }
      );

      await recordTeamActivity(ctx, { actorId: creator._id, subjectUserId: userId, kind: "account_created", description: "Staff account created", sourceKey: `account-created:${userId}` });

      // Preserve existing invitation history.

      const invites = await ctx.db
        .query("invited_users")
        .withIndex("by_email", q =>
          q.eq("email", email)
        )
        .collect();

      for (const invite of invites) {
        if (!invite.acceptedAt) {
          await ctx.db.patch(
            "invited_users",
            invite._id,
            {
              acceptedAt:
                new Date().toISOString(),

              acceptedByUserId: userId,
            }
          );
        }
      }

      return userId;
    },
  },
});
