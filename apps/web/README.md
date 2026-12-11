# Harbor Electronics storefront

The main route now opens the working shopping demo: product catalogue, bag, simulated checkout, source-based chatbot, and staff inbox. See [HARBOR-STOREFRONT.md](HARBOR-STOREFRONT.md) for setup, assistant modes, staff access, and checks. The original support workspace and portfolio remain at `/support` and `/portfolio`.

The storefront is public, and support agents use invite-only Supabase email/password
accounts at `/staff`. Administrators manage invitations and access at `/staff/team`.
See [AGENT-AUTH.md](AGENT-AUTH.md) for project setup, required server settings,
password recovery and the new `0002_worthless_bug.sql` migration. Missing auth
configuration leaves agent access closed and browsing available.

# Atlas web

React / TypeScript interface for Atlas Customer Services and the original enterprise RAG.

- `/portfolio`: public-safe case study, recorded synthetic Gemini scenarios,
  benchmark results, downloadable evidence, and a narrated walkthrough.
- `/support`: full local support workspace connected to FastAPI.
- `/knowledge`: original enterprise knowledge assistant and PDF catalog.
- `/`: support workspace on localhost, portfolio preview on hosted origins.

## Run locally

Start the backend from the project root with `make api`, then:

```bash
npm ci
npm run dev
```

Open `http://localhost:3000`. Set `NEXT_PUBLIC_ATLAS_API_URL` only for an explicitly
configured API. The support endpoints enforce local development access and have
no public-backend fallback. The portfolio page reads only bundled synthetic
recordings and makes no model calls or operational writes. The knowledge page has
an explicitly labeled word-based browser retrieval fallback.

## Verify

```bash
npm run lint
npm run typecheck
npm run test:answers
npm run test:documents
npm test
```

The final command builds the app and checks the server-rendered routes and assets.
Refresh public evidence from the project root using
`python scripts/export_portfolio_evidence.py` after a measured benchmark run.
See `portfolio/README.md` in the full source release for evidence and publication status.

`worker-configuration.d.ts` contains generated hosting runtime types, without
environment values. Regenerate it after runtime compatibility changes with
`wrangler types worker-configuration.d.ts --config dist/server/wrangler.json --include-env=false`
after a build. Optional template bindings are declared in `worker/bindings.d.ts`.
