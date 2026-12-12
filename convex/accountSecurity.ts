
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

export async function revokeUserCredentials(
  ctx: MutationCtx,
  userId: Id<"users">
) {
  const accounts = await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", q =>
      q.eq("userId", userId)
    )
    .collect();

  let revokedCodes = 0;
  let revokedTokens = 0;
  let revokedSessions = 0;

  // Remove outstanding verification and recovery codes.

  for (const account of accounts) {
    const codes = await ctx.db
      .query("authVerificationCodes")
      .withIndex("accountId", q =>
        q.eq("accountId", account._id)
      )
      .collect();

    for (const code of codes) {
      await ctx.db.delete(code._id);
      revokedCodes++;
    }
  }

  // Locate all authentication sessions for this user.

  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", q =>
      q.eq("userId", userId)
    )
    .collect();

  for (const session of sessions) {

    // Remove all refresh tokens belonging to the session.

    const tokens = await ctx.db
      .query("authRefreshTokens")
      .withIndex("sessionId", q =>
        q.eq("sessionId", session._id)
      )
      .collect();

    for (const token of tokens) {
      await ctx.db.delete(token._id);
      revokedTokens++;
    }

    // Remove the authentication session.

    await ctx.db.delete(session._id);
    revokedSessions++;
  }

  return {
    revokedCodes,
    revokedTokens,
    revokedSessions,
  };
}
