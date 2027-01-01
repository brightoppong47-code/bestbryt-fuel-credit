# Paystack sandbox preparation

This change provides an **owner-only** test checkout under **Settings → Paystack testing**. It does not enable public customer repayments. Paystack approval is still pending. No secret is included in the repository, frontend, backups or test reports.

## Secure configuration

Use a development Convex deployment and its staff-app preview first. In that deployment's Environment Variables screen enter these values directly, without putting credentials in chat:

- `PAYSTACK_TEST_SECRET_KEY`: the `sk_test_…` key from Paystack's **Test Mode** API configuration.
- `PAYSTACK_TEST_ENABLED`: `true`.
- `PAYSTACK_TEST_WEBHOOK_SECRET`: optional `whsec_…` test signing secret if the dashboard offers the new signing-secret setting. Once configured, legacy signatures are rejected. Older API settings use HMAC-SHA512 with the test API key and `x-paystack-signature`.

Configure the **Test Webhook URL** to `https://<development-deployment>.convex.site/paystack/test-webhook`. Use the HTTP Actions `.convex.site` URL, not the `.convex.cloud` API URL. For a production test rehearsal (separate authorization), the URL would be `https://blissful-hawk-149.convex.site/paystack/test-webhook`.

Checkout currently returns to `https://fuel.bestbrytventures.com/settings?tab=payments` plus Paystack's reference query parameter. The admin can also check a test from its originating preview's recent-test list without following the callback. Before any rehearsal, deploy the backend first and the matching admin frontend second. Keep public repayments unavailable.

## Verification

The owner starts a sandbox checkout with an email and an amount from GH₵1 to GH₵1,000. They complete the provider's test flow themselves. Signed webhooks durably schedule server-to-server verification; the admin can also press **Check test status**. Returning from checkout alone cannot confirm success. Verification checks test domain, currency GHS, exact pesewa amount, reference and provider transaction ID. References are server-generated, initialization retries share one request, provider IDs cannot be reused, and repeated success is idempotent. Checkout redirects are restricted to `https://checkout.paystack.com`.

`paystack_tests` stores sandbox evidence only. It is intentionally excluded from business backups, customer history, financial reconciliation, receipts, debt allocations and Smart Trading. Restore of a business backup does not touch it. A test success never changes `payments`, `transactions` or trading records. Live keys and live-domain responses are rejected regardless of activation status.

## Before live customer payments

This release is not a live-payment implementation. After Paystack approves the correctly described fuel-credit business and confirms its payout account, add a separate live integration: private customer-owned payment intents; authenticated customer checkout; atomic allocation through the existing repayment calculation; globally unique provider references; refund/overpayment review; fees and net settlement tracking; branch-scoped reconciliation; durable webhook retry/recovery monitoring; safe backup/restore protection; and complete customer receipts/history. Test all of these without writing real customer repayments before enabling live checkout. Do not enable public payment buttons or apply test transactions to debts.

References: https://paystack.com/docs/payments/accept-payments/ ; https://paystack.com/docs/payments/verify-payments/ ; https://paystack.com/docs/payments/webhooks/
