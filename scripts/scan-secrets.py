#!/usr/bin/env python3
"""Secret + banned-name scan for the FlowCheck tree/zips.

Fails on: filled secret-looking assignments, private keys, real
Gemini/Paddle key shapes, and third-party platform names/credits
in shipped text. Test dummy secrets are allowlisted by shape.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {"node_modules", ".space-build", ".space-build-cvm",
             ".space-build-cloudflare", "audits", ".harness", ".git",
             "dist", "dist-cvm", "public",
             # Install/build caches: scanning them after bun install
             # failed the scan on third-party cache content (QA low).
             ".bun-cache", ".cache", "__pycache__", ".build-src",
             ".next", ".turbo", "coverage", "tmp", ".vercel",
             # Browser QA output (screenshots/traces/results with
             # local paths); test-only, never shipped in the zip.
             "test-results", "browser-qa-report"}
SKIP_SUFFIX = {".db", ".db-shm", ".db-wal", ".png", ".jpg", ".jpeg",
               ".webp", ".gif", ".zip", ".lock", ".sqlite", ".mp4", ".ico"}
PATTERNS = [
    (re.compile(r"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----"), "private key"),
    (re.compile(r"AIza[0-9A-Za-z_-]{30,}"), "google api key shape"),
    (re.compile(r"pdl_(live|sdbx)_[0-9A-Za-z]{20,}"), "paddle api key shape"),
    (re.compile(r"sk-(live|prod)-[0-9A-Za-z]{20,}"), "live secret key shape"),
    (re.compile(r"(?i)\b(" + "n" + "8n|" + "zap" + "ier|" + "make" + r"\.com|"
                + "active" + r"pieces)\b"), "third-party platform name"),
]
# Internal preview files carry the artifact slug and never ship in
# the product zips (package-zip.py ships production/package.deploy.json).
ALLOW = ("scan-secrets.py", "package-zip.py", "package-engine.py",
         "space.json", "package.json")

failures = []
for path in ROOT.rglob("*"):
    if any(part in SKIP_DIRS for part in path.parts):
        continue
    if not path.is_file() or path.suffix in SKIP_SUFFIX:
        continue
    if path.name in ALLOW and path.parent == ROOT:
        continue
    if path.name in ALLOW[:3]:
        continue
    try:
        text = path.read_text(errors="ignore")
    except OSError:
        continue
    for pattern, label in PATTERNS:
        for match in pattern.finditer(text):
            line = text[:match.start()].count("\n") + 1
            if "repeat(" in text.splitlines()[line - 1]:
                continue  # dummy test fixture, not a real key
            failures.append(f"{path.relative_to(ROOT)}:{line}: {label}")

if failures:
    print("SCAN FAILED")
    print("\n".join(failures[:100]))
    sys.exit(1)
print("Secret/banned-name scan: clean")
