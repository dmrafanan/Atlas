PYTHON ?= python3
QUERY ?= How many sick leave days do full-time employees receive?

.PHONY: corpus ingest search ask eval eval-hybrid eval-postgres eval-answers eval-answers-postgres db-init db-status index test lint api load-smoke services-up services-down web-dev web-lint web-build

corpus:
	$(PYTHON) scripts/generate_demo_corpus.py

ingest:
	$(PYTHON) -m atlas.cli ingest

search:
	$(PYTHON) -m atlas.cli search "$(QUERY)"

ask:
	$(PYTHON) -m atlas.cli ask "$(QUERY)"

eval:
	$(PYTHON) -m atlas.cli evaluate --name lexical_baseline

eval-hybrid:
	$(PYTHON) -m atlas.cli evaluate --mode local_hybrid --name semantic_hybrid_baseline

eval-postgres:
	$(PYTHON) -m atlas.cli evaluate --mode postgres_hybrid --name postgres_hybrid_baseline

eval-answers:
	$(PYTHON) -m atlas.cli evaluate-answers --name semantic_hybrid_answer_baseline

eval-answers-postgres:
	$(PYTHON) -m atlas.cli evaluate-answers --mode postgres_hybrid --name postgres_hybrid_answer_baseline

db-init:
	$(PYTHON) -m atlas.cli db-init

db-status:
	$(PYTHON) -m atlas.cli db-status

index:
	$(PYTHON) -m atlas.cli index

test:
	$(PYTHON) -m pytest

lint:
	$(PYTHON) -m ruff check .

api:
	$(PYTHON) -m uvicorn atlas.api.main:app --reload

load-smoke:
	$(PYTHON) scripts/load_smoke.py

services-up:
	docker compose up -d

services-down:
	docker compose down

web-dev:
	npm --prefix apps/web run dev

web-lint:
	npm --prefix apps/web run lint

web-build:
	npm --prefix apps/web run build

support-import:
	$(PYTHON) scripts/import_support_history.py --download

support-eval:
	$(PYTHON) -m atlas.support.evaluate

.PHONY: support-benchmark portfolio-export portfolio-package
support-benchmark:
	$(PYTHON) -m atlas.support.benchmark --output portfolio/evidence/workflow-benchmark.json

portfolio-export:
	$(PYTHON) scripts/export_portfolio_evidence.py

portfolio-package:
	$(PYTHON) scripts/package_portfolio.py

.PHONY: employee-init employee-eval
employee-init:
	$(PYTHON) -m atlas.employee.admin init

employee-eval:
	$(PYTHON) -m atlas.employee.evaluate --mode workflow

# Prefer the project's interpreter. A moved Xcode installation can leave a
# dangling venv symlink even when the matching system Python is available.
.PHONY: benchmark-grok
benchmark-grok:
	@set -e; py="$(PYTHON)"; \
	if test -x .venv/bin/python; then py=.venv/bin/python; \
	elif test -d .venv/lib/python3.9/site-packages && test -x /usr/bin/python3; then \
		py=/usr/bin/python3; export PYTHONPATH="$$PWD/.venv/lib/python3.9/site-packages:$$PWD/src"; \
	fi; \
	"$$py" -c 'import socket; socket.getaddrinfo("api.x.ai", 443)' || { echo "Cannot resolve api.x.ai. Check network access."; exit 1; }; \
	HF_HUB_OFFLINE=1 "$$py" -m atlas.support.benchmark --modes agent --live \
		--output portfolio/evidence/grok-benchmark.json

.PHONY: eval-suite eval-live eval-dashboard
eval-suite:
	sh scripts/run-evals.sh offline
eval-live:
	sh scripts/run-evals.sh live
eval-dashboard:
	node --experimental-strip-types scripts/eval-report.mjs --snapshot
