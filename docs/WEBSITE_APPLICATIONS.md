# BEST BRYT public website integration

The website at bestbrytventures.com will submit requests to this existing Convex deployment using `websiteApplications:submit`. This adds two tables, an owner-only Website Applications inbox, status review history, bounded pagination and Full Backup support. It changes no existing customer, principal, interest, penalty, payment, role or branch fields.

Public requests create only pending website applications and private photo storage. Approval records an owner's review; it does not register a customer, issue fuel, collect payment or queue a Smart Trading request. After identity checks, the owner uses the existing customer registration page and existing fuel issuance flow. Application review does not notify applicants automatically.

The public action validates Ghana phone numbers, amount precision, consent, location and photo type/size. A random request token bound to a payload digest protects retries. Concurrent identical submissions retain one application and one photo. A normalized phone can submit at most three requests in a rolling day. Photos and applicant data require the existing owner session to read; unassigned and non-owner accounts cannot use the inbox.

Full Backup includes both new tables and validates photo/user references on restore. Existing version 2.0 backups remain accepted when no website records would be omitted; otherwise restoring an older backup fails before any writes.

## Release sequence

1. Keep `WEBSITE_APPLICATIONS_ENABLED` unset or `false` while reviewing and testing. All tests use convex-test and dummy records, not the production database.
2. Create a verified backup of the existing Convex production database. The owner confirmed all business records are in the existing Fuel App, so this release requires no historical AppDeploy data import. Keep the old website source archive for recovery.
3. Review the additive schema and both website pull requests. Deploy this backend first with intake disabled, then deploy the Fuel App frontend so its owner can see Website Applications. Existing credentials and branch rules continue to apply.
4. Verify the staff portal at `https://fuel.bestbrytventures.com/` and the backend connection before website cutover. The existing Pages workflow identifies `https://blissful-hawk-149.convex.cloud` as production.
5. After production backend verification, set `WEBSITE_APPLICATIONS_ENABLED=true` in that Convex deployment and enable intake in the public website's `website/config.mjs`. Never put a deployment key in the public website.
6. Publish the approved website artifact, then connect bestbrytventures.com in GitHub Pages and update only the apex/www DNS records required by GitHub. Keep other application subdomains intact.

Retain the original AppDeploy application until the new public site is verified. No AppDeploy export/import, production deployment, environment change or DNS edit is performed by this PR.
