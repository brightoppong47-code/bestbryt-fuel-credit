
import { convexTest } from "convex-test";
import { vi } from "vitest";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

export const TEST_AUTH_ISSUER =
  "https://example.convex.site";

// Infer the correct test client type from the schema.
function createTestClient() {
  return convexTest(schema);
}

type TestClient = ReturnType<typeof createTestClient>;

export function configureTestAuth() {
  vi.stubEnv(
    "CONVEX_SITE_URL",
    TEST_AUTH_ISSUER
  );
}

export async function asPasswordUser(
  t: TestClient,
  tokenIdentifier: string
) {
  configureTestAuth();

  const identity = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", q =>
        q.eq("tokenIdentifier", tokenIdentifier)
      )
      .unique();

    if (!user) {
      throw new Error(
        `Test user not found: ${tokenIdentifier}`
      );
    }

    const sessionId = await ctx.db.insert(
      "authSessions",
      {
        userId: user._id,
        expirationTime: Date.now() + 3600000,
      }
    );

    return {
      userId: user._id,
      sessionId,
    };
  });

  return t.withIdentity({
    issuer: TEST_AUTH_ISSUER,
    subject:
      `${identity.userId}|${identity.sessionId}`,
  });
}

export function passwordIdentity(
  userId: Id<"users">,
  sessionId: Id<"authSessions">
) {
  return {
    issuer: TEST_AUTH_ISSUER,
    subject: `${userId}|${sessionId}`,
  };
}
