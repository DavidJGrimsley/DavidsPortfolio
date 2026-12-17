# DJ's Portfolio

Expo Router portfolio app for web/mobile with public API docs, project showcases, and Quantum API self-serve authentication tooling.

## Current Status

- Quantum API dashboard supports Supabase-authenticated key lifecycle:
  - list keys
  - create key (one-time reveal)
  - rotate key
  - revoke key
  - delete revoked keys
- IBM Credentials section supports BYO profile management through Quantum API bearer endpoints:
  - list/create/edit/delete profile
  - verify profile
  - set default profile
- Quantum animation supports simulator mode and IBM hardware mode through SDK-backed runtime calls routed via `/api/quantum-backend`.
- Runtime API keys remain server-side only (`QUANTUM_BACKEND_API_KEY`), not client-exposed.

## Tech Stack

- Expo Router
- React Native + React Native Web
- TypeScript
- Supabase Auth (browser client)
- Jest + jest-expo
- Uniwind/Tailwind utility styling

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create a local env file (`.env`) with at least:

```bash
EXPO_PUBLIC_SUPABASE_URL=...
EXPO_PUBLIC_SUPABASE_ANON_KEY=...
EXPO_PUBLIC_SITE_ORIGIN=http://localhost:3000
EXPO_PUBLIC_QUANTUM_API_BASE_URL=https://YOUR_QUANTUM_API_HOST/v1
QUANTUM_BACKEND_API_KEY=qapi_...
QUANTUM_PROXY_ALLOWED_ORIGINS=http://localhost:3000
```

`EXPO_PUBLIC_*` variables are baked into the Expo web build and are also served by `server.js` at runtime through `/__djsportfolio_runtime_config__`, while `QUANTUM_BACKEND_API_KEY` stays server-side.
`EXPO_PUBLIC_SITE_ORIGIN` controls the Supabase auth callback origin for the current environment. Use the exact origin for each file: localhost in `.env`, the Plesk temp domain in `.env.test`, and `https://davidjgrimsley.com` in `.env.production`.
Plesk Support warned that Additional Deployment Actions do not always inherit the Node.js environment automatically. For Plesk Git deploys, keep a server-local `.env.test` or `.env.production` file in the app root (`httpdocs`, next to `server.js`) so both the build step and the running Node server read the same values.

### Plesk Env Files

Use this file layout:

- `.env` for local development
- `.env.test` for the Plesk temp/staging domain
- `.env.production` for the production domain

For each Plesk deployment root, create the matching server-local file in `httpdocs`, next to `server.js`, `package.json`, and `scripts/`. Example `.env.test` file:

```bash
EXPO_PUBLIC_SUPABASE_URL=...
EXPO_PUBLIC_SUPABASE_ANON_KEY=...
EXPO_PUBLIC_SITE_ORIGIN=https://quizzical-hofstadter.108-175-12-95.plesk.page
EXPO_PUBLIC_QUANTUM_API_BASE_URL=https://YOUR_QUANTUM_API_HOST/v1
QUANTUM_BACKEND_API_KEY=qapi_...
QUANTUM_PROXY_ALLOWED_ORIGINS=https://quizzical-hofstadter.108-175-12-95.plesk.page
```

Run the Plesk Additional Deployment Action from that same app root:

```bash
sh ./scripts/plesk-post-deploy.sh
```

`scripts/plesk-post-deploy.sh` picks `.env.test` when `DEPLOY_ENV=test` or `DEPLOY_BRANCH=test`, and `.env.production` when `DEPLOY_ENV=production` or `DEPLOY_BRANCH=main`. If Plesk reports `Branch: unknown`, the script is allowed to continue only when exactly one hosted env file exists in `httpdocs`; otherwise it fails with instructions before installing dependencies, moving `dist`, or building.
`server.js` uses the same env-loader at runtime, so the build and the running app stay on the same environment contract. If a hosted `.env.test` or `.env.production` file still points `EXPO_PUBLIC_SITE_ORIGIN` at localhost, the loader warns so you can correct the deployment configuration.
Do not rely on `.env` or `.env.plesk` for hosted Plesk deploys. Rename the server-local file to `.env.test` or `.env.production` so the environment is obvious.
Optional `ISQUARED_REDIRECT` (`true` or `1`) sends every `/iSquared` path, including admin and API subpaths, to `https://isquared.dev/prototype/`. `ISQUARED_REDIRECT_STATUS` chooses the status (default `302`, or `301` later). Leave both unset to keep the private beta unchanged. See `.env.example` and `docs/isquared-private-beta.md`.

Production note: `EXPO_PUBLIC_QUANTUM_API_BASE_URL` must be explicitly set in production to the upstream Quantum API service, not this portfolio app's `/public-facing/api/quantum/v1` proxy route on the same host. Development keeps a safe local fallback (`http://127.0.0.1:8000/v1`).
`QUANTUM_PROXY_ALLOWED_ORIGINS` is optional for cross-origin callers to the Quantum proxy routes; same-origin browser requests are allowed automatically.
For non-web runtimes that need runtime proxy calls, set `EXPO_PUBLIC_QUANTUM_RUNTIME_PROXY_BASE_URL` to an absolute proxy URL (for example `https://davidjgrimsley.com/api/quantum-backend`).

### Supabase Auth Callback Setup

Supabase must allow the callback URL for every environment you use. If the requested redirect URL is not allow-listed, Supabase can fall back to its configured Site URL, which often looks like an unexpected `localhost` redirect during staging.

In Supabase Auth settings:

