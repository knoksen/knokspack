import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
    MODULE_IDS, TABLE_IDS, JOB_IDS, parseOperationsSnapshot,
    serializeOperationsSnapshot, moduleState, jobState, assessOperations, compareOperations,
    MAX_OPERATIONS_FILE_BYTES, parseOperationsFile,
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

test('local import accepts only bounded JSON and discards unknown nested fields', () => {
    const data = fixture();
    data.ai.secret = 'fixture-secret';
    assert.deepEqual(parseOperationsFile(JSON.stringify(data)), fixture());
    assert.throws(() => parseOperationsFile('{oops'), /not valid JSON/);
    assert.throws(() => parseOperationsFile(' '.repeat(MAX_OPERATIONS_FILE_BYTES + 1)), /64 KiB/);
    assert.throws(() => parseOperationsFile(JSON.stringify({ ...data, ignored: 'é'.repeat(MAX_OPERATIONS_FILE_BYTES / 2) })), /64 KiB/);
    assert.throws(() => parseOperationsFile(JSON.stringify({ ...data, schemaVersion: 0 })), /Unsupported/);
});

test('strict timestamp validation rejects impossible dates and time rollover', () => {
    for (const generatedAt of ['2026-02-30T01:00:00Z', '2026-12-22T24:00:00Z', '2026-12-22T03:00:00+01:00']) {
        assert.throws(() => parseOperationsSnapshot({ ...fixture(), generatedAt }), /Unsupported/);
    }
    const data = fixture();
    data.backup = { ...data.backup, recordStatus: 'recorded', latestCompletedDbTime: '2026-02-29 01:00:00' };
    assert.throws(() => parseOperationsSnapshot(data), /Unsupported/);
    assert.throws(() => parseOperationsSnapshot({ ...fixture(), pluginVersion: '1'.repeat(100) + '.0.0' }), /Unsupported/);
});

test('action center prioritizes observed faults and separates unknown and review', () => {
    const data = fixture();
    data.modules[0].readable = false;
    data.modules[0].included = false;
    data.security.initialized = false;
    data.tables[0].present = null;
    data.tables[1].present = false;
    data.jobs[0].handlerRegistered = false;
    data.jobs[1].nextRunAt = data.generatedAt;
    data.cron.automaticSpawnDisabled = true;
    data.ai.configured = false;
    const report = assessOperations(data);
    const severity = Object.fromEntries(report.findings.map(f => [f.id, f.severity]));
    assert.deepEqual(severity, {
        'job:knokspack_security_scan': 'attention', 'module:security': 'attention', 'security:instance': 'attention',
        'table:activity_log': 'unknown', 'ai:configuration': 'review', 'backup:record': 'review',
        'cron:spawn': 'review', 'job:knokspack_daily_cleanup': 'review', 'table:backups': 'review',
    });
    assert.deepEqual(report.findings.map(f => f.severity), [
        'attention', 'attention', 'attention', 'unknown', 'review', 'review', 'review', 'review', 'review',
    ]);
});

test('intentionally excluded module, opt-out and disabled analytics are not falsely marked as faults', () => {
    const data = fixture();
    data.modules[0] = { ...data.modules[0], registered: false, included: false };
    data.security.initialized = false;
    data.jobs[0] = { ...data.jobs[0], expected: false, nextRunAt: null, handlerRegistered: false };
    data.backup = { ...data.backup, recordStatus: 'recorded', latestCompletedDbTime: '2026-12-22 01:45:00' };
    assert.deepEqual(assessOperations(data).findings, []);
});

test('backup unknown and schedule mismatch stay distinct from missing record', () => {
    const data = fixture();
    data.modules.find(m => m.id === 'backup').registered = false;
    data.modules.find(m => m.id === 'backup').included = false;
    data.backup.scheduleEnabled = true;
    data.backup.recordStatus = 'unknown';
    const report = assessOperations(data);
    assert.equal(report.findings.find(f => f.id === 'backup:schedule').severity, 'attention');
    assert.equal(report.findings.find(f => f.id === 'backup:record').severity, 'unknown');
});

test('assessment is advisory and does not reproduce unrecognized fields', () => {
    const data = fixture();
    data.backup.rawPath = 'fixture-secret';
    data.ai.token = 'fixture-secret';
    assert.doesNotMatch(JSON.stringify(assessOperations(data)), /fixture-secret/);
});

const pair = () => {
    const before = fixture();
    const after = fixture();
    after.generatedAt = '2026-12-22T02:15:00Z';
    return [before, after];
};

