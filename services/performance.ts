/** Read-only performance diagnostics and minimized local Lighthouse reports. */
const invalid = (): never => { throw new Error('Unsupported or incomplete performance data.'); };
const obj = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
const bool = (value: unknown): boolean => typeof value === 'boolean' ? value : invalid();
const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
const timestamp = (value: unknown): string => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|\+00:00)$/.test(value)
        || !Number.isFinite(Date.parse(value))) return invalid();
    const utc = value.replace('+00:00', 'Z');
    const expected = value.includes('.') ? utc : utc.replace(/Z$/, '.000Z');
    if (new Date(value).toISOString() !== expected) return invalid();
    return value;
};
const version = (value: unknown): string => typeof value === 'string' && value.length <= 64
    && /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})?$/.test(value) ? value : invalid();

export type PerformanceSnapshot = {
    schemaVersion: 1;
    generatedAt: string;
    pluginVersion: string;
    settings: { enable_cache: boolean; enable_cdn: boolean; defer_js: boolean; enable_lazy_load: boolean };
    knokspack_page_cache: { files: number; bytes: number; complete: boolean; directory_state: 'observed' | 'unavailable' };
    page_cache_dropin_present: boolean;
    external_object_cache_active: boolean;
    media_editor_supports_webp: boolean;
    performance_module_loaded: boolean;
    wp_cache_constant_enabled: boolean;
    cdn_url_configured: boolean;
    cache_expiry_seconds: number | null;
};

export function parsePerformanceSnapshot(input: unknown): PerformanceSnapshot {
    const value = obj(input);
    if (value.schemaVersion !== 1) return invalid();
    const settings = obj(value.settings);
    const cache = obj(value.knokspack_page_cache);
    const directoryState = cache.directory_state;
    const files = count(cache.files);
    const bytes = count(cache.bytes);
    const complete = bool(cache.complete);
    if (files > 10000 || (files === 0 && bytes !== 0) || (directoryState !== 'observed' && directoryState !== 'unavailable')
        || (directoryState === 'unavailable' && (files !== 0 || bytes !== 0 || complete))) return invalid();
    return {
        schemaVersion: 1,
        generatedAt: timestamp(value.generatedAt),
        pluginVersion: version(value.pluginVersion),
        settings: { enable_cache: bool(settings.enable_cache), enable_cdn: bool(settings.enable_cdn),
            defer_js: bool(settings.defer_js), enable_lazy_load: bool(settings.enable_lazy_load) },
        knokspack_page_cache: { files, bytes, complete, directory_state: directoryState },
        page_cache_dropin_present: bool(value.page_cache_dropin_present),
        external_object_cache_active: bool(value.external_object_cache_active),
        media_editor_supports_webp: bool(value.media_editor_supports_webp),
        performance_module_loaded: bool(value.performance_module_loaded),
        wp_cache_constant_enabled: bool(value.wp_cache_constant_enabled),
        cdn_url_configured: bool(value.cdn_url_configured),
        cache_expiry_seconds: value.cache_expiry_seconds === null ? null : count(value.cache_expiry_seconds),
    };
}

