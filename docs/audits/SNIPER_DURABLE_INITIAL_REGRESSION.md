# Retained initial durable scanner regression failure

This full bounded-concurrency run tested the initial scanner implementation before later hardening/capability probing. It exited 1 and was not called a passing full pipeline. Worker/dry-run stages did not execute after Node failure. No existing test assertion was modified or skipped.

```text
not ok 988 - every package the PC's server imports is installed by "npm ci --omit=dev"
  ---
  duration_ms: 4.264845
  type: 'test'
  location: '/home/user/SHELRICKTECK-ANALYSIS/tests/platform/pc-package.test.mjs:72:1'
  failureType: 'testCodeFailure'
  error: 'server/lib/snipersignalstore.js imports "node:sqlite", which is not under "dependencies" in package.json'
  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: true
  actual: false
  operator: '=='
  stack: |-
    TestContext.<anonymous> (file:///home/user/SHELRICKTECK-ANALYSIS/tests/platform/pc-package.test.mjs:84:14)
    Test.runInAsyncScope (node:async_hooks:214:14)
    Test.run (node:internal/test_runner/test:1047:25)
    Test.processPendingSubtests (node:internal/test_runner/test:744:18)
    Test.postRun (node:internal/test_runner/test:1173:19)
    Test.run (node:internal/test_runner/test:1101:12)
    async startSubtestAfterBootstrap (node:internal/test_runner/harness:296:3)
  ...
1..1417
# tests 1417
# suites 0
# pass 1415
# fail 1
# cancelled 0
# skipped 1
# todo 0
# duration_ms 518913.635436
```

The dependency assertion uses `builtinModules`, which does not enumerate experimental node:sqlite on the tested Node 22 runtime. `process.getBuiltinModule('node:sqlite')` exposes the built-in. The implementation now probes this capability lazily inside database creation, so unsupported Node runtimes fail closed for the scanner while legacy diagnostics can still import/start. No fake npm dependency or test exception was added. Both the unchanged packaging test and actual packaged production Node process/restart smoke were rerun. Final full regression is recorded separately.