1. Set the Site URL intentionally for the environment you are testing.
2. Add redirect URLs for each environment you need, for example:
   - `http://localhost:3000/public-facing/api/quantum`
   - `https://quizzical-hofstadter.108-175-12-95.plesk.page/public-facing/api/quantum`
   - `https://davidjgrimsley.com/public-facing/api/quantum`

For staging on `test`, set `EXPO_PUBLIC_SITE_ORIGIN` to the temp-domain origin and keep the matching callback URL in Supabase's allow-list.

3. Start the app:

```bash
npm run web
```

## Useful Commands

```bash
npm run lint
npm run typecheck
npm test -- --runInBand
npm run doctor
npm run build:web:deploy
npm run verify:web -- http://localhost:8081
```

The web app supports `npx expo start --web` and `npm run web`. The npm commands also give Expo a 2 MB JavaScript stack as a safeguard. Direct Expo startup was tested on Windows with Node 24.16.0. On that machine, Node 24.16.0 intermittently exits with a native access violation during export; a Node 24.22.1 export succeeded. Node 24.22.1 is the recommended local Node 24 runtime for this project. Use `--clear` when troubleshooting a stale Metro cache, not for every start.

Expo SDK 57 has a [loader invalidation issue](https://github.com/expo/expo/issues/51871) that can produce `Requiring unknown module "<number>"` after a source edit. The number is an internal Metro module ID, not necessarily a missing npm package. If this occurs, stop and restart Expo; reinstalling dependencies or clearing the cache is not normally necessary. Server data loaders remain enabled.

Web exports are staged and validated before they replace `dist`. An export refuses to run alongside another export or a local production preview; stop the preview, build, then restart it so its loaded server code and static files match. An interrupted export can leave `.expo/web-export.lock`; remove that file only after confirming no export process is running. Hosted deployment uses its existing Passenger restart workflow.

After starting a development or production server, `npm run verify:web -- <origin>` checks the homepage and every portfolio case study for server-rendered headings/content and React rendering failures. It rejects client-rendering fallbacks even when the server returns HTTP 200.

## CI + Deploy Flow

### Search and agent discovery

- Public landing pages and portfolio case studies use server-rendered titles, descriptions, canonical URLs, and social metadata. The human HTML page is the search result target.
- `/llms.txt` is a curated map of the portfolio, services, public tools, and Quantum API documentation. `/llms-full.txt` adds navigation context. Concise Markdown guides live under `/guides/`; Quantum integration guides keep their existing Markdown companions.
- Matching HTML pages advertise Markdown with `rel="alternate" type="text/markdown"` and point to `/llms.txt` with `rel="describedby"`. Markdown and agent indexes remain accessible but return `X-Robots-Tag: noindex`; Markdown companions also return an HTML canonical link header.
- `scripts/generate-sitemap.mjs` lists canonical HTML pages only. It omits build-time `lastmod` guesses and utility or form routes. `robots.txt` permits public crawling and identifies the sitemap.
- After a production build, run `node scripts/verify-agent-seo.mjs <site-origin>` against a production server to verify guide links, metadata, indexing headers, and sitemap behavior.

- Branch model: `feature/* -> test -> main`.
- GitHub Actions workflow: `.github/workflows/ci.yml`.
- Main PR source guard workflow: `.github/workflows/require-main-pr-source.yml`.
- Deploy marker files generated during deploy build:
  - `/__djsportfolio_build.txt`
  - `/__djsportfolio_build.json`
- `server.js` also serves `/__djsportfolio_build.json` directly from `dist/client` with no-cache headers.
- Browser console logs build metadata on load using `/__djsportfolio_build.json`.
- Plesk post-deploy script for Git deployments: `scripts/plesk-post-deploy.sh`.
- Public deploy verification script: `scripts/verify-deployment.mjs`.
- Quality job uploads the generated `dist/client` directory as a GitHub Actions artifact (`quality-dist-client-<sha>`), including build marker files.

### Required GitHub Actions Secrets

- `PLESK_STAGING_WEBHOOK_URL`
- `PLESK_PRODUCTION_WEBHOOK_URL`

### Deploy Behavior

On PRs and pushes, CI works like this:

1. `Quality` runs lint, typecheck, tests, Expo Doctor, and `build:web:deploy`.
2. Pushes to `test` run `Deploy Staging`, which validates `PLESK_STAGING_WEBHOOK_URL`, fires the staging Plesk webhook, then verifies a fresh public build marker and healthy home page on the staging domain.
3. Pushes to `main` run `Deploy Production`, which validates `PLESK_PRODUCTION_WEBHOOK_URL`, fires the production Plesk webhook, then verifies a fresh public build marker and healthy home page on production.
4. PRs into `main` also run `Require Main PR Source`, which only allows `test` or `hotfix/*`.

Important: the webhook only confirms that Plesk received the deploy trigger. It does not confirm that the Git pull, Additional Deployment Actions, build, or restart finished successfully. Plesk Support told us to treat `/var/log/plesk/panel.log` as the authoritative server log, and CI now uses the public build marker as an external verification signal after the webhook fires.

### Recommended Rulesets

- `test`: require pull request, require `Quality`, require up-to-date branch, block force pushes, restrict deletions
- `main`: require pull request, require `Quality` and `Require Main PR Source`, require up-to-date branch, block force pushes, restrict deletions

## Notes

- IBM secrets are not written directly from frontend to Supabase.
- IBM profile CRUD uses Quantum API bearer-authenticated endpoints.
- Hardware jobs use API-key-authenticated Quantum API runtime endpoints.
- Client endpoint demos use `EXPO_PUBLIC_QUANTUM_API_BASE_URL` directly.
- Keep `.env`, `.env.test`, `.env.production`, and legacy `.env.plesk` files out of git. They are server-local deployment files, not application artifacts.
