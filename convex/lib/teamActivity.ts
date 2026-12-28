import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

type Activity = {
  actorId: Id<"users">;
  kind: string;
  description: string;
  sourceKey?: string;
  subjectUserId?: Id<"users">;
  branchId?: Id<"branches">;
  driverId?: Id<"drivers">;
  transactionId?: Id<"transactions">;
  amountGhs?: number;
  details?: string;
};

// Internal helper only: callers derive the actor from authenticated context.
// A source key makes repeated attempts for the same business record idempotent.
export async function recordTeamActivity(ctx: MutationCtx, activity: Activity) {
  if (activity.sourceKey) {
    const existing = await ctx.db.query("team_activity")
      .withIndex("by_source", q => q.eq("sourceKey", activity.sourceKey)).first();
    if (existing) return existing._id;
  }
  return await ctx.db.insert("team_activity", { ...activity, occurredAt: Date.now() });
}
