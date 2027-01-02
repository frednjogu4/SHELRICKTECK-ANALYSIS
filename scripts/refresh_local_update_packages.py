#!/usr/bin/env python3
"""Refresh/verify the two checked-in local-update ZIPs from repository files.

The archives keep their package-specific files and layout, while every member
that also exists in this repository is refreshed from the canonical working
tree. This avoids shipping a stale app, bridge, or API alongside current source.

On top of that, every file under PACKAGE_TREES and every file in
PACKAGE_ROOT_FILES must be present in each archive. Refreshing only the
members that already exist is not enough: server/lib/proscalper.js and
server/lib/forexanalyst.js were added after the 16 November package was
built, both are imported by the frontend, and neither had been packaged.
Enumerating the required trees makes that class of omission impossible.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import os
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = (
    ROOT / "FREDRICK_AURUM_LOCAL_UPDATE.zip",
    ROOT / "FREDRICK_AURUM_DEMO_UPDATE.zip",
)

# Trees and root files every archive must carry so an extracted package can
# rebuild and serve the current app: vite resolves imports from src/ and
# server/, postbuild reads scripts/ and public/, and
# START_LOCAL_MARKET_COMMAND_CENTRE.bat needs wrangler.jsonc plus the same
# sources to run `npm run build` before serving http://127.0.0.1:8788/app.
PACKAGE_TREES = ("bridge", "dist", "server", "src", "scripts", "public", "cloudflare", "tests/v2")
PACKAGE_ROOT_FILES = (
    "index.html",
    "README.md",
    "SUPPORTED_ARCHITECTURE.md",
    "docs/archive/AUDIT_REPORT.md",
    "docs/MT5_MANUAL_EXECUTION_READINESS.md",
    "docs/GUARDED_MANUAL_MARKET_ORDERS.md",
    "docs/ROLLBACK_NOVEMBER_30.md",
    "docs/verification/rollback-november30/source-manifest.json",
    "CLOUDFLARE_WORKER_MIGRATION.md",
    "docs/archive/README.before-remediation.md",
    "vite.config.js",
    "wrangler.jsonc",
    "START_LOCAL_MARKET_COMMAND_CENTRE.bat",
    "START_ALL_LOCAL.bat",
    "SETUP_AND_RUN_LOCAL.bat",
    "RUN_LOCAL_API.bat",
    "START_LOCAL_API.bat",
    "UPDATE_LOCAL_APP.bat",
    "LOCAL_HOSTING_README.md",
    "LOCAL_HOST_ONLY.txt",
    "LOCAL_UPDATE_NOTES.txt",
    "START_HERE_LOCAL_PACKAGE.txt",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    # Explicitly enumerate strategy implementation and declarations as release blockers.
    "server/lib/mastrategy.js",
    "server/lib/mastrategy.d.ts",
    "server/lib/trendcore.js",
    "server/lib/trendcore.d.ts",
)
_SKIP_NAMES = frozenset({"__pycache__", ".DS_Store"})


def obsolete_generated_member(relative: str) -> bool:
    """Old published V2 copies are generated assets, NOT a private journal or V2 source."""
    return relative.rstrip("/") == "dist/v2" or relative.startswith("dist/v2/")


# Features removed from the product: their files are dropped from the packages
# (refreshing only overwrites members that still exist, so a deleted source
# would otherwise keep shipping). ChartGPT was removed on the owner's request.
REMOVED_FEATURE_PATHS = (
    "src/chartgpt/", "server/lib/chartgpt/", "server/chartgpt.js", "cloudflare/chartgpt-access.js",
    "server/tests/chartgpt.test.mjs", "server/tests/chartgpt-access.test.mjs",
    "tests/platform/chartgpt-ui.test.mjs", "docs/CHARTGPT.md",
)


def removed_feature_member(relative: str) -> bool:
    rel = relative.rstrip("/")
    return any(rel == p.rstrip("/") or relative.startswith(p) for p in REMOVED_FEATURE_PATHS)


def runtime_private_member(relative: str) -> bool:
    """Never bundle an owner's installation secrets, logs, or account data."""
    path=Path(relative)
    parts={p.lower() for p in path.parts}
    private_names={'bridge_token.txt','terminal_path.txt','python_runtime.txt','sniper_execution_journal.jsonl','supervisor_audit.jsonl','order_management_journal.jsonl','autotrade_journal.jsonl','autotrade_journal.jsonl.lock','owner_risk_limits.jsonl','owner_fees.jsonl','emergency_stop.json','credentials.json','secrets.json','token.txt'}
    name=path.name.lower()
    return bool(parts & {'data','logs','node_modules','.git','.arena','__pycache__'}
                or name in private_names
                or name.startswith('id_rsa')
                or name.endswith(('.jsonl','.jsonl.lock','.jsonl.owner','.sqlite-wal','.sqlite-shm','.sqlite-journal','.sqlite3-wal','.sqlite3-shm','.sqlite3-journal','.db-wal','.db-shm','.db-journal'))
                or any(p.startswith('.env') for p in parts)
                or path.suffix.lower() in {'.log','.db','.sqlite','.sqlite3','.bak','.pyc','.pem','.key','.p12','.pfx'})


