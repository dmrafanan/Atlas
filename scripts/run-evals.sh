#!/bin/sh
set -eu
export HF_HUB_OFFLINE=1
py="${PYTHON:-python3}"
if test -x .venv/bin/python; then
  py=.venv/bin/python
elif test -d .venv/lib/python3.9/site-packages && test -x /usr/bin/python3; then
  py=/usr/bin/python3
  export PYTHONPATH="$PWD/.venv/lib/python3.9/site-packages:$PWD/src"
fi
# Benchmarks return 1 for completed reports with failed cases. Reject missing output.
run_report() {
  destination=$1
  shift
  status=0
  "$py" -m "$@" --output "$destination.$$.tmp" || status=$?
  test "$status" -le 1 && test -s "$destination.$$.tmp" || exit 2
  mv "$destination.$$.tmp" "$destination"
}
case "$1" in
  offline)
    run_report evals/results/workflow.json atlas.support.benchmark --repeats 3
    run_report evals/results/dialogue.json atlas.support.benchmark --dataset evals/datasets/dialogue_v1.json --repeats 3
    run_report evals/employee/results/latest.json atlas.employee.evaluate --mode workflow
    node --experimental-strip-types scripts/eval-report.mjs --check-offline ;;
  live)
    run_report evals/results/grok-support.json atlas.support.benchmark --modes agent --live
    run_report evals/results/grok-dialogue.json atlas.support.benchmark --modes agent --live --dataset evals/datasets/dialogue_v1.json --repeats 2
    run_report evals/employee/results/live-grok.json atlas.employee.evaluate --mode agent
    node --env-file-if-exists=.env --experimental-strip-types scripts/eval-report.mjs --judge --check-live ;;
  *) exit 2 ;;
esac
