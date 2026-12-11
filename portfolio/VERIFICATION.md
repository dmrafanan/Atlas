# Release verification — 2026-10-27

- Backend regression suite: **178 passed, 7 skipped**. The skipped tests require
  opt-in semantic or PostgreSQL services.
- Real MiniLM semantic integration suite: **3 passed** separately with the cached
  model, including paraphrase retrieval, scope/version filtering, and the search API.
- Python lint: passed for source, tests, and scripts.
- Frontend lint and TypeScript check: passed.
- Answer client tests: **6 passed**; document client tests: **5 passed**.
- Production build and rendered-route / public-evidence tests: **4 passed**.
- Browser verification: local Gemini case asked for a missing order, continued
  after an order-only reply, produced a return draft and numbered citations,
  accepted separate demo confirmation, and restored both turns after reload.
- Public replay: continued the attributed initial-run multi-turn recording and
  displayed the latest benchmark and its incomplete cases.
- Responsive check: 1280 × 800 desktop and 390 × 844 mobile; mobile document width
  equaled viewport width (no horizontal page overflow).
- Walkthrough: H.264 video at 1920 × 1080 with AAC narration, **113.63 seconds**;
  decoded frame inspected, non-silent audio confirmed, English WebVTT captions present.
- Source package: Allowlisted source/assets plus inventory, approximately
  4.4 MB compressed. Checked against configured credential values with no matches.
  No local databases, uploaded PDFs, raw historical data, model caches, or installed
  dependencies are included.

## Benchmark interpretation

The initial Gemini run passed 7/14 scenarios. The verification run passed 6/14;
eight scenarios were incomplete, including generation failures and an unavailable
policy summary. The offline workflow passed 13/14 and answered an unsupported
question with an unrelated policy excerpt. These measurements are retained as
findings, not described as production or independently graded model accuracy.
The raw reports' original `usage_complete` flag describes metadata on recorded
successful responses; failed calls may have unreported token usage. Future runs
separate successful-response reporting from complete usage coverage.

## Limits

PostgreSQL integration was not run in this release task. No public hosting upload,
public access change, or GitHub repository creation was performed. Remote source
upload was blocked by automatic approval review pending explicit authorization of
the existing hosting destination. The repository ZIP is prepared for review; a
public GitHub destination and project code license have not been selected.
