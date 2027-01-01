import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  ...authTables,
  // Disposable sandbox evidence only; excluded from business backups and totals.
  paystack_tests: defineTable({ ownerId: v.id("users"), requestId: v.string(), reference: v.string(), email: v.string(), amountPesewas: v.number(),
    status: v.union(v.literal("pending"), v.literal("success"), v.literal("failed")), createdAt: v.number(), checkoutUrl: v.optional(v.string()),
    providerId: v.optional(v.string()), verifiedAt: v.optional(v.number()), nextVerifyAt: v.optional(v.number()), verifyAttempts: v.number(), verificationQueued: v.optional(v.boolean()),
  }).index("by_owner_request", ["ownerId", "requestId"]).index("by_reference", ["reference"]).index("by_owner_time", ["ownerId", "createdAt"]).index("by_provider_id", ["providerId"]),
  website_members: defineTable({
    phone: v.string(), status: v.union(v.literal("new"), v.literal("pending"), v.literal("verified"), v.literal("rejected")),
    fullName: v.optional(v.string()), vehicleType: v.optional(v.string()), vehicleNumber: v.optional(v.string()),
    location: v.optional(v.string()), gpsAddress: v.optional(v.string()), gpsLatitude: v.optional(v.number()), gpsLongitude: v.optional(v.number()), gpsAccuracy: v.optional(v.number()),
    branchId: v.optional(v.id("branches")), selfieStorageId: v.optional(v.id("_storage")),
    driverId: v.optional(v.id("drivers")), consentAt: v.optional(v.number()), submittedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.id("users")), reviewedAt: v.optional(v.number()), reviewNote: v.optional(v.string()), profileHash: v.optional(v.string()),
  }).index("by_phone", ["phone"]).index("by_status", ["status"]).index("by_branch_status", ["branchId", "status"]),
  website_otp: defineTable({ phone: v.string(), codeHash: v.string(), salt: v.string(), expiresAt: v.number(), createdAt: v.number(), attempts: v.number(), consumed: v.boolean(), delivery: v.string() })
    .index("by_phone_time", ["phone", "createdAt"]).index("by_time", ["createdAt"]),
  website_sessions: defineTable({ memberId: v.id("website_members"), tokenHash: v.string(), expiresAt: v.number(), revoked: v.boolean() }).index("by_token", ["tokenHash"]).index("by_member", ["memberId"]).index("by_expiry", ["expiresAt"]),
  website_notifications: defineTable({ recipientId: v.id("users"), memberId: v.id("website_members"), branchId: v.id("branches"), kind: v.string(), createdAt: v.number(), readAt: v.optional(v.number()) })
    .index("by_recipient", ["recipientId"]).index("by_member", ["memberId"]),
  website_member_reviews: defineTable({ memberId: v.id("website_members"), actorId: v.id("users"), status: v.string(), note: v.string(), occurredAt: v.number(), driverId: v.optional(v.id("drivers")) }).index("by_member", ["memberId"]),
  website_fuel_requests: defineTable({ token: v.optional(v.string()), memberId: v.id("website_members"), driverId: v.id("drivers"), branchId: v.id("branches"), requestId: v.string(), amountGhs: v.number(), status: v.union(v.literal("pending"), v.literal("fulfilled"), v.literal("rejected")), createdAt: v.number(), transactionId: v.optional(v.id("transactions")), reviewedBy: v.optional(v.id("users")), reviewNote: v.optional(v.string()), reviewedAt: v.optional(v.number()) })
    .index("by_member", ["memberId"]).index("by_branch", ["branchId"]).index("by_request", ["memberId", "requestId"]).index("by_transaction", ["transactionId"]).index("by_token", ["token"]).index("by_driver_status", ["driverId", "status"]),
  // Public requests await owner review; they never issue fuel or create debt.
  website_applications: defineTable({
    requestId: v.string(), payloadHash: v.string(), reference: v.string(),
    fullName: v.string(), phone: v.string(), businessName: v.string(),
    vehicleType: v.string(), vehicleNumber: v.string(), location: v.string(),
    gpsAddress: v.string(), gpsLatitude: v.optional(v.number()),
    gpsLongitude: v.optional(v.number()), gpsAccuracy: v.optional(v.number()),
    creditAmount: v.number(), fuelFrequency: v.string(), notes: v.string(),
    selfieStorageId: v.id("_storage"), consentAt: v.number(),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    submittedAt: v.number(), reviewedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.id("users")), reviewNote: v.optional(v.string()),
  }).index("by_request", ["requestId"])
    .index("by_status_time", ["status", "submittedAt"])
    .index("by_phone_time", ["phone", "submittedAt"]),
  website_application_events: defineTable({
    applicationId: v.id("website_applications"), actorId: v.id("users"),
    previousStatus: v.string(), status: v.string(), note: v.string(), occurredAt: v.number(),
  }).index("by_application", ["applicationId"]),
  users: defineTable({
    tokenIdentifier: v.string(),
    loginMethod: v.optional(v.literal("password")),
    accountDisabled: v.optional(v.boolean()),
    accountDisabledAt: v.optional(v.number()),
    accountDisabledBy: v.optional(v.id("users")),
    credentialsUpdatedAt: v.optional(v.number()),
    lastObservedAt: v.optional(v.number()),
    lastPasswordLoginAt: v.optional(v.number()),

    image: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    role: v.union(
      v.literal("owner"),
      v.literal("staff"),
      v.literal("branch_secretary"),
      v.literal("risk_manager"),
      v.literal("financial_officer"),
    ),
    branchIds: v.optional(v.array(v.id("branches"))),
    // Branch assigned to this user (required for branch_secretary)
    branchId: v.optional(v.id("branches")),
  })
    .index("email", ["email"])
    .index("phone", ["phone"])
    .index("by_token", ["tokenIdentifier"])
    .index("by_role", ["role"]),

  team_activity: defineTable({
    actorId: v.id("users"),
    branchId: v.optional(v.id("branches")),
    occurredAt: v.number(),
    kind: v.string(),
    description: v.string(),
    sourceKey: v.optional(v.string()),
    subjectUserId: v.optional(v.id("users")),
    driverId: v.optional(v.id("drivers")),
    transactionId: v.optional(v.id("transactions")),
    amountGhs: v.optional(v.number()),
    details: v.optional(v.string()),
  }).index("by_actor_time", ["actorId", "occurredAt"])
    .index("by_time", ["occurredAt"])
    .index("by_source", ["sourceKey"]),

  account_management_logs: defineTable({
    userId: v.id("users"),
    performedBy: v.id("users"),
    action: v.union(
      v.literal("email_changed"),
      v.literal("password_reset"),
      v.literal("account_disabled"),
      v.literal("account_reactivated")
    ),
    previousEmail: v.optional(v.string()),
    newEmail: v.optional(v.string()),
    reason: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_date", ["createdAt"]),

  password_recovery_limits: defineTable({
    userId: v.id("users"),
    windowStartedAt: v.number(),
    lastRequestedAt: v.number(),
    count: v.number(),
  }).index("by_user", ["userId"]),

  complaints: defineTable({
    driverId: v.id("drivers"), branchId: v.id("branches"),
    category: v.union(v.literal("vehicle_fault"), v.literal("other")),
    description: v.string(), status: v.union(v.literal("open"), v.literal("resolved")),
    reportedBy: v.id("users"), createdAt: v.string(),
    resolution: v.optional(v.string()), resolvedBy: v.optional(v.id("users")), resolvedAt: v.optional(v.string()),
  }).index("by_branch", ["branchId"]).index("by_driver", ["driverId"]),

  // Pre-assigned roles for users who haven't signed in yet.
  // When a new user logs in, updateCurrentUser checks this table by email
  // and assigns the pre-set role instead of defaulting to "staff".
  invited_users: defineTable({
    email: v.string(),           // lowercase, used for matching on first login
    role: v.union(
      v.literal("owner"),
      v.literal("staff"),
      v.literal("branch_secretary"),
      v.literal("risk_manager"),
      v.literal("financial_officer"),
    ),
    name: v.optional(v.string()), // display name set by admin
    createdBy: v.id("users"),
    createdAt: v.string(),
    // Filled in once the user signs in for the first time
    acceptedAt: v.optional(v.string()),
    acceptedByUserId: v.optional(v.id("users")),
  }).index("by_email", ["email"]),

  // Branches / stations
  branches: defineTable({
    name: v.string(),          // e.g. "Kumasi Central"
    code: v.string(),          // e.g. "KMS" — used in account number
    location: v.optional(v.string()),
    isActive: v.boolean(),
    nextSequence: v.number(),  // atomic counter for account numbers
    createdBy: v.id("users"),
  }).index("by_code", ["code"]),

  branch_cash_counts: defineTable({
    branchId: v.id("branches"), amountGhs: v.number(), note: v.string(),
    countedAt: v.number(), recordedBy: v.id("users"),
    actorName:v.optional(v.string()),actorEmail:v.optional(v.string()),actorRole:v.optional(v.string()),
  }).index("by_branch_time", ["branchId", "countedAt"]),

  drivers: defineTable({
    smartTradingCode: v.optional(v.string()),
    pausedTradingAt: v.optional(v.number()),
    // Identity
    ghanaCardNumber: v.optional(v.string()), // Optional for existing customers
    fullName: v.string(),
    phone: v.string(),
    address: v.string(),
    // Vehicle
    vehicleType: v.string(),
    vehiclePlate: v.string(),
    // Location
    gpsLatitude: v.number(),
    gpsLongitude: v.number(),
    gpsAddress: v.optional(v.string()),
    // Photo
    photoStorageId: v.optional(v.id("_storage")),
    // Witness
    witnessName: v.optional(v.string()),
    witnessPhone: v.optional(v.string()),
    // Account
    accountNumber: v.string(),   // e.g. "BBV-KMS-000001"
    branchId: v.id("branches"),
    sequenceNumber: v.number(),  // the raw counter for this branch
    // Meta
    notes: v.optional(v.string()),
    isActive: v.boolean(),
    registeredBy: v.id("users"),
  })
    .index("by_name", ["fullName"])
    .index("by_account_number", ["accountNumber"])
    .index("by_smart_trading_code", ["smartTradingCode"])
    .index("by_branch", ["branchId"])
    .index("by_registrar", ["registeredBy"]),

  smart_trading_connection: defineTable({
    key: v.string(), requestUrl: v.string(), bridgeSecret: v.string(), sitesToken: v.string(),
    updatedBy: v.id("users"), updatedAt: v.string(),
  }).index("by_key", ["key"]),

  smart_trading_counters: defineTable({ key: v.string(), nextSequence: v.number() })
    .index("by_key", ["key"]),

  // Registration requests are separate from issued fuel and customer balances.
  smart_trading_requests: defineTable({
    previousRequestId: v.optional(v.id("smart_trading_requests")),
    previousCreditId: v.optional(v.id("transactions")),
    afterDriverPause: v.optional(v.boolean()),
    driverId: v.id("drivers"),
    tradingCode: v.string(),
    branchId: v.id("branches"),
    vehicleType: v.string(),
    requestedAmountGhs: v.number(),
    createdBy: v.id("users"),
    createdAt: v.string(),
    transactionId: v.optional(v.id("transactions")),
    nextActivityAt: v.optional(v.number()),
    lastActivityHash: v.optional(v.string()),
    activityError: v.optional(v.string()),
    deliveryStatus: v.union(v.literal("queued"), v.literal("delivered")),
    nextAttemptAt: v.number(),
    attempts: v.number(),
    deliveredAt: v.optional(v.string()),
    lastError: v.optional(v.string()),
  }).index("by_driver", ["driverId"])
    .index("by_delivery", ["deliveryStatus", "nextAttemptAt"])
    .index("by_transaction", ["transactionId"])
    .index("by_activity", ["nextActivityAt"]),

  // Each fuel credit issued to a driver
  transactions: defineTable({
    // Restore may allocate a new local ID; the external trading credit keeps its original ID.
    tradingSourceCreditId: v.optional(v.id("transactions")),
    driverId: v.id("drivers"),
    issuedBranchId: v.optional(v.id("branches")),
    // Amounts
    fuelAmountGhs: v.number(),
    interestGhs: v.number(),
    interestRatePercent: v.optional(v.number()),
    totalOwedGhs: v.number(),
    // Whether interest was collected from the driver upfront (at time of issuing)
    interestCollectedUpfront: v.optional(v.boolean()),
    // Timing
    issuedAt: v.string(),
    dueAt: v.string(),
    // Status
    status: v.union(
      v.literal("pending"),
      v.literal("paid"),
      v.literal("overdue"),
    ),
    // Owner adjustments are additive and preserve original issued amounts.
    principalAdjustmentGhs: v.optional(v.number()),
    interestAdjustmentGhs: v.optional(v.number()),
    penaltyAdjustmentGhs: v.optional(v.number()),
    penaltyWaivedThrough: v.optional(v.string()),
    // Penalties
    penaltyGhs: v.number(),
    lastPenaltyCalculatedAt: v.optional(v.string()),
    // Penalty pause: if set, no penalty accrues until this ISO timestamp
    penaltyPausedUntil: v.optional(v.string()),
    penaltyPausedAt: v.optional(v.string()),
    penaltyPausedBy: v.optional(v.id("users")),
    penaltyPauseReason: v.optional(v.string()),
    // Payment tracking
    amountPaidGhs: v.optional(v.number()),   // running total of all payments received
    paidAt: v.optional(v.string()),
    paidBy: v.optional(v.id("users")),
    notes: v.optional(v.string()),
    issuedBy: v.id("users"),
  })
    .index("by_driver", ["driverId"])
    .index("by_status", ["status"])
    .index("by_issued_at", ["issuedAt"])
    .index("by_issuer_date", ["issuedBy", "issuedAt"]),

  // Append-only record of owner corrections; do not edit payment receipts.
  transaction_adjustments: defineTable({
    transactionId: v.id("transactions"),
    driverId: v.id("drivers"),
    component: v.union(v.literal("principal"), v.literal("interest"), v.literal("penalty")),
    deltaGhs: v.number(),
    previousAdjustmentTotalGhs: v.number(),
    newAdjustmentTotalGhs: v.number(),
    reason: v.string(),
    actorId: v.id("users"),
    actorName: v.optional(v.string()), actorEmail: v.optional(v.string()), actorRole: v.optional(v.string()),
    createdAt: v.string(),
  }).index("by_transaction", ["transactionId"]).index("by_created_at", ["createdAt"]),

  // Individual payment records (each partial or full payment on a transaction)
  payments: defineTable({
    dailyPenaltyGhs: v.optional(v.number()),
    principalGhs: v.optional(v.number()),
    interestGhs: v.optional(v.number()),
    penaltyGhs: v.optional(v.number()),
    branchId: v.optional(v.id("branches")),
    transactionId: v.id("transactions"),
    driverId: v.id("drivers"),
    amountGhs: v.number(),
    note: v.optional(v.string()),
    recordedBy: v.id("users"),
    recordedAt: v.string(),
    // Optional for compatibility with existing production payment records.
    paymentMethod: v.optional(v.union(v.literal("cash"), v.literal("company_momo"), v.literal("staff_momo"))),
    externalReference: v.optional(v.string()),
    receiptNumber: v.optional(v.string()),
    reconciliationStatus: v.optional(v.union(v.literal("pending"), v.literal("verified"), v.literal("disputed"))),
    reconciledBy: v.optional(v.id("users")),
    reconciledAt: v.optional(v.string()),
  })
    .index("by_transaction", ["transactionId"])
    .index("by_driver", ["driverId"])
    .index("by_recorder_date", ["recordedBy", "recordedAt"])
    .index("by_recorded_at", ["recordedAt"]),

  // Separate movement of staff-held money to the business. A handover is NOT a customer payment.
  collection_handovers: defineTable({
    branchId: v.id("branches"),
    collectionDate: v.optional(v.string()), // Date of collections settled; optional for historical handovers.
    staffId: v.id("users"),
    amountGhs: v.number(),
    method: v.union(v.literal("cash"), v.literal("company_momo")),
    externalReference: v.optional(v.string()),
    recordedAt: v.string(),
    recordedBy: v.id("users"),
    status: v.union(v.literal("pending"), v.literal("verified"), v.literal("disputed")),
    verifiedBy: v.optional(v.id("users")),
    verifiedAt: v.optional(v.string()),
    note: v.optional(v.string()),
  })
    .index("by_branch", ["branchId"])
    .index("by_staff", ["staffId"])
    .index("by_recorded_at", ["recordedAt"]),

  // Immutable reconciliation decisions: append new records rather than overwrite history.
  collection_reconciliation_events: defineTable({
    branchId: v.id("branches"),
    paymentId: v.optional(v.id("payments")),
    handoverId: v.optional(v.id("collection_handovers")),
    action: v.union(v.literal("verify"), v.literal("dispute"), v.literal("correct")),
    note: v.string(),
    actorId: v.id("users"),
    actorName: v.optional(v.string()), actorEmail: v.optional(v.string()), actorRole: v.optional(v.string()),
    occurredAt: v.string(),
  })
    .index("by_branch", ["branchId"])
    .index("by_payment", ["paymentId"])
    .index("by_handover", ["handoverId"]),

  // End-of-day reports submitted by branch secretaries
  eod_reports: defineTable({
    branchId: v.id("branches"),
    submittedBy: v.id("users"),
    // The calendar date this report covers: YYYY-MM-DD in local time
    reportDate: v.string(),
    submittedAt: v.string(),
    // Stats computed at close-of-day
    customersServed: v.number(),    // unique drivers who received a credit today
    creditsIssuedCount: v.number(), // number of new credits issued
    creditsIssuedGhs: v.number(),   // total fuel amount issued
    interestCollectedGhs: v.number(), // interest earned today
    paymentsReceivedCount: v.number(),
    paymentsReceivedGhs: v.number(),  // total cash received
    penaltiesCollectedGhs: v.number(), // penalty amounts received in payments today
    notes: v.optional(v.string()),
  })
    .index("by_branch", ["branchId"])
    .index("by_date", ["reportDate"])
    .index("by_branch_date", ["branchId", "reportDate"]),

  // Log of every SMS / WhatsApp message sent
  message_logs: defineTable({
    transactionId: v.optional(v.id("transactions")),
    driverId: v.id("drivers"),
    phone: v.string(),
    channel: v.union(v.literal("sms"), v.literal("whatsapp")),
    messageType: v.union(
      v.literal("balance_due"),
      v.literal("payment_received"),
      v.literal("overdue_notice"),
      v.literal("broadcast"),
    ),
    body: v.string(),
    success: v.boolean(),
    error: v.optional(v.string()),
    sentAt: v.string(),
    requestId: v.optional(v.string()),
    sentBy: v.optional(v.id("users")),
    provider: v.optional(v.string()),
    providerId: v.optional(v.string()),
    submissionStatus: v.optional(v.union(v.literal("submitting"), v.literal("submitted"), v.literal("failed"), v.literal("unknown"))),
  })
    .index("by_driver", ["driverId"])
    .index("by_transaction", ["transactionId"])
    .index("by_sent_at", ["sentAt"])
    .index("by_request_id", ["requestId"]),
  // Global app settings — single document, keyed by "global"
  app_settings: defineTable({
    key: v.string(),              // always "global"
    interestRatePercent: v.optional(v.number()),
    logoStorageId: v.optional(v.id("_storage")),
    logoBrandVersion: v.optional(v.string()),
  }).index("by_key", ["key"]),
});