test('comparison detects condition changes by stable ID even when arrays are reordered', () => {
    const [before, after] = pair();
    after.modules.reverse();
    after.tables.reverse();
    after.jobs.reverse();
    after.modules.find(m => m.id === 'ads').included = false;
    after.tables.find(t => t.id === 'analytics').present = null;
    after.jobs.find(j => j.id === 'knokspack_security_scan').nextRunAt = null;
    after.ai.configured = false;
    after.pluginVersion = '3.0.1';
    const result = compareOperations(before, after);
    assert.deepEqual(result.changes.map(row => row.id), [
        'plugin:version', 'module:ads', 'table:analytics', 'job:knokspack_security_scan', 'ai:configured',
    ]);
    assert.equal(result.changes.find(row => row.id === 'table:analytics').after, 'Unknown');
    assert.equal(result.changes.find(row => row.id === 'ai:configured').after, 'No');
});

test('comparison ignores routine rescheduling but detects due state and handler changes', () => {
    const [before, after] = pair();
    after.jobs[0].nextRunAt = '2026-12-22T04:00:00Z';
    assert.deepEqual(compareOperations(before, after).changes, []);
    after.jobs[0].nextRunAt = '2026-12-22T02:10:00Z';
    assert.match(compareOperations(before, after).changes[0].after, /Due \/ past due/);
    after.jobs[0].handlerRegistered = false;
    assert.match(compareOperations(before, after).changes[0].after, /Handler missing/);
});

test('comparison does not imply success when backup record advances or analytics is enabled', () => {
    const [before, after] = pair();
    after.backup.recordStatus = 'recorded';
    after.backup.latestCompletedDbTime = '2026-12-22 02:05:00';
    after.analytics.trackingConfigured = true;
    assert.deepEqual(compareOperations(before, after).changes, [
        { id: 'backup:record', before: 'No completed record found', after: 'Recorded · 2026-12-22 02:05:00 (database time)' },
        { id: 'analytics:tracking-configured', before: 'No', after: 'Yes' },
    ]);
});

test('comparison rejects same-time, reversed and incompatible snapshots', () => {
    const [before, after] = pair();
    assert.throws(() => compareOperations(before, before), /older/);
    assert.throws(() => compareOperations(after, before), /older/);
    assert.throws(() => compareOperations({ ...before, schemaVersion: 2 }, after), /Unsupported/);
});

const cli = (args) => spawnSync(process.execPath, [
    '--experimental-strip-types', fileURLToPath(new URL('../../scripts/operations-report.mjs', import.meta.url)), ...args,
], { encoding: 'utf8', timeout: 5000 });

test('CLI report reads local files, produces versioned advisory JSON, requires source confirmation for comparison', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knokspack-ops-'));
    try {
        const [before, after] = pair();
        const oldFile = join(dir, 'old.json');
        const currentFile = join(dir, 'current.json');
        after.ai.configured = false;
        after.ai.secret = 'fixture-secret';
        writeFileSync(oldFile, JSON.stringify(before));
        writeFileSync(currentFile, JSON.stringify(after));
        const single = cli([currentFile]);
        assert.equal(single.status, 0, single.stderr);
        const singleReport = JSON.parse(single.stdout);
        assert.equal(singleReport.source, 'unverified-local-file');
        assert.equal(singleReport.advisoryOnly, true);
        assert.equal(singleReport.comparison, null);
        assert.doesNotMatch(single.stdout, /fixture-secret/);
        const notConfirmed = cli([currentFile, '--baseline', oldFile]);
        assert.equal(notConfirmed.status, 2);
        assert.equal(notConfirmed.stdout, '');
        const compared = cli([currentFile, '--baseline', oldFile, '--same-source']);
        assert.equal(compared.status, 0, compared.stderr);
        assert.deepEqual(JSON.parse(compared.stdout).comparison.changes, [{ id: 'ai:configured', before: 'Yes', after: 'No' }]);
        assert.doesNotMatch(compared.stdout, /fixture-secret/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI rejects oversize, malformed and missing files without leaking paths or contents', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knokspack-ops-'));
    try {
        const file = join(dir, 'fixture-private.json');
        for (const input of ['not-json-fixture-secret', ' '.repeat(MAX_OPERATIONS_FILE_BYTES + 1)]) {
            writeFileSync(file, input);
            const result = cli([file]);
            assert.equal(result.status, 1);
            assert.equal(result.stdout, '');
            assert.doesNotMatch(result.stderr, /fixture-private|fixture-secret/);
        }
        rmSync(file);
        const missing = cli([file]);
        assert.equal(missing.status, 1);
        assert.doesNotMatch(missing.stderr, /fixture-private/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Jarlhalla Local AI retains its identity and configuration on export and import', () => {
    for (const configured of [true, false]) {
        const ai = { provider: 'jarlhalla', configured };
        const [before, after] = pair();
        const snapshot = parseOperationsSnapshot({ ...after, ai });
        assert.deepEqual(parseOperationsFile(serializeOperationsSnapshot(snapshot)).ai, ai);
        assert.equal(compareOperations(before, snapshot).changes.some(change => change.id === 'ai:provider'), true);
    }
});
