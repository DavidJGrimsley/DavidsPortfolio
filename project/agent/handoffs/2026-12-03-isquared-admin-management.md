# iSquared visitor administration dashboard

Status: READY FOR IMPLEMENTATION
Task mapping: Unmapped. The control roadmap has no exact checkbox for this request; do not alter an unrelated checkbox.
Task source: David's request on 2026-12-03 and his screenshot describing the existing `/iSquared/admin/` dashboard. The screenshot is reference material, not an independent authorization for deployment or additional actions.

## Repository and base

- Workspace: `F:/ReactNativeApps/DavidsPortfolio-i2Workspace` (i² container).
- Source repository: `https://github.com/DavidJGrimsley/DavidsPortfolio`.
- Control repository: `F:/ReactNativeApps/DavidsPortfolio-i2Workspace/project`, remote `git@github.com:DavidJGrimsley/DavidsPortfolio-project.git`, [control repository](https://github.com/DavidJGrimsley/DavidsPortfolio-project); roadmap `todo.md`.
- Branch: `feature/isquared-admin-management`.
- Worktree: `F:/ReactNativeApps/DavidsPortfolio-i2Workspace/DavidsPortfolio-feature-isquared-admin-management`.
- Base at creation: `origin/main`, commit `a4c220910ecd6cb3fecf38eb238d135e6a370814`; the base commit merges [PR #88](https://github.com/DavidJGrimsley/DavidsPortfolio/pull/88) to main. No unmerged PR is a dependency.
- Dependencies: the current iSquared admin authentication, existing beta service and persistent beta database. No separate roadmap dependency is declared.
- Recommended worker: Tier 3 — a high-judgment coding model — admin authorization, secrets, persistent data and session revocation cross UI/server boundaries. Select an available model; do not assume a specific provider is available.

## User's goal

David wants to manage visitors through the admin page without having to use a terminal for ordinary administration. The screenshot says the dashboard already lists and deletes testers and switches access globally, while creation, personal messages, code rotation and individual enable/disable still require SSH. Verify that baseline in code; the existing service supports these operations, but dashboard routes and controls still need to be implemented.

## Required behavior

1. Create a visitor/tester from the admin page, with a name, a generated code or a manually chosen code, and optional expiration as supported by the existing service. Show generated or newly supplied codes safely when needed so David can share them; stored hashes cannot be recovered later. Provide usable feedback and validation.
2. Rotate an individual tester's code, supporting generated and manually selected codes. Explain that rotating revokes that tester's existing sessions and makes the previous code invalid. Display the new code in a limited, deliberate reveal with a copy action if practical.
3. Set, replace, and clear an individual tester's personal message. Keep the existing plain-text length and character rules. Make clear that someone who knows the code can see the message before signing in; do not imply it is private.
4. Enable or disable an individual tester. Explain that disabling revokes their existing sessions; enabling does not automatically restore revoked sessions. Preserve the separate global switch and existing delete flow.
5. Provide expiration management as needed to make the existing create and `setExpiry` lifecycle usable without terminal work. Preserve the service's date parsing and validation semantics, clearly handle removing an expiration, and explain any remaining terminal-only operational administration in the handoff outcome.
6. Show loading, success and actionable failure states; handle invalid data, duplicate names/codes, missing testers, expired admin sessions, busy database responses and repeated submissions. Support keyboard operation and usable narrow-screen layouts.
7. Update dashboard copy and `docs/isquared-private-beta.md` so the documented workflow matches the implementation. Preserve existing functionality and no-terminal goal.

## Verified baseline and starting points

- `scripts/isquared-beta/public/admin.js` handles admin login/logout, the global access switch, and confirmed deletion; `scripts/isquared-beta/pages.cjs` renders the dashboard and currently directs creation, code, expiry and message management to the command line.
- `scripts/isquared-beta/service.cjs` exposes `createTester`, `rotateCode`, `setActive`, `setMessage` and `setExpiry`. Creation/rotation return a code once; code hashes are stored. Rotation and disabling revoke tester sessions. `setMessage` accepts plain text up to 500 characters and clears trimmed empty strings.
- `scripts/isquared-beta/routes.cjs` already handles admin authentication, CSRF, summary, access switching and deletion. Add any necessary protected routes using the existing server conventions and service functions; verify tester existence and validate inputs before mutations.
- Other relevant files: `scripts/isquared-beta/public/beta.css`, `scripts/isquared-beta-admin.cjs`, `scripts/isquared-beta/security.cjs`, `scripts/__tests__/isquared-beta-routes-test.js`, `scripts/__tests__/isquared-beta-service-test.js`, other `scripts/__tests__/isquared-beta-*` tests, and `docs/isquared-private-beta.md`.

## Constraints

- Keep admin authentication, CSRF, same-origin protections, rate limiting and existing privacy behavior intact for every new state-changing route. Never expose passwords, code hashes, tokens or personal messages in logs or unnecessary responses. Do not store plaintext access codes or insert messages as HTML.
- Test using synthetic data and isolated temporary or in-memory databases only. Do not inspect or modify real visitor records, production databases, environment secrets, deployment settings, or external services. No production deployment, PR, merge, or remote action is authorized by this packet.
- Preserve the global access switch, existing delete confirmation, simulator behavior, personal-message closed-state behavior, and protections for other testers. Avoid leaking whether a code belongs to someone through public routes.
- Use the source checkout for Git commands with `git -C`, preserving any existing user work. Do not change unrelated roadmap items, existing historical handoffs, or the compatibility prompt stub.

## Validation and completion evidence

From the admin worktree, after installing dependencies if needed, run:

```powershell
node --check scripts/isquared-beta/public/admin.js
node --check scripts/isquared-beta/routes.cjs
node --check scripts/isquared-beta/service.cjs
npx jest --testPathPattern "scripts/__tests__/isquared-beta-" --forceExit --no-coverage
npm run lint
npm run typecheck
git -C "F:/ReactNativeApps/DavidsPortfolio-i2Workspace/DavidsPortfolio-main" -C "F:/ReactNativeApps/DavidsPortfolio-i2Workspace/DavidsPortfolio-feature-isquared-admin-management" diff --check
```

Add meaningful service, route and dashboard tests for create, generated/manual code rotation, message set/replace/clear, per-person enable/disable and expiry, including unauthorized/CSRF rejection, validation, session revocation, errors, and isolation between testers. Verify the actual UI with synthetic data at desktop and mobile sizes if a suitable local preview is available. Report exactly what passed, failed or could not be run, along with the changed files, base and resulting commit SHA, any remaining terminal-only administrative tasks, and any security or usability limitations. Compare against the recorded task base and the current final base before claiming completion.