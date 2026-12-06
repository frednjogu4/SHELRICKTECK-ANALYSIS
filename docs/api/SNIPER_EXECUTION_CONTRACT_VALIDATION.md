# Proposed execution contract — documentation validation

## Delivered artifacts

- `../SNIPER_EXECUTION_BACKEND_API_SPEC.md`: design and authority/accounting contracts.
- `../SNIPER_EXECUTION_BUILD_CHECKLIST.md`: fourteen gated developer stages; none marked implemented.
- `sniper-execution-v2.openapi.json`: OpenAPI 3.0.3, 18 paths / 19 operations / 30 schemas. Proposed local `/api/v2/execution` namespace only.
- `test_sniper_execution_contract.py`: offline documentation-contract checks; imports neither application nor broker code.

## Checks actually executed

| Check | Final result |
|---|---|
| `python3 -m unittest discover -s docs/api -p 'test_*.py' -v` | 11 passed |
| OpenAPI validation with `openapi-spec-validator==0.7.2` | Passed |
| Exact API method/path inventory versus Markdown specification | Passed within documentation tests |
| Local reference resolution, path parameters and operation uniqueness | Passed within documentation tests |
| Strict objects, service-only order-intent authorization, write idempotency/CSRF declarations | Passed within documentation tests |
| Nullable unknown accounting, default no target liquidation and explicit recovery acknowledgment | Passed within documentation tests |
| Protected baseline `.arena/execution-readiness/source-hashes.json` | All 16 recorded hashes unchanged |
| `python3 scripts/refresh_local_update_packages.py --check` | Both canonical ZIPs in sync; not rebuilt |
| `git diff --check` | Passed |

First OpenAPI validator attempt failed because the optional EventPayload object declared an empty `required` array, disallowed by OpenAPI 3.0. The declaration was removed (not a validation rule bypass), the companion test adapted for optional required lists, and the full checks above passed on rerun. This records the failed attempt rather than representing it as an uninterrupted green run.

The validator was installed only under `/tmp/sniper-openapi-validator`; no application dependency/lockfile was changed. To reproduce in a disposable environment, install that exact validator version and call `openapi_spec_validator.validate_spec` on the parsed contract. The unittest suite uses only Python's standard library.

## Meaning and limits

These are documentation checks, not operational API, security, broker, Windows, strategy or profitability acceptance tests. OpenAPI cannot enforce runtime policy, identity freshness, conditional product support, actual role authorization, durable writes, reconciliation, target races or conditional CSRF on mixed owner/service exit requests; those require the implementation and independent tests in the checklist.

The application and broker locks are unchanged and execution readiness remains **NOT_READY**. No broker login, order_check, financial action, terminal permission change, STOP release, production adapter registration, merge, deployment or live acceptance test was performed. No full application regression suite was rerun for this documentation-only delivery. Prior regression evidence is not claimed as evidence for a future execution implementation. The screenshot's H4 failure remains unproven; no chart repair is claimed.
