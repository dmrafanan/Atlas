# Employee agent verification — 13 November 2026

Implemented in the working repository; no Git metadata is present to create a commit.

## Passing checks

- Backend regression suite: **203 passed, 8 skipped**. The skips are gated PostgreSQL
  integration checks; a local database service is unavailable. The CI configuration
  now supplies pgvector/Postgres, indexes the synthetic corpus and runs both the
  employee transactional tests and knowledge retrieval integration checks.
- Python lint: passed across `src`, `tests` and `scripts`.
- Frontend production build and TypeScript check: passed.
- Frontend test suites: **50 passed** across answers, documents, employee client,
  signed employee gateway, staff authentication/access, support operations and rendering.
- Scoped lint for the new employee components, auth adapter and gateway: passed.
- Offline workflow evaluation: **8/8 passed**, using isolated synthetic data and
  real retrieval/SQL storage. This is not a model-quality score.
- Compose configuration validation: passed without starting or deploying services.
- Browser inspection: the Employee agent tab, mode selector and typed leave form
  render correctly in the existing knowledge workspace.
- Configured secret-value scan of the build output: no configured secret values found.

## Checks requiring follow-up

The isolated live Gemini run was **incomplete**: two of six executed checks passed;
four scenarios failed with provider errors. Two confirmation checks could not run
because the draft scenario failed. One successful clarification returned reported
provider token usage. A separate diagnostic reproduced a provider read timeout.
No leave request was submitted before confirmation, and no live employee data was
used. See ignored `evals/employee/results/live-gemini.json`; do not present the offline
score as live agent accuracy. Model pricing is unset, so live cost is unknown.

Repository-wide frontend lint reports **19 existing errors and 8 warnings** in
`KnowledgeTools.tsx`, inbox, staff, analytics, team and storefront components. The
new employee-specific files pass scoped lint. These existing errors will keep the
web CI job from passing until corrected.

## Hosted configuration

The connected Supabase project **Atlas Enterprise Knowledge Assistant** is healthy.
Its `public` and `atlas_employee` schemas currently contain no tables. The new
employee schema and the existing document/pgvector schema therefore still need
initialization/indexing on the database selected for the Python deployment.

Local Worker settings were missing the Supabase project URL and publishable key.
The existing server credential was accepted by that project's Auth admin endpoint.
The missing URL and publishable key were saved in the private local Worker file.
A matching gateway signing secret is now configured on the local Worker and Python
service, the frontend uses the same-origin knowledge route, and local employee SQL
storage is initialized. No real employee profiles or invented entitlements were seeded.
Credentials are never included in this report.

Supabase Security Advisor reports two EXECUTE-grant warnings on
`public.rls_auto_enable()` (for anonymous and authenticated roles), plus disabled
leaked-password protection. Review the helper's intended event-trigger usage and
remove unnecessary direct execution grants; enable password protection if supported
by the account's Auth plan. These are pre-existing hosted findings, not introduced
by this implementation. Advisor remediation:

- [Anonymous EXECUTE grants](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable)
- [Authenticated EXECUTE grants](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable)
- [Password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)

Still required: shared gateway signing secret, HTTPS Python URL, a durable database
connection and corpus/PDF storage, real employee provisioning and entitlements,
verified administrator sign-in, email delivery/recovery validation and final hosted
end-to-end checks. Atlas stores pending requests internally; no external HRIS,
payroll integration, manager notification or leave-approval workflow is configured.
