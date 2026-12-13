
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

export async function revokeUserCredentials(
  ctx: MutationCtx,
  userId: Id<"users">,
  exceptSessionId?: Id<"authSessions">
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

  // Remove all outstanding verification codes.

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

  // Locate all authentication sessions.

  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", q =>
      q.eq("userId", userId)
    )
    .collect();

  for (const session of sessions) {

    // Preserve only the explicitly selected session.

    if (session._id === exceptSessionId) {
      continue;
    }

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

    await ctx.db.delete(session._id);
    revokedSessions++;
  }

  return {
    revokedCodes,
    revokedTokens,
    revokedSessions,
  };
}

// Generate a strictly increasing credential version.

export function nextCredentialVersion(
  previous?: number
): number {
  return Math.max(
    Date.now(),
    (previous ?? 0) + 1
  );
}
