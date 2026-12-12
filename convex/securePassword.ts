
import {
  ConvexCredentials,
} from "@convex-dev/auth/providers/ConvexCredentials";

import {
  retrieveAccount,
  modifyAccountCredentials,
  invalidateSessions,
  signInViaProvider,
} from "@convex-dev/auth/server";

import { Scrypt } from "lucia";
import { PasswordReset } from "./passwordReset";

export const SecurePassword = ConvexCredentials({
  id: "password",

  authorize: async (params, ctx) => {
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

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new Error(
        "Enter a valid email address."
      );
    }

    // Normal password sign-in.

    if (flow === "signIn") {
      if (
        typeof params.password !== "string" ||
        !params.password
      ) {
        throw new Error(
          "Enter your password."
        );
      }

      const retrieved = await retrieveAccount(
        ctx,
        {
          provider: "password",
          account: {
            id: email,
            secret: params.password,
          },
        }
      );

      if (
        !retrieved ||
        retrieved.user.accountDisabled === true
      ) {
        throw new Error(
          "Invalid credentials or account unavailable."
        );
      }

      return {
        userId: retrieved.user._id,
      };
    }

    // Locate the account for password recovery.

    const retrieved = await retrieveAccount(
      ctx,
      {
        provider: "password",
        account: {
          id: email,
        },
      }
    );

    if (
      !retrieved ||
      retrieved.user.accountDisabled === true
    ) {
      throw new Error(
        "Password recovery is unavailable. Contact your administrator."
      );
    }

    // Request a password recovery code.

    if (flow === "reset") {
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

    // Validate the replacement password.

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

    // Verify the password recovery code.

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
      throw new Error(
        "Invalid recovery code."
      );
    }

    // Recheck account status before changing
    // the existing password.

    const current = await retrieveAccount(
      ctx,
      {
        provider: "password",
        account: {
          id: email,
        },
      }
    );

    if (
      !current ||
      current.user.accountDisabled === true ||
      current.account._id !== retrieved.account._id ||
      current.user._id !== result.userId
    ) {
      throw new Error(
        "Password recovery is unavailable."
      );
    }

    await modifyAccountCredentials(
      ctx,
      {
        provider: "password",
        account: {
          id: email,
          secret: newPassword,
        },
      }
    );

    await invalidateSessions(
      ctx,
      {
        userId: result.userId,
        except: [result.sessionId],
      }
    );

    return {
      userId: result.userId,
      sessionId: result.sessionId,
    };
  },

  // Preserve compatibility with existing
  // Convex Auth password hashes.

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

