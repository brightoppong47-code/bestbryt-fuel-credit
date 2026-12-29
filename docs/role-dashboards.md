# Role-scoped dashboards

Adds a Dashboard home for Admin, Staff, Branch Secretary, Risk Manager and Financial Officer, using existing role and branch grants. No additional account access is granted.

Counts include total/active/inactive customers, distinct customers owing, distinct overdue customers, customers due today, and the current user's registered customers split by status. Inactive customers' debts remain included. Active/inactive follows the saved isActive status, not an inferred inactivity period.

Outstanding balances reuse adjustedBalance. A customer with several credits counts once. Today's Ghana-date fuel credits and repayments use date indexes without the old 200-credit cutoff. Repayments recorded are labelled separately from verified cash/handovers. Attention rows aggregate each customer's debts, prioritise overdue customers and return at most five.

Branch selection is verified on the server. Staff and Branch Secretaries stay in their assigned branch; Risk Managers stay in their explicitly assigned zone, including empty-zone denial. Admin and Finance retain their existing global scope. Personal registrations and all displayed customers must remain inside the selected scope. Queries reject anonymous, disabled and expired accounts.

Quick actions follow existing page access: Finance has no operational issuance/registration buttons or inaccessible customer-profile links; Risk has risk/customer shortcuts. All roles can reach / and have Dashboard navigation. A new payment date index is additive. No financial records, credentials or branch grants are modified.

CI uses isolated test authentication and in-memory browser fixtures. This change does not resolve the separately reported live InvalidAccountId issue. No production access is needed to implement or test these dashboards. Keep unpublished until approved.
