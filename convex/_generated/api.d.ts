/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accountAdmin from "../accountAdmin.js";
import type * as accountSecurity from "../accountSecurity.js";
import type * as admin from "../admin.js";
import type * as appSettings from "../appSettings.js";
import type * as auth from "../auth.js";
import type * as backups from "../backups.js";
import type * as branchCapital from "../branchCapital.js";
import type * as branches from "../branches.js";
import type * as collectionReconciliation from "../collectionReconciliation.js";
import type * as complaints from "../complaints.js";
import type * as crons from "../crons.js";
import type * as customerStatements from "../customerStatements.js";
import type * as drivers from "../drivers.js";
import type * as eod from "../eod.js";
import type * as exports from "../exports.js";
import type * as helpers from "../helpers.js";
import type * as http from "../http.js";
import type * as lib_adjustedBalance from "../lib/adjustedBalance.js";
import type * as lib_messageDraft from "../lib/messageDraft.js";
import type * as lib_mnotifySms from "../lib/mnotifySms.js";
import type * as lib_paymentAllocation from "../lib/paymentAllocation.js";
import type * as lib_penaltyDays from "../lib/penaltyDays.js";
import type * as lib_teamActivity from "../lib/teamActivity.js";
import type * as lib_traderJourney from "../lib/traderJourney.js";
import type * as lib_tradingQueue from "../lib/tradingQueue.js";
import type * as messaging from "../messaging.js";
import type * as messaging_internal from "../messaging_internal.js";
import type * as passwordRecovery from "../passwordRecovery.js";
import type * as paystackTests from "../paystackTests.js";
import type * as passwordReset from "../passwordReset.js";
import type * as penalties from "../penalties.js";
import type * as reconciliationQueue from "../reconciliationQueue.js";
import type * as reports from "../reports.js";
import type * as securePassword from "../securePassword.js";
import type * as smartTrading from "../smartTrading.js";
import type * as staffCredentials from "../staffCredentials.js";
import type * as staffPasswordReset from "../staffPasswordReset.js";
import type * as team from "../team.js";
import type * as transactionAdjustments from "../transactionAdjustments.js";
import type * as transactions from "../transactions.js";
import type * as users from "../users.js";
import type * as websiteApplications from "../websiteApplications.js";
import type * as websiteMembers from "../websiteMembers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accountAdmin: typeof accountAdmin;
  accountSecurity: typeof accountSecurity;
  admin: typeof admin;
  appSettings: typeof appSettings;
  auth: typeof auth;
  backups: typeof backups;
  branchCapital: typeof branchCapital;
  branches: typeof branches;
  collectionReconciliation: typeof collectionReconciliation;
  complaints: typeof complaints;
  crons: typeof crons;
  customerStatements: typeof customerStatements;
  drivers: typeof drivers;
  eod: typeof eod;
  exports: typeof exports;
  helpers: typeof helpers;
  http: typeof http;
  "lib/adjustedBalance": typeof lib_adjustedBalance;
  "lib/messageDraft": typeof lib_messageDraft;
  "lib/mnotifySms": typeof lib_mnotifySms;
  "lib/paymentAllocation": typeof lib_paymentAllocation;
  "lib/penaltyDays": typeof lib_penaltyDays;
  "lib/teamActivity": typeof lib_teamActivity;
  "lib/traderJourney": typeof lib_traderJourney;
  "lib/tradingQueue": typeof lib_tradingQueue;
  messaging: typeof messaging;
  messaging_internal: typeof messaging_internal;
  passwordRecovery: typeof passwordRecovery;
  paystackTests: typeof paystackTests;
  passwordReset: typeof passwordReset;
  penalties: typeof penalties;
  reconciliationQueue: typeof reconciliationQueue;
  reports: typeof reports;
  securePassword: typeof securePassword;
  smartTrading: typeof smartTrading;
  staffCredentials: typeof staffCredentials;
  staffPasswordReset: typeof staffPasswordReset;
  team: typeof team;
  transactionAdjustments: typeof transactionAdjustments;
  transactions: typeof transactions;
  users: typeof users;
  websiteApplications: typeof websiteApplications;
  websiteMembers: typeof websiteMembers;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};

