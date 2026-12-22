import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MODULE_IDS, TABLE_IDS, JOB_IDS, parseOperationsSnapshot,
    serializeOperationsSnapshot, moduleState, jobState,
} from '../../services/operations.ts';

const fixture = () => ({
    schemaVersion: 1,
    generatedAt: '2026-12-22T02:00:00+00:00',
    pluginVersion: '3.0.0',
    modules: MODULE_IDS.map(id => ({ id, registered: true, readable: true, included: true })),
    tables: TABLE_IDS.map(id => ({ id, present: true })),
    jobs: JOB_IDS.map((id, i) => ({ id, expected: i !== 2, handlerRegistered: true, nextRunAt: i === 2 ? null : '2026-12-22T03:00:00+00:00' })),
    cron: { automaticSpawnDisabled: false },
    security: { initialized: true },
    backup: { initialized: true, scheduleEnabled: false, recordStatus: 'none', latestCompletedDbTime: null },
    analytics: { trackingConfigured: false },
    ai: { provider: 'openai', configured: true },
});

test('parses a valid bounded operations snapshot', () => assert.deepEqual(parseOperationsSnapshot(fixture()), fixture()));
test('schema version must match', () => assert.throws(() => parseOperationsSnapshot({ ...fixture(), schemaVersion: 2 }), /Unsupported/));
test('unexpected extra fields stripped at every level before export', () => {
    const data = fixture();
    data.api_key = 'fixture-secret';
    data.ai.base_url = 'fixture-secret';
    data.modules[0].file = '/fixture-secret';
    data.tables[0].prefix = 'fixture-secret';
    data.jobs[0].args = ['fixture-secret'];
    data.backup.path = 'fixture-secret';
    const output = serializeOperationsSnapshot(data);
    assert.doesNotMatch(output, /fixture-secret|api_key|base_url/);
    assert.deepEqual(JSON.parse(output), fixture());
});
test('rejects missing and duplicate module rows', () => {
    const data = fixture();
    data.modules.pop();
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
    const duplicate = fixture();
    duplicate.modules[1].id = duplicate.modules[0].id;
    assert.throws(() => parseOperationsSnapshot(duplicate), /Unsupported/);
});
test('rejects unknown module identifiers, including path-like values', () => {
    const data = fixture();
    data.modules[0].id = '../fixture-private';
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
});
test('rejects non-boolean state masquerading as enabled', () => {
    const data = fixture();
    data.modules[0].included = 'true';
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
});
test('preserves lookup failure separately from missing table', () => {
    const data = fixture();
    data.tables[0].present = null;
    data.tables[1].present = false;
    assert.equal(parseOperationsSnapshot(data).tables[0].present, null);
    assert.equal(parseOperationsSnapshot(data).tables[1].present, false);
});
test('rejects invalid dates and output-like arbitrary version/date strings', () => {
    assert.throws(() => parseOperationsSnapshot({ ...fixture(), generatedAt: 'not-a-date' }), /Unsupported/);
    assert.throws(() => parseOperationsSnapshot({ ...fixture(), pluginVersion: 'private://example' }), /Unsupported/);
    const data = fixture();
    data.jobs[0].nextRunAt = 'https://example.invalid/private';
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
});
test('completed backup record and raw database time must agree', () => {
    const data = fixture();
    data.backup.recordStatus = 'recorded';
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
    data.backup.latestCompletedDbTime = '2026-12-22 01:55:00';
    assert.equal(parseOperationsSnapshot(data).backup.latestCompletedDbTime, '2026-12-22 01:55:00');
    data.backup.recordStatus = 'unknown';
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
});
test('module states distinguish registry, readability and inclusion', () => {
    const module = fixture().modules[0];
    assert.equal(moduleState(module), 'Included');
    assert.equal(moduleState({ ...module, included: false }), 'Not included');
    assert.equal(moduleState({ ...module, readable: false, included: false }), 'File unavailable');
    assert.equal(moduleState({ ...module, registered: false, included: false }), 'Excluded');
    assert.equal(moduleState({ ...module, registered: false }), 'Unexpected inclusion');
});
test('job status compares timestamps at snapshot time and checks handler and expected flag', () => {
    const data = fixture();
    const job = data.jobs[0];
    assert.equal(jobState(job, data.generatedAt), 'Scheduled');
    assert.equal(jobState({ ...job, nextRunAt: data.generatedAt }, data.generatedAt), 'Due / past due');
    assert.equal(jobState({ ...job, handlerRegistered: false }, data.generatedAt), 'Handler missing');
    assert.equal(jobState({ ...job, nextRunAt: null }, data.generatedAt), 'Not scheduled');
    assert.equal(jobState({ ...job, nextRunAt: null, expected: false }, data.generatedAt), 'Not expected');
    assert.equal(jobState({ ...job, expected: false }, data.generatedAt), 'Unexpected schedule');
});
test('rejects unknown providers and non-allowlisted extra job identifiers', () => {
    assert.throws(() => parseOperationsSnapshot({ ...fixture(), ai: { provider: 'https://example.invalid', configured: true } }), /Unsupported/);
    const data = fixture();
    data.jobs[0].id = 'untrusted_hook';
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
});
