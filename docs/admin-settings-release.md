# Admin Settings release preparation

Feature head before release wiring: 139616cfa5e0c2802c6e3b31461f4a5c194fdc52.

## Scope and dependency
PR #22 targets migration/remove-hercules-auth. Main at 075248517fceecdde3ef3b63a9c4af05811aa90b does not include that authentication and team-management dependency. Publishing the full branch includes both the login/team changes and the Users/Branches interface; it is not an interface-only main release.

GitHub Actions history shows the latest recorded successful Pages run as 47646648677 (main 0752485) and backend run as 47574312190 (main 8169fcb). This records GitHub activity, not deployments performed outside GitHub.

## Coordinated publication
The prepared workflow builds/tests the frontend first. After that succeeds, Pages calls the reusable backend workflow at the same release revision. Backend tests and Convex deployment must succeed before the Pages publish job starts. Independent automatic backend pushes are removed to prevent duplicate concurrent deployment. Manual backend deployment remains main-only. In-progress coordinated releases are not automatically cancelled by a newer push.

These workflow edits on the feature branch cannot publish production. A future approved main merge triggers the coordinated release.

## Verification and recovery
Before publication, confirm the combined release scope and preserve a current production backup. Deploy without running migrations that delete or reset accounts, branch assignments or financial records. Check sign-in, branch selection, admin Users/Branches and a staff restricted account after publication; do not create financial transactions as a smoke test. If backend deployment fails, frontend publication stops. If frontend publication fails after backend success, keep the existing frontend and investigate; do not reset the database. A frontend rollback must remain compatible with the password-auth backend, rather than reverting blindly to the old Hercules-auth main version.

## Test limitations
The interface has 210 passing unit tests on Node 22 and 24, backend/frontend type checks and builds, plus 20 Chromium desktop/phone scenarios against in-memory fixtures. Browser scenarios do not establish deployed authentication or backend integration. Workflow syntax is checked separately in GitHub CI. Production publication requires approval for the concrete combined release.
