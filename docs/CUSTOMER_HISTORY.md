# Online customer history

After SMS sign-in, customers can open My history & balance. Verified accounts linked to the matching Fuel App customer receive a read-only balance summary and paginated fuel credits, payments and online request records. Inactive customers retain access to their debt history.

The server derives customer identity from the hashed website session; browsers cannot select a driver ID. Unverified, revoked, expired, mismatched-phone and transferred links cannot access financial records. Only selected customer-facing fields are returned, excluding staff notes and staff identities.

Outstanding balances reuse adjustedBalance and the configured staff interest/penalty rate, including corrections, waivers, Sunday exclusions and penalty pauses. Settled records contribute no outstanding debt. Due dates display in Ghana time, with overdue amounts highlighted. Recorded repayments exclude upfront interest, which is identified on each credit.

History clears on sign-out and before refresh failures; response generation guards prevent late responses from repopulating history after a session changes. No history query writes payments, loans or trading records. Release Convex before the public website.
