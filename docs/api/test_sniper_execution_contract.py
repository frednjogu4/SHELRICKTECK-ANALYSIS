"""Offline documentation-contract checks; no application or broker is imported.

Run: python3 -m unittest discover -s docs/api -p 'test_*.py' -v
Optional full OpenAPI validation uses openapi-spec-validator, outside app dependencies.
"""
import json
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = json.loads((ROOT / 'docs/api/sniper-execution-v2.openapi.json').read_text())
SCHEMAS = CONTRACT['components']['schemas']
EXPECTED = {
    ('get', '/capabilities'), ('get', '/context'), ('get', '/market-evidence'),
    ('post', '/sessions'), ('get', '/sessions/{sessionId}'),
    ('post', '/sessions/{sessionId}/activation-challenges'),
    ('post', '/sessions/{sessionId}/activate'), ('post', '/sessions/{sessionId}/stop'),
    ('post', '/order-intents'), ('get', '/order-intents/{intentId}'),
    ('get', '/positions'), ('post', '/sessions/{sessionId}/exit-jobs'),
    ('get', '/sessions/{sessionId}/profit'), ('get', '/history'), ('get', '/events'),
    ('get', '/safety/stop'), ('post', '/safety/stop'),
    ('post', '/safety/stop/release-challenges'), ('post', '/safety/stop/release'),
}


def walk(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


class ProposedExecutionContractTests(unittest.TestCase):
    def test_design_only_relative_local_server(self):
        self.assertEqual(CONTRACT['openapi'], '3.0.3')
        self.assertEqual(CONTRACT['servers'][0]['url'], '/api/v2/execution')
        self.assertIn('Not implemented or enabled', CONTRACT['info']['description'])
        self.assertIn('ANALYSIS_ONLY', CONTRACT['info']['description'])

    def test_exact_route_inventory_and_prose_parity(self):
        actual = {(method, path) for path, item in CONTRACT['paths'].items()
                  for method in item}
        self.assertEqual(actual, EXPECTED)
        prose = (ROOT / 'docs/SNIPER_EXECUTION_BACKEND_API_SPEC.md').read_text()
        for method, path in EXPECTED:
            self.assertIn(f'`{method.upper()} {path}', prose)

    def test_unique_operations_and_bound_path_parameters(self):
        ids = []
        for path, item in CONTRACT['paths'].items():
            for op in item.values():
                ids.append(op['operationId'])
                path_params = {p['name'] for p in op['parameters'] if p.get('in') == 'path'}
                self.assertEqual(set(re.findall(r'\{([^}]+)\}', path)), path_params)
                self.assertTrue(all(p['required'] for p in op['parameters'] if p.get('in') == 'path'))
        self.assertEqual(len(ids), len(set(ids)))

    def test_local_references_resolve(self):
        for node in walk(CONTRACT):
            if '$ref' in node:
                self.assertTrue(node['$ref'].startswith('#/'))
                target = CONTRACT
                for key in node['$ref'][2:].split('/'):
                    target = target[key.replace('~1', '/').replace('~0', '~')]
                self.assertIsInstance(target, dict)

    def test_writes_require_idempotency_and_operator_csrf(self):
        for path, item in CONTRACT['paths'].items():
            if 'post' not in item:
                continue
            op = item['post']
            refs = {p.get('$ref') for p in op['parameters']}
            self.assertIn('#/components/parameters/IdempotencyKey', refs)
            self.assertTrue(op['requestBody']['required'])
            if op['security'] == [{'operatorSession': []}]:
                self.assertIn('#/components/parameters/CsrfToken', refs)
            elif path.endswith('/exit-jobs'):
                self.assertIn('#/components/parameters/ConditionalCsrfToken', refs)

    def test_no_browser_order_submission_authority(self):
        op = CONTRACT['paths']['/order-intents']['post']
        self.assertEqual(op['security'], [{'executionService': []}])
        self.assertEqual(set(SCHEMAS['IntentRequest']['properties']),
                         {'sessionId', 'planRef', 'configVersion', 'authorizationGeneration'})
        self.assertIn('202', op['responses'])
        self.assertNotIn('price', SCHEMAS['IntentRequest']['properties'])

    def test_all_request_objects_are_strict(self):
        for schema in SCHEMAS.values():
            if schema.get('type') == 'object':
                self.assertIs(schema['additionalProperties'], False)
                self.assertLessEqual(set(schema.get('required', [])), set(schema['properties']))
        all_fields = set().union(*(set(s.get('properties', {})) for s in SCHEMAS.values()))
        for forbidden in ('ignoreStop', 'releaseEnabled', 'authorized', 'riskPassed', 'newsClear',
                          'password', 'token', 'accountId', 'login'):
            self.assertNotIn(forbidden, all_fields)

    def test_unknown_profit_and_default_exit_are_honest(self):
        profit = SCHEMAS['Profit']['properties']
        for name in ('realizedNet', 'baselineBalance', 'targetAmount', 'targetLatchedAt'):
            self.assertTrue(profit[name]['nullable'])
        self.assertFalse(SCHEMAS['SessionConfig']['properties']['closeOwnedOnTarget']['default'])
        self.assertEqual(SCHEMAS['SessionConfig']['properties']['maxOpenPositions']['enum'], [1])
        self.assertEqual(SCHEMAS['ActivationRequest']['properties']['acknowledgeBoundedAutomation']['enum'], [True])
        self.assertEqual(SCHEMAS['StopReleaseRequest']['properties']['acknowledgeNoAutomaticResume']['enum'], [True])

    def test_sse_is_stream_not_command_endpoint(self):
        op = CONTRACT['paths']['/events']['get']
        response = op['responses']['200']
        self.assertIn('text/event-stream', response['content'])
        self.assertEqual(response['x-event-schema']['$ref'], '#/components/schemas/Event')
        self.assertIn('never replay commands', op['summary'])

    def test_all_errors_and_account_responses_are_no_store(self):
        for item in CONTRACT['paths'].values():
            for op in item.values():
                self.assertTrue(op['security'])
                for code in ('400', '401', '403', '409', '422', '429', '503'):
                    self.assertEqual(op['responses'][code]['$ref'], '#/components/responses/Error')
                for response in op['responses'].values():
                    if '$ref' not in response:
                        self.assertEqual(response['headers']['Cache-Control']['schema']['enum'], ['no-store'])
        self.assertEqual(set(SCHEMAS['Error']['properties']['retryPolicy']['enum']),
                         {'READ_ONLY_RETRY', 'NEW_REVIEW_REQUIRED', 'RECONCILE_ONLY', 'NEVER'})

    def test_companion_documents_exist_and_scope_is_explicit(self):
        for name in ('SNIPER_EXECUTION_BACKEND_API_SPEC.md', 'SNIPER_EXECUTION_BUILD_CHECKLIST.md'):
            prose = (ROOT / 'docs' / name).read_text()
            self.assertIn('Deriv', prose)
            self.assertIn('REAL only', prose)
            self.assertIn('ANALYSIS_ONLY', prose)
        checklist = (ROOT / 'docs/SNIPER_EXECUTION_BUILD_CHECKLIST.md').read_text()
        self.assertNotIn('- [x]', checklist)


if __name__ == '__main__':
    unittest.main()