def required_members() -> list[str]:
    """Repository-relative paths that every archive has to contain."""
    members: set[str] = set()
    for name in PACKAGE_ROOT_FILES:
        if ROOT.joinpath(name).is_file():
            members.add(name)
    for tree in PACKAGE_TREES:
        base = ROOT / tree
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or runtime_private_member(path.relative_to(ROOT).as_posix()) or obsolete_generated_member(path.relative_to(ROOT).as_posix()):
                continue
            if any(part in _SKIP_NAMES for part in path.parts):
                continue
            members.add(path.relative_to(ROOT).as_posix())
    return sorted(members)


def manifest(page: bytes) -> bytes:
    text = [
        "FREDRICK AURUM LOCAL UPDATE PACKAGE",
        "Source: canonical repository working tree; package copies of repository files are byte-for-byte synchronized.",
        "Contains the local PC runtime, built page, PWA assets, MT5 bridge, API and frontend source, build scripts, and launchers (START_ALL_LOCAL.bat and the dashboard-only START_LOCAL_MARKET_COMMAND_CENTRE.bat).",
        "Release policy: ANALYSIS_ONLY; hosted surfaces are read-only. No new broker execution, order submission, automated entries/closures, trading simulation or order management is introduced by this audit. The separate owner-authorized PC-local manual configuration is retained unchanged and is not a hosted capability.",
        "Historical PC-local capability documentation (not a hosted capability; retained for rollback): Execution scope (local-manual-v2, bridge/manual_execution_policy.json): in the PC-local app only (http://127.0.0.1:8788/app, Manual Trading Centre), manually confirmed Exness DEMO and REAL market orders and pending orders (buy/sell limit and stop, good-till-cancelled or a bounded expiry) with SL/TP, confirmed full and partial closes, SL/TP tightening and pending-order cancellation; every action needs a fresh bridge preview and explicit confirmation and is never retried; caps 0.10 lots per order, 1% risk at the stop, new entries stop after a 3% daily loss, one open position or pending entry per account. One-click and the legacy Sniper stay unavailable; hosted pages stay read-only. Release policy does not clear emergency STOP.",
        "Exness MT5 automatic trading (exness-autotrade-v1, bridge/autotrade_policy.json, owner-authorised): switched ON per account mode (DEMO or REAL, typed confirmation) only in the PC-local app; trades the TECHNICAL SIGNAL (M1/M5/H1, finished MT5 candles) on every app market the account can fully trade; at most 0.25% planned loss per trade including costs, one position or pending order account-wide by default; generic DEMO and REAL automation: no new entries after a 1% daily loss (UTC day). Every automation mode: no new entries for the rest of the UTC day after 3 consecutive losing automatic trades (a close MT5 deals cannot prove counts as a loss). The explicitly selected Sniper DEMO re-entry path ignores that account daily stop, but keeps per-trade risk, broker SL/TP, exposure, emergency STOP and order-uncertainty guards; close on the opposite signal, stop to entry at TP1; OFF, the emergency STOP latch or a bridge restart switches it off; every decision is written to the append-only bridge/autotrade_journal.jsonl (never bundled).",
        "Owner-set risk limits (owner-risk-limits-v1, bridge/ownerlimits.py, owner decision 18 Dec 2026): the figures above are the defaults while not set; in the PC-local app (Settings > Risk limits) the owner may set the risk per trade from 0.1% to 5% and the daily loss limit from 1% to 80%. Risk applies to every automatic entry; the daily value applies to manual and Market-execution orders, generic DEMO automation and REAL/Sniper REAL automation, while Sniper DEMO re-entry reports but ignores that daily stop; raising a limit needs a typed confirmation such as SET DAILY LOSS 20%, lowering applies at once, every change is written to bridge/owner_risk_limits.jsonl (never bundled); the 0.10-lot cap per order stays fixed; a damaged record applies 0.25% / 1% everywhere.",
        "Owner-set trading cost (owner-fees-v1, bridge/ownerfees.py, owner request 20 Dec 2026): protected entries need a known round-trip commission per 1.00 lot; in the PC-local app (Sniper Entry > Execution > Trading cost) the owner saves it once per Exness account with a typed confirmation such as SET FEE 0, written to bridge/owner_fees.jsonl (never bundled); unknown stays blocked (FEE_UNCONFIGURED) and AURUM_MT5_ROUND_TRIP_FEE_PER_LOT from START_PROTECTED_LOCAL.bat still wins.",
        "No credentials, bridge token, account details, machine-specific MT5 path, logs, or node_modules are included.",
        "Install steps: see START_HERE_LOCAL_PACKAGE.txt.",
        f"Built app SHA-256: {hashlib.sha256(page).hexdigest()}",
        "",
    ]
    return "\n".join(text).encode("utf-8")


