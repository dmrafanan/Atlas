# Third-party software and data

Atlas's dependency metadata is in `pyproject.toml`, `apps/web/package.json`, and
`apps/web/package-lock.json`. Dependencies retain their own licenses; installing
or distributing the project does not replace those licenses.

The web app is based on a Sites / Vinext starter. React, FastAPI, MiniLM,
sentence-transformers, PostgreSQL, pgvector, SQLite, and other components retain
their respective terms. The public source package does not bundle installed
Python or Node dependencies or trained model weights.

The Northstar documents, Harbor Electronics policies, customers, orders, and
benchmark scenarios are fictional demo content. The recorded commerce outputs
were generated from those synthetic records with the configured Gemini provider.

The optional local historical dataset uses TweetSumm annotations and the Customer
Support on Twitter dataset. See `docs/customer-support.md` for upstream attribution
and the distinct source reuse conditions. The source package and public web assets
exclude raw downloads, reconstructed conversations, reference summaries, local
SQLite databases, uploaded PDFs, credentials, and model caches.

No project-wide redistribution license has been selected in this release. Select
one deliberately before offering a broadly reusable public source release; do not
assume dependency licenses grant rights to every project asset or upstream dataset.

`apps/web/worker-configuration.d.ts` is generated from the installed Cloudflare
Workers runtime and retains its Cloudflare/Microsoft Apache-2.0 notice.
