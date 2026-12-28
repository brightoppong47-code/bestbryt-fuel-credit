# Admin Settings: Users and Branches

This interface update builds on migration/remove-hercules-auth at 89ad9e931f54e70bd87ac6d047a6af801d59f846. It must be reviewed with that branch's account-management and team-activity backend before release.

## Result

Settings defaults to Users while preserving existing ?tab=team links. Users embeds the existing team directory with search, roles, assigned branches, account controls, activity reports and audit history. Branches has its own persistent ?tab=branches section for search, status filtering, add, edit, and explicit confirmation of status changes. Tabs wrap on small screens.

Shared user dialogs live in TeamDialogs to avoid a circular dependency between Settings and Team. The /team route remains available. User activity selection remounts when selecting a different person. Search has a no-results message. Non-admin users cannot mount these private directories.

Branch codes and numbering sequences cannot be edited through this interface. Assignment counts derive from user assignments and explicitly exclude all-branch roles. They include suspended assigned accounts. Marking a branch inactive does not suspend users or delete records. Existing backend rules remain authoritative.

## Validation status

Commands, builds, automated tests, workflow dispatches and deployments were not run, as requested. Source and API contracts were reviewed through GitHub. Automated regression cases were added for Settings routing and access, embedded Users, empty search, and branch filtering, editing, creation, confirmation and errors. Passing tests and runtime/mobile browser verification remain required before release.

## Review checklist

- Confirm existing /settings?tab=team opens Users and /settings?tab=branches opens Branches after refresh.
- Check all visible Users actions with the migration branch's existing security protections.
- Confirm non-admin sessions cannot read private team data or edit branch state.
- Verify account status changes still require a reason and retain history.
- Test long names and email addresses at phone width.
- Confirm branch edits retain code, sequence and existing financial relationships.
- Verify inactive branch assignment handling and existing staff access.
- Run the prepared regression tests and TypeScript/build checks only when command execution is authorised.
- Do not merge this directly to main or publish before the authentication migration and interface review are complete.

## Interface review follow-up

- Branch cards link to the matching user filter. The filter stays in the URL, and a clear action resets all directory filters.
- Per-user account history is available beside the activity button.
- User creation and role assignment share validation for loaded, active branches and risk zones of up to 50 branches.
- Saving locks the affected forms and prevents closing them through their normal controls until completion.
- User, role, credential and branch dialogs scroll within small phone screens.
- Empty activity results and branch loading failures have explicit messages.
- Prepared follow-up regression cases cover branch shortcuts, filter reset, assignment validation and pending saves. These cases have not been executed.

## Final source review

Branch labels, directory filters and branch assignment counts now use the same role-specific assignment semantics as the backend. Staff use only their single branch. Risk managers use their branch zone, including an explicitly empty zone, with the legacy single-branch fallback only when no zone field exists. This avoids displaying stale branch fields as current permissions.

No PR review comments or validation runs were present for commit 99020f501fd3b96f3954bc80dd7917a8154801b8 at the time of review. This is not a passing validation result. No commands or workflows were launched.

The next release gate is isolated automated testing of the PR head. Running GitHub checks requires clarification of the user's no-command instruction. Keep this PR draft and leave production unchanged until those checks are authorised and pass.
