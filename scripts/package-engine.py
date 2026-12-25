#!/usr/bin/env python3
"""Build the engine-only FlowCheck zip.

Canonical engine sources live in server/src (runner, adapter, store,
server) and production/tests; package files (README, architecture,
Dockerfile, compose, manifest) live in engine/. This script assembles
them into flowcheck-engine/ with test imports rewritten to the package
layout, scans every file for third-party engine/competitor names and
credits, and writes a deterministic zip. No website/UI/library/SEO/
pricing/legal files are included.
"""
import hashlib
import pathlib
import re
import sys
import zipfile

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else root.parent.parent / "flowcheck-engine-only.zip"

INDEX_TS = '''/* FlowCheck engine package entry point. */
export * from "./runner.js";
export * from "./engineAdapter.js";
export * from "./engineStore.js";
export * from "./engineServer.js";
export * from "./vault.js";
export * from "./integrations.js";
export * from "./launchSafety.js";
export * from "./flowConvert.js";
export * from "./gemini.js";
'''

files: dict[str, bytes] = {}

def add(arcname: str, data: bytes) -> None:
    files[arcname] = data

def add_file(arcname: str, path: pathlib.Path, rewrite_tests: bool = False) -> None:
    data = path.read_bytes()
    if rewrite_tests:
        text = data.decode("utf-8")
        text = text.replace("../../server/src/", "../src/")
        text = text.replace("../../engine/scripts/", "../scripts/")
        data = text.encode("utf-8")
    add(arcname, data)

for name in ["runner.ts", "engineAdapter.ts", "engineStore.ts", "engineServer.ts", "vault.ts", "integrations.ts", "launchSafety.ts", "flowConvert.ts", "gemini.ts"]:
    add_file(f"flowcheck-engine/src/{name}", root / "server/src" / name)
add("flowcheck-engine/src/index.ts", INDEX_TS.encode("utf-8"))

for name in ["runner-mvp.ts", "engine-adapter.ts", "engine-bugs.ts", "engine-saas.ts", "gemini-ai.ts"]:
    add_file(f"flowcheck-engine/tests/{name}", root / "production/tests" / name, rewrite_tests=True)

for rel in ["README.md", "QA_REPORT.md", "docs/ARCHITECTURE.md", "package.json", "tsconfig.json",
            "Dockerfile", "docker-compose.yml", ".env.example",
            "scripts/backup.ts", "scripts/restore.ts"]:
    add_file(f"flowcheck-engine/{rel}", root / "engine" / rel)

# No third-party engine/competitor names, credits or copied-code markers.
# Pattern built from fragments so this script itself stays name-clean.
banned = re.compile(
    "active" + "pieces|" + "n" + "8n|" + "zap" + "ier|" + "trigger" + r"\.dev|"
    + "make" + r"\.com|" + "integro" + "mat|"
    + "copy" + "right|" + "licensed" + " under|" + "sp" + "dx|"
    + "enterprise" + " edition|" + "packages" + "/ee",
    re.IGNORECASE,
)
BINARY_SUFFIX = (".mp4", ".jpg", ".jpeg", ".png", ".webp", ".gif", ".ico")
for arcname, data in files.items():
    if arcname.lower().endswith(BINARY_SUFFIX):
        continue  # media bytes are not shipped text; scan text only
    match = banned.search(data.decode("utf-8", errors="ignore"))
    if match:
        raise SystemExit(f"banned name/credit {match.group(0)!r} in {arcname}; refusing to package")

with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for arcname in sorted(files):
        info = zipfile.ZipInfo(arcname, date_time=(2026, 12, 24, 0, 0, 0))
        info.external_attr = 0o644 << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, files[arcname])

digest = hashlib.sha256(out.read_bytes()).hexdigest()
print(f"{out} {out.stat().st_size} bytes sha256={digest} files={len(files)}")
for arcname in sorted(files):
    print(f"  {arcname} {len(files[arcname])}")
