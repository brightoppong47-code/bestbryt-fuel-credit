# Online fuel request tokens

A verified online customer requests fuel on bestbrytventures.com and receives a BBV token. Refreshing preserves a pending token; legacy pending requests receive one on refresh. Creating a request creates no fuel credit.

Admin and the assigned branch secretary open Fuel Request Tokens, enter the token and review the official customer account, phone, Ghana Card number, vehicle, address, outstanding balance, branch, online GPS and selfie verification. Other roles and branches cannot look up these details.

After acknowledging review, Continue to fuel issue opens the existing issue form with the customer and requested amount fixed. The usual interest collection, rate and arrears checks apply. Saving issues the credit, queues the existing trading integration and consumes the token in one mutation. Identical retries return the same credit. Rejected, used and ineligible tokens cannot issue again. Manual issuance for a customer with a pending online request requires the matching token.

Tokens are request references and never replace authenticated staff permissions. They remain valid until issued or rejected. Backups preserve tokens and links; restore rejects duplicate tokens or reopening a used token.

Release backend and staff app before the public website. Tests use isolated records and mocked website API responses; no production fuel credit is created by verification.
