import test from 'node:test';
import assert from 'node:assert/strict';
import { assessPerformance, parsePerformanceSnapshot, parseLighthouseFile, parseLighthouseReport, LAB_METRICS, LIGHTHOUSE_MAX_BYTES } from '../../services/performance.ts';

const fixture = () => ({
    schemaVersion: 1, generatedAt: '2026-12-24T09:00:00+00:00', pluginVersion: '3.0.0',
    settings: { enable_cache: true, enable_cdn: false, defer_js: false, enable_lazy_load: true },
    knokspack_page_cache: { files: 3, bytes: 4000, complete: true, directory_state: 'observed' },
    page_cache_dropin_present: false, external_object_cache_active: false, media_editor_supports_webp: true,
    performance_module_loaded: true, wp_cache_constant_enabled: false, cdn_url_configured: false, cache_expiry_seconds: 3600,
});
const lab = (device = 'desktop') => ({
    lighthouseVersion: '13.1.0', fetchTime: '2026-12-24T09:00:00.123Z',
    configSettings: { formFactor: device }, categories: { performance: { score: 0.81 } },
    audits: Object.fromEntries(LAB_METRICS.map((d, i) => [d.audit, {
        id: d.audit, numericUnit: d.unit, scoreDisplayMode: 'numeric', numericValue: d.key === 'cls' ? 0.05 : 500 + i * 100,
    }])),
});
test('parses real diagnostic contract, stripping unknown fields', () => {
    const data = fixture();
    data.cdn_url = 'fixture-private';
    data.settings.secret = 'fixture-secret';
    data.knokspack_page_cache.path = 'fixture-private';
    assert.deepEqual(parsePerformanceSnapshot(data), fixture());
});
test('unavailable cache never appears as successfully measured zero', () => {
    const data = fixture();
    data.knokspack_page_cache = { files: 0, bytes: 0, complete: false, directory_state: 'unavailable' };
    assert.deepEqual(parsePerformanceSnapshot(data).knokspack_page_cache, data.knokspack_page_cache);
    assert.equal(assessPerformance(data)[0].id, 'cache-directory');
    data.knokspack_page_cache.complete = true;
    assert.throws(() => parsePerformanceSnapshot(data), /Unsupported/);
});
test('partial known cache inventory remains a lower bound', () => {
    const data = fixture();
    data.knokspack_page_cache.complete = false;
    assert.equal(assessPerformance(data)[0].id, 'cache-partial');
});
test('rejects unsupported version, malformed flags, impossible dates, counts and state', () => {
    for (const data of [
        { ...fixture(), schemaVersion: 2 }, { ...fixture(), generatedAt: '2026-02-30T09:00:00Z' },
        { ...fixture(), pluginVersion: 'https://fixture.invalid' }, { ...fixture(), cache_expiry_seconds: -1 },
        { ...fixture(), settings: { ...fixture().settings, enable_cache: 'true' } },
        { ...fixture(), knokspack_page_cache: { ...fixture().knokspack_page_cache, files: 10001 } },
        { ...fixture(), knokspack_page_cache: { ...fixture().knokspack_page_cache, bytes: -1 } },
        { ...fixture(), knokspack_page_cache: { ...fixture().knokspack_page_cache, directory_state: 'unknown' } },
    ]) assert.throws(() => parsePerformanceSnapshot(data), /Unsupported/);
});
test('findings differentiate configuration conflicts, capabilities and uncertain observations', () => {
    const data = fixture();
    data.performance_module_loaded = false;
    data.page_cache_dropin_present = true;
    data.settings.enable_cdn = true;
    data.cache_expiry_seconds = 0;
    data.media_editor_supports_webp = false;
    assert.deepEqual(assessPerformance(data).map(x => x.id), ['module', 'cache-overlap', 'cache-expiry', 'cdn', 'webp']);
});
test('deliberate opt-out is not a failure; no findings is not a health claim', () => {
    const data = fixture();
    data.settings.enable_cache = false;
    data.knokspack_page_cache = { files: 0, bytes: 0, complete: false, directory_state: 'unavailable' };
    assert.deepEqual(assessPerformance(data), []);
});
test('Lighthouse score and numeric metrics retain measurement units and profile', () => {
    const parsed = parseLighthouseReport(lab('mobile'), 'mobile');
    assert.equal(parsed.score, 0.81);
    assert.equal(parsed.device, 'mobile');
    assert.equal(parsed.metrics.fcp, 500);
    assert.equal(parsed.metrics.cls, 0.05);
    assert.equal(parsed.source, 'unverified-local-lighthouse');
});
test('actual zero scores and zero metric values are retained', () => {
    const data = lab();
    data.categories.performance.score = 0;
    data.audits['total-blocking-time'].numericValue = 0;
    const parsed = parseLighthouseReport(data, 'desktop');
    assert.equal(parsed.score, 0);
    assert.equal(parsed.metrics.tbt, 0);
});
test('missing, invalid, wrong-unit or errored audits are unknown rather than zero', () => {
    const data = lab();
    delete data.audits['first-contentful-paint'];
    data.audits['largest-contentful-paint'].numericUnit = 'second';
    data.audits['total-blocking-time'].errorMessage = 'fixture-private';
    data.audits['cumulative-layout-shift'].numericValue = -1;
    data.audits['speed-index'].scoreDisplayMode = 'error';
    assert.deepEqual(Object.values(parseLighthouseReport(data, 'desktop').metrics), [null, null, null, null, null]);
});
test('mismatched profile, fatal audit, invalid score, malformed timestamp, missing categories fail closed', () => {
    for (const input of [
        lab('mobile'), { ...lab(), runtimeError: { message: 'fixture-private' } },
        { ...lab(), categories: { performance: { score: null } } },
        { ...lab(), categories: { performance: { score: 2 } } },
        { ...lab(), fetchTime: '2026-02-30T09:00:00.123Z' },
        { ...lab(), categories: {} },
    ]) assert.throws(() => parseLighthouseReport(input, 'desktop'), /Unsupported/);
});
test('local Lighthouse import omits URLs, screenshots, headers, warning text and details', () => {
    const data = lab();
    data.requestedUrl = 'https://fixture-private.invalid';
    data.configSettings.extraHeaders = { Authorization: 'fixture-secret' };
    data.audits['first-contentful-paint'].details = { screenshot: 'fixture-private' };
    data.runWarnings = ['fixture-secret'];
    assert.doesNotMatch(JSON.stringify(parseLighthouseFile(JSON.stringify(data), 'desktop')), /fixture-private|fixture-secret|requestedUrl|extraHeaders/);
});
test('local report limit counts UTF-8 bytes and rejects malformed JSON', () => {
    assert.throws(() => parseLighthouseFile('é'.repeat(LIGHTHOUSE_MAX_BYTES / 2 + 1), 'desktop'), /10 MiB/);
    assert.throws(() => parseLighthouseFile('{oops', 'desktop'), /Unsupported/);
});
