# Restore portfolio deployment, public data, and iSquared redirect

Task mapping: The deployment checks correspond to [Bug · Origin: Phase 0] Restore production SSR loader-data verification after deploy, in Bug Fixes & Regressions. Quantum mixed-content may overlap the existing Phase 3.5 bug but is not yet established as the cause. The remaining public data and redirect incident is user-directed and unmapped.
Control repository: F:\ReactNativeApps\DavidsPortfolio-i2Workspace\project (git@github.com:DavidJGrimsley/DavidsPortfolio-project.git); https://github.com/DavidJGrimsley/DavidsPortfolio-project/blob/main/todo.md
Roadmap reference: todo.md:55. No declared dependencies.
PR provenance: #92 merged to test, #93 merged to main; CI run 50182741692 fails Verify staging deployment (multiple HTTP 500 responses), run 47229807891 fails Verify production deployment. Latest main run 50204472356 was in progress at dispatch.
Base: origin/main at a7a2b0b4ee2b7f6a5de906a285d97b4c5cd15140
Branch: fix/ci-api-data-isquared-redirect
Worktree: C:\Users\DJLeg\.codex\worktrees\portfolio-ci-api-redirect\DavidsPortfolio

Goal: repair failing hosted CI/deployment, diagnose and correct public-facing API/MCP loader and service status data, and make the requested iSquared public prototype redirect work in its intended hosting configuration. Validate the live behavior where possible and preserve meaningful CI checks.

Relevant files: .github/workflows/ci.yml, deploy.sh, server.js, scripts/verify-deployment.mjs, scripts/isquared-redirect.cjs, scripts/__tests__, src/app/public-facing, src/app/api, and runtime/config/registry modules.

Constraints: preserve current API/auth compatibility and the iSquared administration/private routes, use read-only live probes and evidence from deployment logs, do not expose credentials or edit unrelated worktrees. Keep API and redirect changes coordinated across shared runtime files. Do not disable or weaken deployment checks merely to obtain green CI.

Validation: npm ci, npm run lint, npm run typecheck, npm run test:ci -- --runInBand, npm run doctor, npm run build:web:deploy; run production server and verify with node scripts/verify-web-rendering.mjs and node scripts/verify-deployment.mjs against its local origin. Run focused regression tests and git diff --check. Record exact hosted HTTP/CI evidence and any external deployment dependency.

Recommended worker: Tier 3 — inherited Codex model — cross-cutting deployment/runtime/data contracts and production troubleshooting.
