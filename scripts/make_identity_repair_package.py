#!/usr/bin/env python3
"""Build a versioned, Windows-compatible, read-only repair ZIP; never deploy.
Uses the established private-data exclusion policy and canonical built assets.
"""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import zipfile
from refresh_local_update_packages import ROOT, required_members, _make_windows_zipinfo

VERSION = '21b-identity-repair.1'
NAME = 'AURUM_MT5_IDENTITY_REPAIR_' + VERSION


def build_package():
    bridge = (ROOT/'bridge/mt5_bridge.py').read_text(encoding='utf-8')
    if f'BRIDGE_BUNDLE = "{VERSION}"' not in bridge or 'MT5_AUTH_TEST_MODE = True' not in bridge:
        raise RuntimeError('Repair bridge version/mandatory read-only lock mismatch')
    manifest = json.loads((ROOT/'dist/build.json').read_text())
    page = (ROOT/'dist/index.html').read_bytes()
    if page != (ROOT/'bridge/app.html').read_bytes():
        raise RuntimeError('Build page/bridge mismatch; run npm run build')
    if re.search(rb'<meta name="aurum-build" content="([^"]+)"', page).group(1).decode() != manifest['id']:
        raise RuntimeError('UI build manifest mismatch')
    files = {relative: ROOT.joinpath(relative).read_bytes() for relative in required_members()}
    checksums = {relative: hashlib.sha256(data).hexdigest() for relative, data in files.items()}
    release = {'release_date': '2026-12-01', 'bundle': VERSION, 'ui_build': manifest['id'], 'base_commit': subprocess.check_output(
        ['git','rev-parse','HEAD'], cwd=ROOT, text=True).strip(),
        'source': 'working tree; per-file hashes authoritative (not a clean-commit attestation)',
        'bridge_sha256': checksums['bridge/mt5_bridge.py'], 'auth_test_mode': True,
        'execution_enabled': False, 'owner_confirmed_restart_required': True,
        'instructions': 'bridge/IDENTITY_REPAIR.md', 'sha256': checksums}
    files['REPAIR_MANIFEST.json'] = (json.dumps(release, indent=2, sort_keys=True)+'\n').encode()
    files['SHA256SUMS.txt'] = ''.join(f'{hashlib.sha256(data).hexdigest()}  {relative}\n'
                                      for relative, data in sorted(files.items())).encode()
    destination = ROOT/(NAME+'.zip')
    with zipfile.ZipFile(destination, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(_make_windows_zipinfo(NAME+'/', (2026, 12, 1, 0, 0, 0)), b'')
        for relative, data in sorted(files.items()):
            archive.writestr(_make_windows_zipinfo(NAME+'/'+relative, (2026, 12, 1, 0, 0, 0)), data)
    print(f'{destination.name}: {len(files)} files; UI {manifest["id"]}; bridge SHA-256 {release["bridge_sha256"]}')
    print('ZIP SHA-256: '+hashlib.sha256(destination.read_bytes()).hexdigest())
    return destination


if __name__ == '__main__':
    build_package()
