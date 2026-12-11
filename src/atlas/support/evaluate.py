"""Run the isolated, explicitly offline support baseline: python -m atlas.support.evaluate."""
import json

from atlas.config import get_settings
from atlas.support.evaluation import evaluate_support

if __name__ == "__main__":
    report = evaluate_support(get_settings())
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["passed"] == report["total"] else 1)
