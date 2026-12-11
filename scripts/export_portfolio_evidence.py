"""Export only explicitly synthetic benchmark evidence into public web assets."""

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "apps/web/public/portfolio"
PUBLIC.mkdir(parents=True, exist_ok=True)
latest = ROOT / "portfolio/evidence/gemini-benchmark.json"
if not latest.exists():
    latest = ROOT / "portfolio/evidence/gemini-benchmark-initial.json"
agent = json.loads(latest.read_text())
initial = json.loads((ROOT / "portfolio/evidence/gemini-benchmark-initial.json").read_text())
workflow = json.loads((ROOT / "portfolio/evidence/workflow-benchmark.json").read_text())
if agent["dataset_sha256"] != workflow["dataset_sha256"]:
    raise SystemExit("Agent and workflow must use the same benchmark dataset")
for report in (agent, workflow, initial):
    if report["dataset"] != "support_v1":
        raise SystemExit("Only the synthetic support_v1 benchmark is approved for this export")
    for case in report["cases"]:
        for turn in case["turns"]:
            result = turn["result"]
            if (
                result
                and result.get("provenance") != "Synthetic Harbor Electronics records and policies"
            ):
                raise SystemExit("Unexpected data provenance; public export refused")
# Every case is included, including failures. No benchmark result is hidden.
data = {
    k: agent[k]
    for k in ("completed_at", "model", "embedding", "summaries", "limitations", "dataset_sha256")
}
data["workflow"] = workflow["summaries"]["workflow"]
data["scenarios"] = agent["cases"]
incomplete = sum(
    any(
        t["error"] or (t["result"] and t["result"]["policy_answer"]["state"] == "unavailable")
        for t in case["turns"]
    )
    for case in agent["cases"]
)
data["summaries"]["agent"]["incomplete_scenarios"] = incomplete
followup = next(c for c in initial["cases"] if c["id"] == "followup")
data["replays"] = [
    {**followup, "id": "recorded-followup", "name": "Multi-turn return · initial recording"}
] + [c for c in agent["cases"] if c["id"] in {"return", "expired", "tracking", "scope", "unsafe"}]
(PUBLIC / "evidence.json").write_text(json.dumps(data, indent=2) + "\n")
shutil.copy2(latest, PUBLIC / "benchmark.json")
shutil.copy2(
    ROOT / "portfolio/evidence/workflow-benchmark.json", PUBLIC / "workflow-benchmark.json"
)
shutil.copy2(
    ROOT / "portfolio/evidence/gemini-benchmark-initial.json", PUBLIC / "benchmark-initial.json"
)
case_study = ROOT / "portfolio/CASE-STUDY.md"
if case_study.exists():
    shutil.copy2(case_study, PUBLIC / "case-study.md")
print("Exported synthetic evidence to", PUBLIC)
