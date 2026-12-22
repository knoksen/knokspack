import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import {
    parseAutomationEvidence, parseAutomationEvidenceFile, observationAge, workflowInventory,
    createAutomationReview, MAX_EVIDENCE_BYTES,
} from '../../services/automation.ts';
import { MODULE_IDS, TABLE_IDS, JOB_IDS } from '../../services/operations.ts';
import { parseCollectorArgs, observeConnector, collectEvidence } from '../../scripts/automation-evidence.mjs';

const row = (connector = 'n8n') => ({
    connector, scope: 'loopback-http', checkedAt: '2026-12-22T05:00:00Z',
    elapsedMs: 22, status: 'http_response', httpStatus: 200,
});
const report = () => ({ schemaVersion: 1, kind: 'knokspack-automation-evidence', advisoryOnly: true, observations: [row(), row('gateway')] });
const snapshot = () => ({
    schemaVersion: 1, generatedAt: '2026-12-22T05:00:00Z', pluginVersion: '3.0.0',
    modules: MODULE_IDS.map(id => ({ id, registered: true, readable: true, included: true })),
    tables: TABLE_IDS.map(id => ({ id, present: true })),
    jobs: JOB_IDS.map((id, i) => ({
        id, expected: i !== 2, handlerRegistered: true, nextRunAt: i === 0 ? '2026-12-22T05:05:00Z' : i === 1 ? '2026-12-22T04:59:00Z' : null,
    })),
    cron: { automaticSpawnDisabled: false }, security: { initialized: true },
    backup: { initialized: true, scheduleEnabled: false, recordStatus: 'none', latestCompletedDbTime: null },
    analytics: { trackingConfigured: false }, ai: { provider: 'openai', configured: true },
});

test('strict evidence parser accepts exact known, advisory-only observations', () => {
    assert.deepEqual(parseAutomationEvidence(report()), report());
    const timeout = { ...row(), status: 'timeout', httpStatus: null };
    assert.deepEqual(parseAutomationEvidence({ ...report(), observations: [timeout] }).observations[0], timeout);
});

test('rejects unknown, duplicate, missing or extra connector data, including possible secrets', () => {
    for (const value of [
        { ...report(), advisoryOnly: false }, { ...report(), schemaVersion: 2 },
        { ...report(), command: 'fixture-command' }, { ...report(), observations: [] },
        { ...report(), observations: [row(), row()] },
        { ...report(), observations: [{ ...row(), connector: 'unknown' }] },
        { ...report(), observations: [{ ...row(), token: 'fixture-secret' }] },
        { ...report(), observations: [{ ...row(), scope: 'live-integration' }] },
        { ...report(), observations: [{ ...row(), checkedAt: '2026-02-30T05:00:00Z' }] },
        { ...report(), observations: [{ ...row(), elapsedMs: -1 }] },
        { ...report(), observations: [{ ...row(), httpStatus: 999 }] },
        { ...report(), observations: [{ ...row(), httpStatus: null }] },
        { ...report(), observations: [{ ...row(), status: 'timeout' }] },
    ]) assert.throws(() => parseAutomationEvidence(value), /Unsupported automation evidence/);
});

test('rejects malformed and oversized local JSON even in UTF-8 multibyte content', () => {
    assert.deepEqual(parseAutomationEvidenceFile(JSON.stringify(report())), report());
    assert.throws(() => parseAutomationEvidenceFile('{oops'), /Unsupported/);
    assert.throws(() => parseAutomationEvidenceFile(' '.repeat(MAX_EVIDENCE_BYTES + 1)), /64 KiB/);
    assert.throws(() => parseAutomationEvidenceFile('é'.repeat(MAX_EVIDENCE_BYTES / 2 + 1)), /64 KiB/);
});

test('age guidance distinguishes old and future observations without claiming SLA', () => {
    const at = row().checkedAt;
    assert.equal(observationAge(at, Date.parse(at)), 'recent');
    assert.equal(observationAge(at, Date.parse(at) + 16 * 60 * 1000), 'older');
    assert.equal(observationAge(at, Date.parse(at) - 120_000), 'future');
});

test('real scheduled-hook projection preserves expected opt-out and past due status', () => {
    assert.deepEqual(workflowInventory(snapshot()).map(x => x.state), ['Scheduled', 'Due / past due', 'Not expected']);
    const data = snapshot();
    data.jobs[0].handlerRegistered = false;
    data.jobs.reverse();
    assert.deepEqual(workflowInventory(data).map(x => x.state), ['Handler missing', 'Due / past due', 'Not expected']);
});

