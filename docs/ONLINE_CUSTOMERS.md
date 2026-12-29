# Verified online customers

Customers use their Ghana phone number and a six-digit mNotify SMS code. This is independent of staff Convex Auth accounts. Customer sign-in cannot create staff users or grant staff roles.

Codes expire after five minutes, allow five incorrect attempts and are consumed atomically once. Sends require a 60-second interval, at most five per phone per hour and at most 100 overall per hour. SMS calls do not retry automatically. OTP codes use keyed hashes with a separate secret. Customer session tokens are random, stored as hashes on the server, expire after 24 hours and can be revoked by sign-out. Hourly bounded cleanup removes expired credentials; credentials are excluded from Full Backups.

After SMS sign-in, a customer submits their name, vehicle, chosen active branch, operating area, selfie, consent and either current browser coordinates or a manually entered GPS code. Browser GPS coordinates are displayed as coordinates, not converted into an invented GhanaPost code. The registration is pending and fuel requests are blocked on the server.

Submission creates in-app notifications for active admins (owner role) and Risk Managers assigned to that branch. Either an admin or an assigned Risk Manager may verify or reject, with a recorded note. Other branches and staff roles cannot review. Verification requires linking an existing active customer with the same phone number and branch; complete the normal Fuel App registration if needed. This retains existing Ghana Card, branch, and registration procedures. Customers can refresh their website account status and correct rejected registrations.

A verified customer can submit a fuel amount to the branch request queue. These requests never issue fuel, create payments, create debt or fund Smart Trading. Normal fuel issuance remains in the existing credit workflow. The reviewer may subsequently link the matching issued credit and mark the request fulfilled, or reject it with a note. Duplicate request keys return the original request, a second pending request is blocked and an issued credit cannot fulfil two requests. Existing financial records remain the source of truth.

## Release sequence

1. Run the full app tests, Convex type check, frontend build, website unit tests and isolated mocked browser tests. Browser tests must never send real SMS or connect to production records.
2. Deploy the compatible backend before either frontend. Preserve existing records and take a fresh Full Backup before deployment.
3. In production Convex, verify the existing `MNOTIFY_API_KEY` and approved `MNOTIFY_SENDER_ID`. Set `WEBSITE_OTP_SECRET` to a securely generated secret of at least 32 characters using secure environment settings. Never commit its value or put it in a website bundle.
4. Deploy the Fuel App frontend so admin and Risk Managers have the Online Customers inbox.
5. Confirm HTTPS works on bestbrytventures.com. Set backend `WEBSITE_MEMBERS_ENABLED=true`, and publish the public frontend with `membersEnabled: true`. Keep the old anonymous application intake disabled; it rejects submissions whenever member accounts are enabled.
6. Verify an authorized phone sign-in and review flow without issuing test debt. SMS delivery uses the existing mNotify balance and sender approval.

The public portal flag is prepared for activation in the website PR. Keep that PR unmerged until backend configuration and deployment are ready. The backend defaults to disabled until WEBSITE_MEMBERS_ENABLED is explicitly set to true. No production SMS or business records are used by automated validation. The existing GitHub deployment key cannot read environment settings; check their presence through the authorized Convex dashboard instead of widening its permissions.

## mNotify OTP delivery

Customer sign-in uses mNotify's dedicated `/api/send/otp` endpoint. The sender must be approved for OTP traffic; an approved regular SMS sender alone is insufficient. Set `MNOTIFY_OTP_SENDER_ID` to a separately approved OTP sender if needed. Ordinary Fuel App notifications continue using `MNOTIFY_SENDER_ID` and the existing normal SMS helper.

Official provider documentation: https://readthedocs.mnotify.com/ (Sender ID Registration, Check Sender ID Status, SMS OTP and Check SMS Balance).

The internal `websiteMembers:providerReadiness` action checks the configured sender's approval/OTP status and SMS balance using read-only provider endpoints. It sends no messages, modifies no provider settings, and returns no API keys, codes, recipients or raw provider messages. OTP failure logs include only sanitized status and numeric provider response details. Sending remains a single attempt with no automatic fallback to normal SMS and no automatic retry.
