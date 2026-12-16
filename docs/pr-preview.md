# PR Preview (Cloudflare Workers + D1)

This workflow creates a native Worker Preview `pr-N` and isolated D1 `parts-inventory-preview-pr-N`, applies migrations (no production copy), runs authenticated HTTP smoke tests, posts the stable URL to the PR, and removes both resources on close. It never calls the production deploy or migration commands.

## One-time setup (upstream: nyokkirokki/parts-inventory)

1. Cloudflare: use an API token scoped to the account that owns `parts-inventory`, with Workers Scripts Write and D1 Write. If Wrangler requires account metadata access, add only the necessary Account Settings Read. Never use a global API key.
2. GitHub Settings → Environments → `preview`: add environment secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `PREVIEW_BASIC_AUTH_USER`, `PREVIEW_BASIC_AUTH_PASSWORD` (16+ characters, distinct from production). Enable Required reviewers and disable administrator bypass when possible; review the exact deployment commit before approving. Never approve an untrusted commit, because repository code can execute with the deployment token.
3. Only after the code and environment settings are reviewed, add repository variable `ENABLE_PR_PREVIEWS=true`. Enable workers.dev Preview URLs in Cloudflare if necessary. If Workers Builds is connected, avoid duplicate non-production branch deployments.
4. The workflow explicitly runs deployment/cleanup only on same-repository PRs in `nyokkirokki/parts-inventory`. A fork PR may run ordinary tests, but must not receive Cloudflare secrets. Never switch to pull_request_target with untrusted checkout. To preview this fork contribution before merge, the owner can fetch the reviewed fork branch, push it as a branch in upstream, then create a same-repository PR. Or grant the trusted contributor write access and authorize the GitHub integration for that repo. Do not share token values.

## Implementation and limits

- Quality gate: supply-chain integrity check before install, frozen-lockfile install, lint, unit/integration tests, build, production audit, config safety tests. The upstream project already locks Wrangler >=4.135.0; use pnpm exec rather than downloading a separate CLI.
- Independent generated configs bind only the exact PR database. A preview fails closed until its own Basic auth is configured. URL is published only after anonymous denial, health, D1 list and HTML smoke checks pass. Existing upstream browser E2E tests run against local Worker/D1; remote browser E2E is not configured.
- Deployments and cleanup serialize per PR; the cleanup lists all matching resource pages, selects exact names, and deletes only the specific Preview and dedicated test database, never production. A failed migration leaves the preview database for diagnosis. If the variable is disabled or credentials revoked before close, clean up manually. Existing preview data is reused on pushes; breaking migration changes may require recreation.
- Real Cloudflare operations are not verified without the owner's environment approval and valid credentials. Resource limits and costs apply.