test('review packet includes only projected schedule data and separately labels imported evidence', () => {
    const data = snapshot();
    data.api_key = 'fixture-secret';
    data.jobs[0].args = ['fixture-secret'];
    const output = createAutomationReview(data, report());
    assert.equal(output.kind, 'knokspack-automation-review');
    assert.equal(output.advisoryOnly, true);
    assert.equal(output.wordpress.source, 'operations-snapshot');
    assert.equal(output.external.source, 'unverified-local-file');
    assert.equal(output.wordpress.jobs.length, 3);
    assert.equal(output.wordpress.observedAt, data.generatedAt);
    assert.doesNotMatch(JSON.stringify(output), /fixture-secret|api_key|modules|tables/);
    assert.equal(createAutomationReview(null, report()).wordpress, null);
    assert.equal(createAutomationReview(data, null).external, null);
    assert.throws(() => createAutomationReview(null, null), /No observations/);
});

test('collector only accepts explicit numeric ports and fixed target IDs', () => {
    assert.deepEqual(parseCollectorArgs(['--n8n-port', '8080', '--gateway-port', '9000']), [
        { connector: 'n8n', port: 8080 }, { connector: 'gateway', port: 9000 },
    ]);
    for (const args of [[], ['--n8n-url', 'https://example.invalid'], ['--n8n-port', '0'],
        ['--n8n-port', '65536'], ['--gateway-port', '1e3'], ['--n8n-port', '5', '--n8n-port', '6']]) {
        assert.throws(() => parseCollectorArgs(args), /invalid arguments/);
    }
});

async function fixtureServer(handler, run) {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try { await run(server.address().port); }
    finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

test('actual synthetic loopback HTTP requests use fixed paths and never export bodies', async () => {
    const requests = [];
    await fixtureServer((req, res) => {
        requests.push([req.method, req.url, req.headers.authorization]);
        res.writeHead(req.url === '/healthz' ? 200 : 401, { 'Content-Type': 'text/plain' });
        res.end('fixture-private-body');
    }, async port => {
        const evidence = await collectEvidence([{ connector: 'n8n', port }, { connector: 'gateway', port }]);
        assert.deepEqual(requests, [['GET', '/healthz', undefined], ['GET', '/health', undefined]]);
        assert.deepEqual(evidence.observations.map(x => [x.connector, x.status, x.httpStatus]), [
            ['n8n', 'http_response', 200], ['gateway', 'http_response', 401],
        ]);
        assert.doesNotMatch(JSON.stringify(evidence), /fixture-private|127\.0\.0\.1|port/);
    });
});

test('loopback redirects are observed but not followed', async () => {
    const paths = [];
    await fixtureServer((req, res) => {
        paths.push(req.url);
        res.writeHead(302, { Location: '/private' });
        res.end();
    }, async port => {
        const result = await observeConnector({ connector: 'n8n', port });
        assert.equal(result.httpStatus, 302);
        assert.deepEqual(paths, ['/healthz']);
    });
});

test('deadline stops a hanging request and yields timeout', async () => {
    await fixtureServer((_req, _res) => { /* intentionally no response */ }, async port => {
        const result = await observeConnector({ connector: 'gateway', port }, { deadlineMs: 40 });
        assert.equal(result.status, 'timeout');
        assert.equal(result.httpStatus, null);
    });
});

test('invalid collection is rejected before any probing', async () => {
    await assert.rejects(collectEvidence([{ connector: 'n8n', port: 1234 }, { connector: 'other', port: 1234 }]), /invalid targets/);
    await assert.rejects(collectEvidence([{ connector: 'n8n', port: 1 }, { connector: 'n8n', port: 2 }]), /invalid targets/);
});

test('CLI emits parseable evidence against a local fixture, without dumping body or endpoint', async () => {
    await fixtureServer((_req, res) => { res.writeHead(204); res.end(); }, async port => {
        const child = spawn(process.execPath, ['--experimental-strip-types',
            fileURLToPath(new URL('../../scripts/automation-evidence.mjs', import.meta.url)), '--n8n-port', String(port)]);
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8').on('data', data => stdout += data);
        child.stderr.setEncoding('utf8').on('data', data => stderr += data);
        const [code] = await once(child, 'close');
        assert.equal(code, 0, stderr);
        const data = parseAutomationEvidenceFile(stdout);
        assert.equal(data.observations[0].httpStatus, 204);
        assert.equal(data.observations[0].connector, 'n8n');
        assert.doesNotMatch(stdout, /127\.0\.0\.1/);
    });
});

test('a dropped connection reports a network error without interpreting an HTTP status', async () => {
    await fixtureServer((req, _res) => req.socket.destroy(), async port => {
        const result = await observeConnector({ connector: 'gateway', port });
        assert.equal(result.status, 'network_error');
        assert.equal(result.httpStatus, null);
    });
});
