# Atlas Cloudflare release

Public demo at https://atlas-harbor.dmrafanan.workers.dev with isolated sample accounts at /staff.
The Cloudflare deployment uses a dedicated D1 database. The default build remains compatible with Sites.
The demo runs without any AI or Supabase credentials. Keep real customer data out of this environment.

## Release from apps/web

Use Node 22.15+ and an authenticated Wrangler account. Run these commands from a clean release checkout.
Review migrations before applying them. A Worker rollback does not roll back D1.

```sh
npm ci
npm run typecheck
npm run build:cloudflare
node --experimental-strip-types --test tests/*.test.mjs
npx wrangler deploy --dry-run --config dist/server/wrangler.json
npx wrangler d1 migrations apply DB --remote --config wrangler.atlas.json
npx wrangler deploy --config dist/server/wrangler.json
node tests/cloudflare-smoke.mjs
```

The smoke test creates a temporary demo workspace and checks anonymous access before and after demo login.
The two HARBOR_TEST_URL tests require a separate local staff-enabled server. Never enable development identity on the public Worker.

## GitHub Actions

The Atlas Cloudflare workflow checks the release branch and main. To enable publishing on main, configure
the atlas-production GitHub environment with CLOUDFLARE_ACCOUNT_ID and a scoped CLOUDFLARE_API_TOKEN
for this account with Workers Scripts edit and D1 edit. Set the repository variable ATLAS_DEPLOY_ENABLED
to true. Keep the token out of source control. Check workflow logs after each deployment.

## Optional real staff access

Follow AGENT-AUTH.md using the Worker origin for redirects. Preserve any existing Sites redirect entries.
Configure only the required Worker secrets for Supabase and a fresh session secret. Never upload the entire
local environment. Real staff memberships and order history are separate from Sites.
