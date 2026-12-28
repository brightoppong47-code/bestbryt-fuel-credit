
import {
  ConvexCredentials,
} from "@convex-dev/auth/providers/ConvexCredentials";

import {
  retrieveAccount,
  signInViaProvider,
} from "@convex-dev/auth/server";

import { Scrypt } from "lucia";
import { PasswordReset } from "./passwordReset";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

export const SecurePassword = ConvexCredentials({
  id: "password",

  authorize: async (params, ctx): Promise<{ userId: Id<"users">; sessionId?: Id<"authSessions"> } | null> => {
    const flow = params.flow;

    const email = String(
      params.email ?? ""
    ).trim().toLowerCase();

    if (
      flow !== "signIn" &&
      flow !== "reset" &&
      flow !== "reset-verification"
    ) {
      throw new Error(
        "Only admin can create accounts. Ask your admin for login details."
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("Enter a valid email address.");
    }

    // Normal password sign-in.

    if (flow === "signIn") {
      if (
        typeof params.password !== "string" ||
        !params.password
      ) {
        throw new Error("Enter your password.");
      }

      const retrieved = await retrieveAccount(ctx, {
        provider: "password",
        account: {
          id: email,
          secret: params.password,
        },
      });

      if (
        !retrieved ||
        retrieved.user.accountDisabled === true
      ) {
        throw new Error(
          "Invalid credentials or account unavailable."
        );
      }

      const credentialVersion = retrieved.user.credentialsUpdatedAt;
      if (credentialVersion !== undefined && typeof credentialVersion !== "number") throw new Error("Invalid account credentials.");
      const sessionId: Id<"authSessions"> = await ctx.runMutation(internal.passwordRecovery.createVerifiedPasswordSession, {
        userId: retrieved.user._id,
        accountId: retrieved.account._id,
        email,
        expectedCredentialsUpdatedAt: credentialVersion,
      });
      return { userId: retrieved.user._id, sessionId };
    }

    // Locate the existing account.

    let retrieved;
    try {
      retrieved = await retrieveAccount(ctx, {
        provider: "password",
        account: { id: email },
      });
    } catch (error) {
      // Make a recovery request for an unknown address indistinguishable
      // from a request for an eligible account. Do not hide infrastructure errors.
      if (flow === "reset" && error instanceof Error && error.message === "InvalidAccountId") return null;
      throw error;
    }

    if (
      !retrieved ||
      retrieved.user.accountDisabled === true
    ) {
      if (flow === "reset") return null;
      throw new Error(
        "Password recovery is unavailable. Contact your administrator."
      );
    }

    // Send a password recovery code.

    if (flow === "reset") {
      const allowed = await ctx.runMutation(internal.passwordRecovery.claimRecoveryRequest, {
        userId: retrieved.user._id,
        accountId: retrieved.account._id,
        email,
      });
      if (!allowed) return null;
      return await signInViaProvider(
        ctx,
        PasswordReset,
        {
          accountId: retrieved.account._id,
          params: {
            ...params,
            email,
          },
        }
      );
    }

    // Validate the new password.

    const newPassword = params.newPassword;

    if (
      typeof newPassword !== "string" ||
      newPassword.length < 12 ||
      newPassword.length > 128
    ) {
      throw new Error(
        "Use a password between 12 and 128 characters."
      );
    }

    // Validate the credential version.

    const credentialVersion =
      retrieved.user.credentialsUpdatedAt;

    if (
      credentialVersion !== undefined &&
      typeof credentialVersion !== "number"
    ) {
      throw new Error(
        "Invalid account credentials. Contact your administrator."
      );
    }

    const expectedCredentialsUpdatedAt =
      typeof credentialVersion === "number"
        ? credentialVersion
        : undefined;

    // Hash the replacement password.

    const passwordHash = await new Scrypt().hash(
      newPassword
    );

    // Verify the recovery code.

    const result = await signInViaProvider(
      ctx,
      PasswordReset,
      {
        params: {
          ...params,
          email,
        },
      }
    );

    if (
      !result ||
      result.userId !== retrieved.user._id
    ) {
      throw new Error("Invalid recovery code.");
    }

    // Complete password recovery atomically.

    await ctx.runMutation(
      internal.passwordRecovery.completeRecovery,
      {
        userId: retrieved.user._id,
        accountId: retrieved.account._id,
        sessionId: result.sessionId,
        expectedEmail: email,
        expectedCredentialsUpdatedAt,
        passwordHash,
      }
    );

    return {
      userId: result.userId,
      sessionId: result.sessionId,
    };
  },

  // Preserve compatibility with existing passwords.

  crypto: {
    async hashSecret(password) {
      return await new Scrypt().hash(password);
    },

    async verifySecret(password, hash) {
      return await new Scrypt().verify(
        hash,
        password
      );
    },
  },

  extraProviders: [
    PasswordReset,
  ],
});