def expected_member(member: str, prefix: str, page_manifest: bytes) -> bytes | None:
    if member == prefix + "PACKAGE_MANIFEST.txt":
        return page_manifest
    if not member.startswith(prefix) or member.endswith("/"):
        return None
    rel = member[len(prefix):]
    path = ROOT.joinpath(*Path(rel).parts)
    return path.read_bytes() if path.is_file() else None


def _make_windows_zipinfo(filename: str, date_time: tuple[int, int, int, int, int, int] | None = None) -> zipfile.ZipInfo:
    """Build a clean MS-DOS/Windows ZipInfo so Windows File Explorer (zipfldr.dll)
    opens and extracts every entry without stumbling on modeless Unix external_attr."""
    dt = date_time if (date_time and date_time >= (1980, 1, 1, 0, 0, 0)) else (2026, 11, 26, 12, 0, 0)
    zinfo = zipfile.ZipInfo(filename=filename, date_time=dt)
    zinfo.create_system = 0  # FAT / Windows Explorer native
    if filename.endswith("/"):
        zinfo.compress_type = zipfile.ZIP_STORED
        zinfo.external_attr = 0x10  # FILE_ATTRIBUTE_DIRECTORY
    else:
        zinfo.compress_type = zipfile.ZIP_DEFLATED
        zinfo.external_attr = 0x20  # FILE_ATTRIBUTE_ARCHIVE
    return zinfo


