"""Owner-local READ-ONLY inspection. No MT5 import, initialize, login or writes.
Run: python bridge\inspect_bridge.py (Windows). Keep output on your PC.
Never prints raw command lines, tokens, passwords or full account numbers.
"""
import hashlib
import json
import ntpath
import os
from pathlib import Path
import re
import secrets
import subprocess
import urllib.request

ROOT = Path(__file__).resolve().parent


def classify_inventory(processes, listeners, configured_path=''):
    """Pure projection: raw process arguments never leave this function."""
    bridges, terminals = [], []
    for row in processes:
        name = str(row.get('Name') or '').lower()
        command = str(row.get('CommandLine') or '')
        pid = row.get('ProcessId')
        exe = row.get('ExecutablePath')
        if name in ('terminal.exe', 'terminal64.exe'):
            terminals.append({'pid': pid, 'executable': exe, 'file_version': row.get('FileVersion')})
        if name.startswith(('python', 'py.exe')) and re.search(r'(?i)(?:^|[\\/\s"])mt5_bridge\.py(?:"|\s|$)', command):
            # Only a script path, never surrounding arguments (which may be secret).
            match = re.search(r'(?i)"([^"\r\n]*[\\/]mt5_bridge\.py)"|([^\s"]*mt5_bridge\.py)', command)
            script = next((v for v in match.groups() if v), None) if match else None
            bridges.append({'pid': pid, 'executable': exe, 'script': script, 'file_version': row.get('FileVersion')})
    owners = {str(row.get('OwningProcess')) for row in listeners}
    known = {str(row['pid']) for row in bridges}
    configured = ntpath.normcase(ntpath.normpath(configured_path)) if configured_path else None
    matches = [ntpath.normcase(ntpath.normpath(row['executable'])) == configured
               for row in terminals if row['executable']] if configured else []
    return {'bridges': bridges, 'terminals': terminals, 'listeners': listeners,
            'duplicate_bridge_processes': len(bridges) > 1,
            'split_port_owners': len(owners) > 1,
            'unrecognized_port_owner': bool(owners - known),
            'multiple_terminal_processes': len(terminals) > 1,
            'configured_terminal_running': any(matches) if matches else None}


def read_bridge_diagnostics():
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    token = (ROOT / 'bridge_token.txt').read_text(encoding='utf-8-sig').strip()
    sid = secrets.token_urlsafe(24)
    payload = {'type': 'diagnostics', 'token': token, '_sid': sid}
    request = urllib.request.Request('http://127.0.0.1:8788/bridge', data=json.dumps(payload).encode(),
                                     headers={'Content-Type': 'application/json', 'X-Aurum-Session': sid})
    with opener.open(request, timeout=10) as response:
        result = json.load(response).get('diagnostics', {})
    # Project known fields; never print raw responses from an unidentified server.
    runtime = result.get('runtime') or {}
    binding = result.get('binding') or {}
    return {**{key: result.get(key) for key in ('auth_test_mode', 'execution_enabled', 'package_version', 'terminal_build')},
            'runtime': {key: runtime.get(key) for key in ('pid', 'bundle', 'bridge_sha256', 'disk_bridge_sha256', 'started_at', 'ui_build')},
            'binding': {key: binding.get(key) for key in ('bound', 'terminal_freshness', 'terminal_account_matches_bound',
                'terminal_server_matches_bound', 'configured_terminal_matches')}}


def main():
    if os.name != 'nt':
        print('BLOCKED: Windows owner-local inspection required. No connector or login attempted.')
        return 2
    # Capture command lines only internally for classification. Never echo them.
    command = """$ErrorActionPreference='Stop';
$p=@(Get-CimInstance -ClassName Win32_Process -Filter "Name LIKE 'python%' OR Name='py.exe' OR Name='terminal64.exe' OR Name='terminal.exe'" | Select-Object ProcessId,Name,ExecutablePath,CommandLine,@{Name='FileVersion';Expression={if($_.ExecutablePath){try{(Get-Item -LiteralPath $_.ExecutablePath -ErrorAction Stop).VersionInfo.FileVersion}catch{$null}}}});
$l=@(Get-NetTCPConnection -State Listen | Where-Object {$_.LocalPort -in @(8787,8788)} | Select-Object LocalPort,OwningProcess);
@{processes=$p;listeners=$l}|ConvertTo-Json -Depth 4 -Compress"""
    try:
        completed = subprocess.run(['powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
                                   capture_output=True, text=True, timeout=25, check=True)
        rows = json.loads(completed.stdout)
        path_file = ROOT / 'terminal_path.txt'
        saved = path_file.read_text(encoding='utf-8-sig').strip().strip('"') if path_file.exists() else ''
        configured = os.environ.get('AURUM_MT5_PATH', '').strip().strip('"') or saved
        report = classify_inventory(rows['processes'], rows['listeners'], configured)
        report['inspection_folder'] = str(ROOT)
        report['configured_terminal_in_this_shell'] = configured or None
        report['saved_terminal_path'] = saved or None
        report['note'] = 'Shell/files are not proof of the running process environment. Match PID and loaded code hash below.'
        report['disk_bridge_sha256'] = hashlib.sha256((ROOT / 'mt5_bridge.py').read_bytes()).hexdigest()
        print(json.dumps(report, indent=2))
    except Exception:
        print('UNKNOWN: Windows process inventory failed. No raw error or credentials printed; do not restart blindly.')
        return 2
    # Do not send the installation secret to an unrecognized/split port owner.
    if report['unrecognized_port_owner'] or report['split_port_owners'] or not report['listeners']:
        print('BLOCKED: bridge port ownership is missing, split or unrecognized. No authenticated request sent.')
        return 2
    try:
        print(json.dumps({'authenticated_read_only_diagnostics': read_bridge_diagnostics()}, indent=2))
    except Exception:
        print('UNKNOWN: authenticated diagnostics unavailable. No login, retry, MT5 initialization or restart attempted.')
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
