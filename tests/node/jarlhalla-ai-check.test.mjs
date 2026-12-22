import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
    checkLocalOllama, getJarlhallaAiHealth, parseJarlhallaAiHealth, parseOllamaCheck,
    supportsOllamaCheck, OLLAMA_CHECK_STATES, streamJarlhallaAi,
} from '../../services/jarlhallaAiService.ts';

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
});
const config = () => ({
    status: 'ok', provider: 'openai', model: 'fixture-cloud',
    providers: {
        openai: { configured: true, model: 'fixture-cloud' },
        anthropic: { configured: false, model: 'fixture-claude' },
        ollama: { configured: true, model: 'fixture-local:tag' },
    },
});
const probe = () => ({
    schemaVersion: 1, provider: 'ollama', scope: 'model-list', status: 'model_available',
    checkedAt: '2026-12-22T03:00:00Z', elapsedMs: 23, generationTested: false,
});
const page = (pathname = '/wp-admin/admin.php') => { globalThis.window = { location: { pathname } }; };

test('configuration is bounded and does not treat extra connectivity fields as evidence', () => {
    const data = config();
    data.connected = true;
    data.providers.ollama.key = 'fixture-secret';
    data.providers.other = { configured: true, model: 'fixture-private' };
    assert.deepEqual(parseJarlhallaAiHealth(data), config());
});

test('local-only workspace configuration may omit cloud providers', () => {
    const data = { status: 'ok', provider: 'ollama', model: 'fixture-local', providers: { ollama: { configured: true, model: 'fixture-local' } } };
    assert.deepEqual(parseJarlhallaAiHealth(data), data);
    assert.throws(() => parseJarlhallaAiHealth({ connected: false }), /could not be verified/);
});

test('rejects malformed, unknown, or missing provider configuration', () => {
    const missing = config();
    delete missing.providers.openai;
    const nonBoolean = config();
    nonBoolean.providers.ollama.configured = 'true';
    for (const data of [null, { ...config(), provider: 'unknown' }, missing, nonBoolean, { ...config(), model: '\nprivate' }]) {
        assert.throws(() => parseJarlhallaAiHealth(data), /could not be verified/);
    }
});

test('all catalogue observation states are parsed, never inference evidence', () => {
    for (const status of OLLAMA_CHECK_STATES) {
        const data = { ...probe(), status };
        assert.deepEqual(parseOllamaCheck({ ...data, rawUrl: 'fixture-secret' }), data);
    }
});

test('rejects spoofed generation, malformed date, unknown status, negative timing and invalid schema', () => {
    for (const data of [
        { ...probe(), generationTested: true }, { ...probe(), checkedAt: '2026-02-30T03:00:00Z' },
        { ...probe(), status: 'online' }, { ...probe(), elapsedMs: -1 }, { ...probe(), elapsedMs: 0.5 },
        { ...probe(), provider: 'openai' }, { ...probe(), schemaVersion: 2 }, { ...probe(), scope: 'inference' },
    ]) assert.throws(() => parseOllamaCheck(data), /unsupported response/);
});

test('manual probe sends one credentialed same-origin POST, with no body or redirects', async () => {
    page();
    const calls = [];
    const controller = new AbortController();
    globalThis.fetch = async (...args) => { calls.push(args); return { ok: true, json: async () => probe() }; };
    assert.equal(supportsOllamaCheck(), true);
    assert.deepEqual(await checkLocalOllama(controller.signal), probe());
    assert.equal(calls.length, 1);
    const [url, init] = calls[0];
    assert.equal(url, '/api/jarlhalla-ai/ollama/check');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.signal, controller.signal);
    assert.equal(init.body, undefined);
});

test('no guessed probe route or cloud fallback in native workspace', async () => {
    page('/workspace/knokspack/index.html');
    globalThis.fetch = async () => assert.fail('must not fetch');
    assert.equal(supportsOllamaCheck(), false);
    await assert.rejects(checkLocalOllama(), /unavailable on this workspace/);
});

test('probe HTTP errors do not expose upstream bodies or retry', async () => {
    page();
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { ok: false, status: 502, json: async () => assert.fail('Do not read error details') }; };
    await assert.rejects(checkLocalOllama(), /could not be verified|unavailable/);
    assert.equal(calls, 1);
});

test('configuration read uses the existing path, signal and no cache', async () => {
    page('/workspace/knokspack/index.html');
    const controller = new AbortController();
    globalThis.fetch = async (url, init) => {
        assert.equal(url, '/workspace/health');
        assert.equal(init.credentials, 'same-origin');
        assert.equal(init.cache, 'no-store');
        assert.equal(init.redirect, 'error');
        assert.equal(init.signal, controller.signal);
        return { ok: true, json: async () => config() };
    };
    assert.deepEqual(await getJarlhallaAiHealth(controller.signal), config());
});

test('existing chat call keeps explicit Ollama selection and never retries with cloud provider', async () => {
    page();
    let calls = 0;
    globalThis.fetch = async (url, init) => {
        calls++;
        assert.equal(url, '/api/jarlhalla-ai/chat');
        assert.equal(JSON.parse(init.body).provider, 'ollama');
        return { ok: false, status: 502, json: async () => ({ detail: 'Provider unavailable' }) };
    };
    const run = async () => { for await (const _ of streamJarlhallaAi({ prompt: 'fixture', provider: 'ollama' })) { /* consume */ } };
    await assert.rejects(run(), /Provider unavailable/);
    assert.equal(calls, 1);
});
