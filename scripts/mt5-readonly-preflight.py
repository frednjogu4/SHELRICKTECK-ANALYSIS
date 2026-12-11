#!/usr/bin/env python3
"""Safe local dependency inspection, including when the native bridge cannot start."""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'bridge'))
from diagnosticstate import readonly_runtime_preflight
print(json.dumps(readonly_runtime_preflight(), indent=2))
