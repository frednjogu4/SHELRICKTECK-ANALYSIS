"""Durable, fail-closed emergency latch. No automatic clearing or settings changes."""
import json
import os
import tempfile
from pathlib import Path


def read_stop(path):
    path = Path(path)
    try:
        if not path.exists():
            return False
        # Any existing but malformed/unknown state is latched, never silently OFF.
        row = json.loads(path.read_text(encoding='utf-8'))
        return not (isinstance(row, dict) and row.get('schema') == 'aurum-stop-v1' and row.get('latched') is False)
    except Exception:
        return True


def persist_stop(path):
    return _write_stop(path, True)


def release_stop(path):
    """Only call after explicit, fresh owner recovery checks. Never called at boot."""
    return _write_stop(path, False)


def _write_stop(path, latched):
    path = Path(path)
    temporary = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, prefix='.stop-', delete=False) as stream:
            temporary = stream.name
            json.dump({'schema':'aurum-stop-v1','latched':latched}, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        return True
    except Exception:
        return False
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)
