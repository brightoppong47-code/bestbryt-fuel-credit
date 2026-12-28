
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { recordTeamActivity } from "./lib/teamActivity";
import {
  getCurrentUser,
  findCurrentUser,
  validateBranchAssignments,
  requireOwner,
} from "./helpers";

// Compatibility endpoint.
// Never creates accounts or changes existing user details.
export const updateCurrentUser = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await findCurrentUser(ctx);
    return user?._id ?? null;
  },
});

// Retrieve the authenticated user.
export const getCurrentUserData = query({
  args: {},
  handler: async (ctx) => {
    return await findCurrentUser(ctx);
  },
});

// Administrator-only staff list.
export const listStaff = query({
  args: {},
  handler: async (ctx) => {
    await requireOwner(ctx);
    return await ctx.db.query("users").collect();
  },
});

// Administrator-only role and branch management.
export const updateUserRole = mutation({
  args: {
    userId: v.id("users"),
    role: v.union(
      v.literal("owner"),
      v.literal("staff"),
      v.literal("branch_secretary"),
      v.literal("risk_manager"),
      v.literal("financial_officer"),
    ),
    branchId: v.optional(v.id("branches")),
    branchIds: v.optional(v.array(v.id("branches"))),
  },

  handler: async (ctx, args) => {
    const user = await requireOwner(ctx);

    if (
      args.userId === user._id &&
      args.role !== "owner"
    ) {
      throw new ConvexError({
        message: "You cannot remove your own owner role",
        code: "FORBIDDEN",
      });
    }

    const assignments = await validateBranchAssignments(
      ctx,
      args.role,
      args.branchId,
      args.branchIds
    );

    const target = await ctx.db.get(args.userId);
    if (!target) throw new ConvexError("User not found");
    if (target.role === args.role && target.branchId === assignments.branchId && JSON.stringify(target.branchIds ?? []) === JSON.stringify(assignments.branchIds ?? [])) return;

    await ctx.db.patch(args.userId, {
      role: args.role,
      ...assignments,
    });
    await recordTeamActivity(ctx, { actorId: user._id, subjectUserId: target._id, kind: "role_changed", description: "Role or branch assignment changed", details: JSON.stringify({ before: { role: target.role, branchId: target.branchId, branchIds: target.branchIds }, after: { role: args.role, ...assignments } }) });
  },
});

// Disable the legacy invitation registration mechanism.
// New staff must be created using the password account system.
export const createInvite = mutation({
  args: {
    email: v.string(),
    role: v.union(
      v.literal("owner"),
      v.literal("staff"),
      v.literal("branch_secretary"),
      v.literal("risk_manager"),
      v.literal("financial_officer"),
    ),
    name: v.optional(v.string()),
  },

  handler: async (ctx) => {
    await requireOwner(ctx);

    throw new ConvexError({
      message:
        "Legacy invitations are disabled. Use Create Staff Account instead.",
      code: "BAD_REQUEST",
    });
  },
});

// Preserve existing invitation history.
export const listInvites = query({
  args: {},
  handler: async (ctx) => {
    await requireOwner(ctx);

    return await ctx.db
      .query("invited_users")
      .order("desc")
      .collect();
  },
});

// Allow administrators to remove obsolete invitations.
export const deleteInvite = mutation({
  args: {
    inviteId: v.id("invited_users"),
  },

  handler: async (ctx, args) => {
    await requireOwner(ctx);
    await ctx.db.delete(args.inviteId);
  },
});

// Preserve administrative invitation management.
// Invitations cannot independently create login accounts.
export const updateInviteRole = mutation({
  args: {
    inviteId: v.id("invited_users"),
    role: v.union(
      v.literal("owner"),
      v.literal("staff"),
      v.literal("branch_secretary"),
      v.literal("risk_manager"),
      v.literal("financial_officer"),
    ),
  },

  handler: async (ctx, args) => {
    await requireOwner(ctx);

    await ctx.db.patch(args.inviteId, {
      role: args.role,
    });
  },
});
