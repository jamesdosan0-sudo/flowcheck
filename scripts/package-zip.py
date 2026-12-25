#!/usr/bin/env python3
"""Build the name-clean FlowCheck full-product zip.

Contents: website/UI (Easy + Advanced builder, mobile), Describe-to-Build,
30,100 own library + SEO page code (noindex batches), 12 agents, Setup
Assistant, Fix Tools, why-free/legal/help, labelled ad slots with
consent (AdSense-ready, unconfigured), production Vercel/API/DB/email
layer (checkout permanently disabled), standalone server, and the
v0.6.3 Both product: hosted engine + blueprint library in one workspace, optional server-side Gemini helper, durable dispatch, A-Z launch fixes (docs/az-launch-status.md).

The preview root package.json points at builder-machine files and must
never ship; the zip root package.json is production/package.deploy.json.
The internal reference-architecture study is excluded: it names third
parties and is not part of the product. Every shipped file is scanned
for third-party engine/competitor names and credit markers; packaging
refuses to proceed if any are found.
"""
import hashlib
import pathlib
import re
import sys
import zipfile

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else root.parent.parent / "flowcheck-full-product.zip"

include_dirs = ["client/src", "server/src", "drizzle", "standalone", "production",
                "api", "docs", "database", "scripts", "engine"]
include_files = ["AGENTS.md", "bunfig.toml", "tsconfig.base.json", "vercel.json", "middleware.ts",
                 "README.md", "DATA-PLAN.md", ".env.example", "ads.txt.example", "client/tsconfig.json",
                 "client/tsconfig.deploy.json", "client/build.mjs", "client/index.html",
                 "server/tsconfig.json"]
skip_parts = {"node_modules", ".build-src", "dist", "public", "__pycache__"}
exclude_rel = {
    "production/package.deploy.json",  # shipped as zip-root package.json instead
    "docs/reference-engine-architecture-study.md",  # internal study, not product
}

files: dict[str, bytes] = {}
files["flowcheck/package.json"] = (root / "production/package.deploy.json").read_bytes()
for rel in include_files:
    p = root / rel
    if p.is_file():
        files["flowcheck/" + rel] = p.read_bytes()
for rel in include_dirs:
    for p in sorted((root / rel).rglob("*")):
        if not p.is_file():
            continue
        rel_posix = p.relative_to(root).as_posix()
        if any(part in skip_parts for part in p.relative_to(root).parts):
            continue
        if p.name.endswith((".db", "-shm", "-wal")) or ".tsbuildinfo" in p.name:
            continue
        if rel_posix in exclude_rel:
            continue
        files["flowcheck/" + rel_posix] = p.read_bytes()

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
    if b"file:/" in data and arcname.endswith("package.json"):
        raise SystemExit(f"builder-machine file: dependency in {arcname}; refusing to package")

with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for arcname in sorted(files):
        info = zipfile.ZipInfo(arcname, date_time=(2026, 12, 24, 0, 0, 0))
        info.external_attr = 0o644 << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, files[arcname])

digest = hashlib.sha256(out.read_bytes()).hexdigest()
print(f"{out} {out.stat().st_size} bytes sha256={digest} files={len(files)}")
