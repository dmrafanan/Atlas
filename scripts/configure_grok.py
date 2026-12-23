"""Configure local Atlas servers without exposing the key in shell history."""

import getpass
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def update(path, settings):
    if path.is_symlink():
        raise SystemExit(f"Refusing to replace a symlink at {path}")
    content = path.read_text() if path.exists() else ""
    for name, value in settings.items():
        pattern = rf"(?m)^[ \t]*(?:export[ \t]+)?{name}[ \t]*=.*$"
        line = f"{name}={value}"
        content, count = re.subn(pattern, lambda _, replacement=line: replacement, content)
        if not count:
            content = content.rstrip("\n") + ("\n" if content else "") + line + "\n"
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as tmp:
        tmp.write(content)
    os.replace(tmp.name, path)


def main():
    key = os.environ.get("XAI_API_KEY", "").strip()
    if not key:
        if not sys.stdin.isatty():
            raise SystemExit("Run in a terminal or supply XAI_API_KEY via the environment.")
        key = getpass.getpass("xAI API key (hidden): ").strip()
    if not re.fullmatch(r"xai-[A-Za-z0-9._-]+", key):
        raise SystemExit("Expected an xAI key beginning with xai-. No files changed.")
    update(
        ROOT / ".env",
        {
            "ATLAS_GENERATION_PROVIDER": "grok",
            "ATLAS_GENERATION_MODEL": "grok-4.3",
            "XAI_API_KEY": key,
        },
    )
    update(ROOT / "apps/web/.dev.vars", {"XAI_MODEL": "grok-4.3", "XAI_API_KEY": key})
    print("Configured local Atlas API and Worker. Restart both servers.")


if __name__ == "__main__":
    main()
