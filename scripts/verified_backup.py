"""Explicit cold-file backup and isolated restore. Never opens the live DB.
Requires operator-established quiescence; hashes are corruption checks, not
identity/authenticity. No overwrites, app installation, STOP edits or replay.
Keep outputs/independent manifest receipt private (not web assets or Git).
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sqlite3

MANIFEST = '.snapshot-manifest.json'
INCOMPLETE = '.SNAPSHOT_INCOMPLETE'
SCHEMA = 'shelricktech-cold-snapshot-v1'


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def relative_name(name):
    if not isinstance(name, str) or not name or '\\' in name or '\x00' in name or ':' in name:
        raise ValueError('INVALID_SNAPSHOT_PATH')
    p = PurePosixPath(name)
    if p.is_absolute() or p.as_posix() != name or any(part in {'.', '..', MANIFEST, INCOMPLETE} for part in p.parts):
        raise ValueError('INVALID_SNAPSHOT_PATH')
    devices = {'con', 'prn', 'aux', 'nul'} | {f'{x}{n}' for x in ('com', 'lpt') for n in range(1, 10)}
    if any(part.endswith((' ', '.')) or part.split('.')[0].casefold() in devices for part in p.parts):
        raise ValueError('NONPORTABLE_SNAPSHOT_PATH')
    return p


def regular(root, name):
    p = root
    for part in relative_name(name).parts:
        p = p / part
        if p.is_symlink():
            raise ValueError('SYMLINK_NOT_ALLOWED')
    if not p.is_file() or not p.resolve().is_relative_to(root.resolve()):
        raise ValueError('SNAPSHOT_FILE_MISSING_OR_UNSAFE')
    return p


def fingerprint(p):
    s = p.stat()
    return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns)


def check_content(p):
    if p.suffix.lower() in {'.sqlite', '.sqlite3', '.db'}:
        connection = sqlite3.connect(p.resolve().as_uri() + '?mode=ro&immutable=1', uri=True)
        try:
            if connection.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                raise ValueError('SQLITE_INTEGRITY_FAILED')
        finally:
            connection.close()
    elif p.suffix.lower() in {'.json', '.jsonl'}:
        def invalid_constant(_):
            raise ValueError('NONFINITE_JSON_NOT_ALLOWED')
        with p.open(encoding='utf-8') as stream:
            if p.suffix.lower() == '.json':
                json.load(stream, parse_constant=invalid_constant)
            else:
                for line in stream:
                    if line.strip():
                        json.loads(line, parse_constant=invalid_constant)


def fresh_destination(source, destination):
    # No existing destination, including empty directories/symlinks, is replaced.
    destination = Path(destination).absolute()
    parent = destination.parent.resolve(strict=True)
    destination = parent / destination.name
    if destination.is_relative_to(source.resolve()):
        raise ValueError('DESTINATION_INSIDE_SOURCE')
    destination.mkdir(mode=0o700)
    write_new(destination / INCOMPLETE, b'INCOMPLETE: do not install, start or replay.\n')
    return destination


def write_new(path, content):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())


def copy_new(source, target):
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'wb') as dst, source.open('rb') as src:
        shutil.copyfileobj(src, dst, 1024 * 1024)
        dst.flush()
        os.fsync(dst.fileno())


def backup(source, destination, files, *, confirm_cold=False):
    source = Path(source)
    if not confirm_cold:
        raise ValueError('OPERATOR_COLD_CONFIRMATION_REQUIRED')
    if source.is_symlink() or not source.is_dir():
        raise ValueError('INVALID_SOURCE_DIRECTORY')
    if not files or len(files) > 1000 or len({name.casefold() for name in files}) != len(files):
        raise ValueError('INVALID_OR_DUPLICATE_FILE_LIST')
    records = []
    for name in files:
        p = regular(source, name)
        if p.name.endswith(('-wal', '-shm', '-journal')):
            raise ValueError('SQLITE_SIDECAR_REQUIRES_OWNER_COLD_SNAPSHOT')
        if p.suffix.lower() in {'.sqlite', '.sqlite3', '.db'} and any(Path(str(p) + suffix).exists() for suffix in ('-wal', '-shm', '-journal')):
            raise ValueError('SQLITE_SIDECAR_REQUIRES_OWNER_COLD_SNAPSHOT')
        before = fingerprint(p)
        hashed = digest(p)
        if fingerprint(p) != before:
            raise ValueError('SOURCE_CHANGED_DURING_HASH')
        records.append((name, before, hashed))
    dest = fresh_destination(source, destination)
    manifest = {'schema': SCHEMA, 'scope': 'COLD_FILES_ONLY_NO_INSTALL_OR_REPLAY', 'files': []}
    for name, before, hashed in records:
        p = regular(source, name)
        if fingerprint(p) != before or digest(p) != hashed:
            raise ValueError('SOURCE_CHANGED_BEFORE_COPY')
        target = dest / name
        copy_new(p, target)
        check_content(target)  # only the copy is opened by SQLite
        if fingerprint(p) != before or digest(p) != hashed or digest(target) != hashed:
            raise ValueError('SOURCE_CHANGED_OR_COPY_CORRUPTED')
        manifest['files'].append({'path': name, 'bytes': target.stat().st_size, 'sha256': hashed})
    # Detect changes in earlier files while later files were copied.
    if any(fingerprint(regular(source, name)) != before or digest(regular(source, name)) != hashed
           or (Path(name).suffix.lower() in {'.sqlite', '.sqlite3', '.db'} and any(Path(str(source / name) + suffix).exists() for suffix in ('-wal', '-shm', '-journal')))
           for name, before, hashed in records):
        raise ValueError('SOURCE_SET_CHANGED')
    encoded = (json.dumps(manifest, indent=2, sort_keys=True) + '\n').encode()
    write_new(dest / MANIFEST, encoded)
    (dest / INCOMPLETE).unlink()  # only our own completion marker, never source data
    return hashlib.sha256(encoded).hexdigest()


def verify(snapshot, expected_manifest_sha256):
    snapshot = Path(snapshot)
    if snapshot.is_symlink() or not snapshot.is_dir() or (snapshot / INCOMPLETE).exists():
        raise ValueError('INCOMPLETE_OR_INVALID_SNAPSHOT')
    if not isinstance(expected_manifest_sha256, str) or len(expected_manifest_sha256) != 64:
        raise ValueError('INDEPENDENT_MANIFEST_SHA256_REQUIRED')
    m = snapshot / MANIFEST
    if m.is_symlink() or not m.is_file() or m.stat().st_size > 1024 * 1024 or digest(m) != expected_manifest_sha256:
        raise ValueError('MANIFEST_INTEGRITY_FAILED')
    encoded = m.read_bytes()
    manifest = json.loads(encoded)
    if manifest.get('schema') != SCHEMA or manifest.get('scope') != 'COLD_FILES_ONLY_NO_INSTALL_OR_REPLAY':
        raise ValueError('UNSUPPORTED_SNAPSHOT')
    files = manifest.get('files')
    if not isinstance(files, list) or not files or len(files) > 1000:
        raise ValueError('INVALID_MANIFEST_FILES')
    seen = set()
    for record in files:
        name = record['path']
        if name.casefold() in seen:
            raise ValueError('DUPLICATE_MANIFEST_PATH')
        seen.add(name.casefold())
        p = regular(snapshot, name)
        if p.stat().st_size != record['bytes'] or digest(p) != record['sha256']:
            raise ValueError('FILE_INTEGRITY_FAILED')
        check_content(p)
    actual = set()
    for p in snapshot.rglob('*'):
        if p.is_symlink():
            raise ValueError('SYMLINK_NOT_ALLOWED')
        if p.is_file():
            actual.add(p.relative_to(snapshot).as_posix())
    if actual != {r['path'] for r in files} | {MANIFEST}:
        raise ValueError('UNDECLARED_SNAPSHOT_FILES')
    return manifest, encoded


def restore(snapshot, destination, expected_manifest_sha256):
    snapshot = Path(snapshot)
    manifest, encoded = verify(snapshot, expected_manifest_sha256)
    dest = fresh_destination(snapshot, destination)
    for record in manifest['files']:
        target = dest / record['path']
        copy_new(regular(snapshot, record['path']), target)
        if digest(target) != record['sha256'] or target.stat().st_size != record['bytes']:
            raise ValueError('RESTORE_INTEGRITY_FAILED')
        check_content(target)
    write_new(dest / MANIFEST, encoded)
    (dest / INCOMPLETE).unlink()
    verify(dest, expected_manifest_sha256)
    return len(manifest['files'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    b = sub.add_parser('backup')
    b.add_argument('--source', required=True)
    b.add_argument('--destination', required=True)
    b.add_argument('--files', nargs='+', required=True)
    b.add_argument('--confirm-cold', action='store_true')
    for name in ('verify', 'restore'):
        p = sub.add_parser(name)
        p.add_argument('--snapshot', required=True)
        p.add_argument('--manifest-sha256', required=True)
        if name == 'restore':
            p.add_argument('--destination', required=True)
    args = parser.parse_args()
    try:
        if args.command == 'backup':
            result = {'manifestSha256': backup(args.source, args.destination, args.files, confirm_cold=args.confirm_cold)}
        elif args.command == 'restore':
            result = {'verifiedFiles': restore(args.snapshot, args.destination, args.manifest_sha256)}
        else:
            result = {'verifiedFiles': len(verify(args.snapshot, args.manifest_sha256)[0]['files'])}
        print(json.dumps(result))
    except Exception as exc:
        # Never echo a JSON value, SQL data, credential or private filename.
        parser.exit(1, 'Snapshot operation refused (' + type(exc).__name__ + '); this tool does not edit source; do not install incomplete output.\n')


if __name__ == '__main__':
    main()
