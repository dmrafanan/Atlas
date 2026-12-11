"""Operator-only setup; no public provisioning endpoint or automatic demo balances."""

import argparse
from pathlib import Path

from atlas.config import get_settings
from atlas.employee.store import get_store


def main():
    parser = argparse.ArgumentParser(
        description="Initialize employee storage or provision entitlements"
    )
    parser.add_argument("action", choices=["init", "provision"])
    parser.add_argument("--user", help="Exact gateway identity, e.g. supabase:<Auth UUID>")
    parser.add_argument("--team")
    parser.add_argument("--year", type=int)
    parser.add_argument("--annual", type=int)
    parser.add_argument("--sick", type=int)
    args = parser.parse_args()
    url = get_settings().employee_database_url
    if url.startswith("sqlite:///"):
        Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
    store = get_store(url)
    store.initialize()
    if args.action == "provision":
        if not all([args.user, args.team, args.year]) or args.annual is None or args.sick is None:
            parser.error("provision requires --user --team --year --annual --sick")
        store.provision(args.user, args.team, args.year, args.annual, args.sick)
    print("Employee storage initialized." if args.action == "init" else "Employee provisioned.")


if __name__ == "__main__":
    main()
