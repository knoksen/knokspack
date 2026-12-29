import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import Button from '../Button';
import LighthouseReportCard from './LighthouseReportCard';
import { apiFetch, wpData } from '../../services/wpApi';
import { assessPerformance, parsePerformanceSnapshot, type PerformanceSnapshot } from '../../services/performance';

type LoadState = 'offline' | 'loading' | 'ready' | 'error';
const surface = 'bg-white rounded-xl border border-gray-200 p-5 sm:p-6 shadow-sm';
const linkClass = 'text-sm font-semibold text-knokspack-primary underline underline-offset-2';
const yesNo = (v: boolean) => v ? 'Yes' : 'No';
const settingLabels: Record<keyof PerformanceSnapshot['settings'], string> = {
    enable_cache: 'Page cache', enable_cdn: 'CDN media rewrite', defer_js: 'Script deferral', enable_lazy_load: 'Lazy-load images',
};
const formatBytes = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;

const PerformanceDashboardPage: React.FC = () => {
    const [snapshot, setSnapshot] = useState<PerformanceSnapshot | null>(null);
    const [state, setState] = useState<LoadState>(wpData() ? 'loading' : 'offline');
    const [refresh, setRefresh] = useState(0);
    const [downloadError, setDownloadError] = useState('');
    const settingsUrl = wpData()?.settingsUrl;

    useEffect(() => {
        let active = true;
        if (!wpData()) { setSnapshot(null); setState('offline'); return; }
        setSnapshot(null);
        setDownloadError('');
        setState('loading');
        apiFetch<unknown>('performance').then(parsePerformanceSnapshot).then(result => {
            if (active) { setSnapshot(result); setState('ready'); }
        }).catch(() => {
            if (active) { setSnapshot(null); setState('error'); }
        });
        return () => { active = false; };
    }, [refresh]);

    const live = state === 'ready' ? snapshot : null;
    const findings = live ? assessPerformance(live) : [];
    const cache = live?.knokspack_page_cache;
    const cacheObserved = cache?.directory_state === 'observed';
    const cachePrefix = cache?.complete ? '' : '≥ ';
    const download = () => {
        if (!live) return;
        setDownloadError('');
        let url: string | undefined;
        try {
            url = URL.createObjectURL(new Blob([JSON.stringify(parsePerformanceSnapshot(live), null, 2) + '\n'], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'knokspack-performance-snapshot.json';
            document.body.appendChild(a);
            try { a.click(); } finally { a.remove(); }
        } catch { setDownloadError('Could not prepare the local diagnostic export.'); }
        finally { if (url) { const value = url; window.setTimeout(() => URL.revokeObjectURL(value), 1000); } }
    };

    return (
        <div className="bg-knokspack-light-gray min-h-screen py-8 md:py-12">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
                <header className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <NavLink to="/dashboard" className={linkClass}>← Dashboard</NavLink>
                        <h1 className="mt-3 text-3xl sm:text-4xl font-extrabold text-knokspack-dark">Performance Intelligence</h1>
                        <p className="mt-2 text-knokspack-gray">Inspect configuration and cache evidence; import measured lab results without changing site settings.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" disabled={state === 'loading' || state === 'offline'} onClick={() => setRefresh(value => value + 1)}>Refresh diagnostics</Button>
                        <Button disabled={!live} onClick={download}>Export diagnostic JSON</Button>
                    </div>
                </header>
                {downloadError && <p role="alert" className="rounded-md bg-red-50 p-3 text-red-900">{downloadError}</p>}
                <section className={surface} aria-labelledby="perf-config">
                    <div className="flex flex-wrap justify-between gap-3">
                        <h2 id="perf-config" className="text-xl font-bold text-knokspack-dark">WordPress configuration and cache</h2>
                        {settingsUrl && <a href={settingsUrl} className={linkClass}>Open Settings</a>}
                    </div>
                    {state === 'offline' && <p role="status" className="mt-3 text-sm text-knokspack-gray">Open Knokspack from WordPress admin to retrieve site diagnostics.</p>}
                    {state === 'loading' && <p role="status" className="mt-3 text-sm">Reading performance diagnostics…</p>}
                    {state === 'error' && <p role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-red-900">Performance data could not be verified. No sample or stale values are shown.</p>}
                    {live && cache && (
                        <>
                            <p className="mt-2 text-sm text-knokspack-gray">Snapshot: {new Date(live.generatedAt).toLocaleString()} · Version {live.pluginVersion}</p>
                            <div className="mt-4 grid gap-3 sm:grid-cols-3">
                                {[
                                    ['Knokspack HTML cache files', cacheObserved ? cachePrefix + cache.files.toLocaleString() : 'Unknown'],
                                    ['Observed cache size', cacheObserved ? cachePrefix + formatBytes(cache.bytes) : 'Unknown'],
                                    ['Configured cache lifetime', live.cache_expiry_seconds === null ? 'Unknown' : `${live.cache_expiry_seconds.toLocaleString()} s`],
                                ].map(([label, value]) => <div key={label} className="rounded-lg border border-gray-200 p-4"><p className="text-sm text-knokspack-gray">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums">{value}</p></div>)}
                            </div>
                            <p className="mt-3 text-sm text-knokspack-gray">{!cacheObserved ? 'Cache directory not observed; absence or access problems are possible.' : cache.complete ? 'Non-recursive HTML cache inventory completed.' : 'Partial inventory; displayed values are lower bounds.'} Cache files do not prove visitor cache hits or page speed.</p>
                            <div className="mt-5 grid gap-4 lg:grid-cols-2">
                                <div className="rounded-lg border border-gray-200 p-4">
                                    <h3 className="font-bold">Configured options</h3>
                                    <dl className="mt-2 divide-y divide-gray-100">
                                        {Object.entries(settingLabels).map(([key, label]) => <div key={key} className="flex justify-between gap-2 py-3 text-sm"><dt>{label}</dt><dd className="font-semibold">{live.settings[key as keyof PerformanceSnapshot['settings']] ? 'Enabled in settings' : 'Disabled in settings'}</dd></div>)}
                                        <div className="flex justify-between gap-2 py-3 text-sm"><dt>CDN URL configured</dt><dd className="font-semibold">{yesNo(live.cdn_url_configured)}</dd></div>
                                    </dl>
                                </div>
                                <div className="rounded-lg border border-gray-200 p-4">
                                    <h3 className="font-bold">Runtime signals</h3>
                                    <dl className="mt-2 divide-y divide-gray-100">
                                        {[
                                            ['Performance class loaded', live.performance_module_loaded],
                                            ['WP_CACHE enabled', live.wp_cache_constant_enabled],
                                            ['Page-cache drop-in file present', live.page_cache_dropin_present],
                                            ['External object cache reported active', live.external_object_cache_active],
                                            ['Media editor reports WebP support', live.media_editor_supports_webp],
                                        ].map(([label, value]) => <div key={String(label)} className="flex justify-between gap-2 py-3 text-sm"><dt>{label}</dt><dd className="font-semibold">{yesNo(Boolean(value))}</dd></div>)}
                                    </dl>
                                </div>
                            </div>
                        </>
                    )}
                </section>
                {live && <section className={surface} aria-labelledby="perf-review">
                    <h2 id="perf-review" className="text-xl font-bold text-knokspack-dark">Optimization review</h2>
                    <p className="mt-2 text-sm text-knokspack-gray">Deterministic checks of the current snapshot. No settings are changed and no AI request is sent.</p>
                    {findings.length === 0 ? <p className="mt-4 text-sm">No findings from these configuration checks; this is not proof of speed or correct cache behavior.</p> :
                        <ul className="mt-3 divide-y divide-gray-100">{findings.map(f => <li key={f.id} className="py-4">
                            <h3 className="font-semibold">{f.title}</h3><p className="mt-1 text-sm">{f.observation}</p><p className="mt-1 text-sm text-knokspack-gray">Next step: {f.nextStep}</p>
                        </li>)}</ul>}
                </section>}
                <section className={surface} aria-labelledby="perf-lab">
                    <h2 id="perf-lab" className="text-xl font-bold text-knokspack-dark">Lighthouse lab measurements</h2>
                    <p className="mt-2 text-sm text-knokspack-gray">Run Lighthouse outside Knokspack and export its JSON report for each profile. Files are processed only in this tab; only the selected metrics are retained in memory. This is not an automatic audit or an authenticated report.</p>
                    <div className="mt-4 grid gap-4 lg:grid-cols-2">
                        <LighthouseReportCard device="desktop" />
                        <LighthouseReportCard device="mobile" />
                    </div>
                </section>
            </div>
        </div>
    );
};

export default PerformanceDashboardPage;