export type PerformanceFinding = { id: string; title: string; observation: string; nextStep: string };
export function assessPerformance(input: unknown): PerformanceFinding[] {
    const s = parsePerformanceSnapshot(input);
    const findings: PerformanceFinding[] = [];
    const add = (id: string, title: string, observation: string, nextStep: string) => findings.push({ id, title, observation, nextStep });
    if (!s.performance_module_loaded) add('module', 'Module loading', 'Performance class was not loaded in this request.', 'Review module registry and installed release; do not assume its settings are applied.');
    if (s.settings.enable_cache && s.page_cache_dropin_present) add('cache-overlap', 'Cache coordination', 'Knokspack page cache is configured on and an advanced-cache.php drop-in is present.', 'Identify the active cache owners and test on staging before changing cache settings. File presence does not prove activation.');
    if (s.settings.enable_cache && s.knokspack_page_cache.directory_state === 'unavailable') add('cache-directory', 'Cache inventory', 'The cache directory could not be observed.', 'Verify the intended directory, permissions, and cache population; do not infer an empty cache.');
    else if (s.knokspack_page_cache.directory_state === 'observed' && !s.knokspack_page_cache.complete) add('cache-partial', 'Partial cache inventory', 'The recorded files and bytes are lower bounds.', 'Review cache inventory with an authorized maintenance tool before estimating storage or changing retention.');
    if (s.settings.enable_cache && (s.cache_expiry_seconds === null || s.cache_expiry_seconds < 60)) add('cache-expiry', 'Cache lifetime', 'The configured cache lifetime is unavailable or below the settings minimum.', 'Review the cache lifetime in Settings and test the desired behavior.');
    if (s.settings.enable_cdn && !s.cdn_url_configured) add('cdn', 'CDN configuration', 'CDN is enabled but no base URL is configured.', 'Review the intended media endpoint in Settings; do not send content or change DNS automatically.');
    if (s.wp_cache_constant_enabled && !s.page_cache_dropin_present) add('dropin', 'Cache drop-in', 'WP_CACHE is enabled but an advanced-cache.php file was not observed.', 'Review the intended caching architecture; this is not proof of a fault.');
    if (!s.media_editor_supports_webp) add('webp', 'Image capability', 'WordPress did not report WebP support for its image editor.', 'Check image editor support and media requirements before selecting an optimization strategy.');
    return findings;
}

export const LIGHTHOUSE_MAX_BYTES = 10 * 1024 * 1024;
export type Device = 'desktop' | 'mobile';
export const LAB_METRICS = [
    { key: 'fcp', audit: 'first-contentful-paint', name: 'First Contentful Paint', unit: 'millisecond' },
    { key: 'lcp', audit: 'largest-contentful-paint', name: 'Largest Contentful Paint', unit: 'millisecond' },
    { key: 'tbt', audit: 'total-blocking-time', name: 'Total Blocking Time', unit: 'millisecond' },
    { key: 'cls', audit: 'cumulative-layout-shift', name: 'Cumulative Layout Shift', unit: 'unitless' },
    { key: 'speedIndex', audit: 'speed-index', name: 'Speed Index', unit: 'millisecond' },
] as const;
type MetricKey = typeof LAB_METRICS[number]['key'];
export type LabObservation = {
    source: 'unverified-local-lighthouse';
    device: Device;
    fetchTime: string;
    lighthouseVersion: string;
    score: number;
    metrics: Record<MetricKey, number | null>;
};

/** Only selected numeric fields; URLs, screenshots, requests, headers and audit details are discarded. */
export function parseLighthouseReport(input: unknown, expected: Device): LabObservation {
    const value = obj(input);
    if (value.runtimeError != null || !['desktop', 'mobile'].includes(expected)) return invalid();
    if (obj(value.configSettings).formFactor !== expected) return invalid();
    const score = obj(obj(value.categories).performance).score;
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) return invalid();
    const audits = obj(value.audits);
    const metrics = {} as LabObservation['metrics'];
    for (const def of LAB_METRICS) {
        const raw = audits[def.audit];
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { metrics[def.key] = null; continue; }
        const data = obj(raw);
        const n = data.numericValue;
        metrics[def.key] = data.id === def.audit && data.numericUnit === def.unit && data.scoreDisplayMode === 'numeric'
            && typeof n === 'number' && Number.isFinite(n) && n >= 0 && !data.errorMessage ? n : null;
    }
    return { source: 'unverified-local-lighthouse', device: expected, fetchTime: timestamp(value.fetchTime),
        lighthouseVersion: version(value.lighthouseVersion), score, metrics };
}

export function parseLighthouseFile(text: string, expected: Device): LabObservation {
    if (new TextEncoder().encode(text).length > LIGHTHOUSE_MAX_BYTES) throw new Error('Report exceeds 10 MiB.');
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return invalid(); }
    return parseLighthouseReport(raw, expected);
}
