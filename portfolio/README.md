# Portfolio release

Start with [the case study](CASE-STUDY.md) and [project-card / resume copy](PORTFOLIO-COPY.md).

## Deliverables

- `/portfolio`: presentation page, attributed recorded scenarios, current measured
  results, report downloads, and a captioned walkthrough.
- `/support`: the full local support workspace; localhost `/` also opens this view.
- `evidence/gemini-benchmark-initial.json`: first live run, retained unchanged.
- `evidence/gemini-benchmark.json`: verification run after the recovery fix.
- `evidence/workflow-benchmark.json`: identical assertions with offline tools.
- `output/portfolio-demo/Atlas-Customer-Support-Walkthrough.mp4`: updated video.
- `output/release/Atlas-Customer-Services-Source.zip`: allowlisted source package.
- `output/release/atlas-customer-services/SOURCE-INVENTORY.json`: exact source inventory.

## Refresh the release

```bash
HF_HUB_OFFLINE=1 .venv/bin/python -m atlas.support.benchmark \
  --output portfolio/evidence/workflow-benchmark.json
# Explicitly opt into Grok calls. Keep historical Gemini evidence separate.
HF_HUB_OFFLINE=1 .venv/bin/python -m atlas.support.benchmark --modes agent --live \
  --output portfolio/evidence/grok-benchmark.json
.venv/bin/python scripts/export_portfolio_evidence.py
.venv/bin/python -m pytest
.venv/bin/python -m ruff check src tests scripts
npm --prefix apps/web run lint
npm --prefix apps/web run typecheck
npm --prefix apps/web run test:answers
npm --prefix apps/web run test:documents
npm --prefix apps/web test
.venv/bin/python scripts/package_portfolio.py
```

The first MiniLM run needs a model download; remove `HF_HUB_OFFLINE=1` until cached.
Default benchmark mode is offline. Live calls use only synthetic inputs, a temporary
database, and the configured Grok model. No automatic provider fallback occurs.
A benchmark exits nonzero when any assertion fails, while still saving the report.

## Publication status

The source and public preview are prepared locally. Remote source upload and
hosting publication require explicit approval for the existing Sites destination
`git.chatgpt-team.site`, project `appgprj_6a6c65597b8c8191b6cc2098c4275588`.
Automatic approval review blocked that action during preparation. No hosting
upload or public deployment has been completed by this release task.

The existing Site is owner-only. Public access would expose the synthetic web
preview, recorded outputs, benchmark files, and walkthrough. It would not expose
local support endpoints, uploaded documents, provider keys, or raw historical data.
The hosting source repository receives the web application's source and public
assets; the separately prepared ZIP contains the full allowlisted backend and web
project. A public GitHub repository still needs a selected destination and code license.
