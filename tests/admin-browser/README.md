# Isolated admin Settings browser checks

This harness mounts the actual Settings, Team, BranchManagement and account-dialog components. Only the Convex hooks imported by application source are replaced with in-memory dummy fixtures in this Vite configuration. Production Vite configuration, authentication and deploy outputs remain unchanged.

The tests run on GitHub in Chromium desktop and phone viewports. Outbound browser requests are blocked, no secrets are loaded, and no Convex deployment is contacted. Account, role and branch operations change only temporary fixtures. These checks verify interface behaviour and layout, not production backend authorisation, actual sign-in/session revocation, SMS, backup/restore or live database migration.

Screenshots, traces and an HTML report are kept as workflow artifacts with dummy data only. The harness has its own root outside src and is not a production entry point. Playwright is installed only in the disposable runner after the locked application dependencies have installed.
