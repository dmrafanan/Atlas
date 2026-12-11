"""Create an allowlisted, reviewable source ZIP without local data or credentials."""

from __future__ import annotations

import hashlib
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "output/release/atlas-customer-services"
ROOT_FILES = [
    "README.md",
    "pyproject.toml",
    "Makefile",
    ".env.example",
    ".gitignore",
    "docker-compose.yml",
    "THIRD-PARTY-NOTICES.md",
]
DIRECTORIES = [
    "src/atlas",
    "tests",
    "scripts",
    "docs",
    "evals/datasets",
    "infrastructure",
    "portfolio",
    ".github",
    "load",
]
WEB_FILES = [
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "worker-configuration.d.ts",
    "vite.config.ts",
    "next.config.ts",
    "eslint.config.mjs",
    "postcss.config.mjs",
    "drizzle.config.ts",
    "README.md",
    ".gitignore",
    ".openai/hosting.json",
]
WEB_DIRS = ["app", "public", "tests", "build", "worker", "db", "drizzle", "examples"]
EXCLUDE_PARTS = {"__pycache__", ".git", "node_modules", ".next", ".wrangler", "dist"}


def approved(path):
    return not (
        set(path.parts) & EXCLUDE_PARTS
        or path.name == ".DS_Store"
        or path.suffix in {".pyc", ".sqlite3", ".db"}
        or " 2." in path.name
    )


def selected_files():
    files = [ROOT / p for p in ROOT_FILES]
    files += [ROOT / "data/support" / p for p in ("store.json", "policies.json")]
    files += [ROOT / "apps/web" / p for p in WEB_FILES]
    for directory in DIRECTORIES + ["apps/web/" + p for p in WEB_DIRS]:
        files += [p for p in (ROOT / directory).rglob("*") if p.is_file() and approved(p)]
    return sorted(set(p for p in files if p.is_file()), key=lambda p: str(p.relative_to(ROOT)))


def main():
    # Replace only this script's prior staging directory, never the working project.
    if DEST.exists():
        shutil.rmtree(DEST)
    DEST.mkdir(parents=True)
    inventory = []
    for source in selected_files():
        relative = source.relative_to(ROOT)
        target = DEST / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        inventory.append(
            {
                "path": relative.as_posix(),
                "bytes": source.stat().st_size,
                "sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            }
        )
    (DEST / "SOURCE-INVENTORY.json").write_text(json.dumps(inventory, indent=2) + "\n")
    archive = DEST.parent / "Atlas-Customer-Services-Source.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
        for path in sorted(DEST.rglob("*")):
            if path.is_file():
                bundle.write(path, Path(DEST.name) / path.relative_to(DEST))
    print(
        json.dumps(
            {
                "archive": str(archive),
                "files": len(inventory),
                "bytes": archive.stat().st_size,
                "staging": str(DEST),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