def check_package(path: Path, refresh: bool = False) -> list[str]:
    prefix = path.stem + "/"
    if not path.is_file() and not refresh:
        return [f"{path.name}: missing"]
    built_page = ROOT / "dist" / "index.html"
    if not built_page.is_file():
        return ["dist/index.html is missing; run npm run build first"]
    page_bytes = built_page.read_bytes()
    page_manifest = manifest(page_bytes)
    if path.is_file():
        with zipfile.ZipFile(path, "r") as src:
            entries = [(copy.copy(info), src.read(info.filename)) for info in src.infolist()]
    else:
        # Bootstrap (fresh clone / CI): no committed ZIP to patch, so every
        # required member counts as missing and the rewrite below builds the
        # full package from the workspace.
        entries = []
    stale: list[str] = []
    rewritten: list[tuple[zipfile.ZipInfo, bytes]] = []
    present: set[str] = set()
    seen_dirs: set[str] = set()
    for info, data in entries:
        relative=info.filename[len(prefix):] if info.filename.startswith(prefix) else info.filename
        if obsolete_generated_member(relative):
            stale.append(relative + " (obsolete generated V2 publication; source/journals retained)")
            continue
        if removed_feature_member(relative):
            stale.append(relative + " (removed feature)")
            continue
        if runtime_private_member(relative):
            stale.append(relative + " (private runtime member must be excluded)")
            continue
        if info.filename.endswith("/"):
            seen_dirs.add(info.filename)
            if info.create_system != 0 or (info.external_attr & 0xFF) != 0x10:
                stale.append(info.filename + " (zip header)")
            rewritten.append((_make_windows_zipinfo(info.filename, info.date_time), b""))
            continue
        if info.filename.startswith(prefix):
            present.add(info.filename[len(prefix):])
        expected = expected_member(info.filename, prefix, page_manifest)
        needs_header_fix = (info.create_system != 0) or ((info.external_attr & 0xFF) != 0x20)
        if expected is not None and expected != data:
            stale.append(info.filename[len(prefix):])
            data = expected
        elif needs_header_fix:
            stale.append((info.filename[len(prefix):] if info.filename.startswith(prefix) else info.filename) + " (zip header)")
        rewritten.append((_make_windows_zipinfo(info.filename, info.date_time), data))
    missing = [rel for rel in required_members() if rel not in present]
    if prefix not in seen_dirs:
        stale.append(f"{prefix} (root dir entry)")
    if "PACKAGE_MANIFEST.txt" not in present:
        stale.append("PACKAGE_MANIFEST.txt (missing)")
    if refresh and (stale or missing):
        fd, temp_name = tempfile.mkstemp(prefix=path.stem + "-", suffix=".zip", dir=path.parent)
        os.close(fd)
        try:
            all_files: dict[str, tuple[zipfile.ZipInfo, bytes]] = {}
            for info, data in rewritten:
                if not info.filename.endswith("/"):
                    all_files[info.filename] = (info, data)
            for rel in missing:
                fname = prefix + rel
                all_files[fname] = (
                    _make_windows_zipinfo(fname),
                    ROOT.joinpath(*Path(rel).parts).read_bytes(),
                )
            if "PACKAGE_MANIFEST.txt" not in present:
                fname = prefix + "PACKAGE_MANIFEST.txt"
                all_files[fname] = (_make_windows_zipinfo(fname), page_manifest)
            dir_names: set[str] = {prefix}
            for fname in all_files:
                parts = fname.split("/")[:-1]
                cur = ""
                for p in parts:
                    if p:
                        cur += p + "/"
                        dir_names.add(cur)
            with zipfile.ZipFile(temp_name, "w") as out:
                for dname in sorted(dir_names):
                    out.writestr(_make_windows_zipinfo(dname), b"")
                for fname in sorted(all_files):
                    zinfo, payload = all_files[fname]
                    out.writestr(zinfo, payload)
            os.replace(temp_name, path)
        finally:
            if os.path.exists(temp_name):
                os.unlink(temp_name)
    return stale + [f"{rel} (missing)" for rel in missing]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--refresh", action="store_true", help="rewrite stale ZIP members from the workspace")
    action.add_argument("--check", action="store_true", help="only report whether ZIP members match")
    args = parser.parse_args()
    failed = False
    for package in PACKAGES:
        stale = check_package(package, refresh=args.refresh)
        if stale and not args.refresh:
            failed = True
            print(f"{package.name}: stale members: " + ", ".join(stale))
        elif stale:
            print(f"{package.name}: refreshed {len(stale)} members: " + ", ".join(stale))
        else:
            print(f"{package.name}: in sync")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
