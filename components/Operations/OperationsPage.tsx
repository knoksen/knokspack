import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import Button from '../Button';
import OperationsInsights from './OperationsInsights';
import { apiFetch, wpData } from '../../services/wpApi';
import { parseOperationsSnapshot, serializeOperationsSnapshot, moduleState, jobState, type OperationsSnapshot } from '../../services/operations';

type LoadState = 'loading' | 'ready' | 'error' | 'offline';
type Filter = 'all' | 'attention' | 'excluded';
const surface = 'bg-white rounded-xl border border-gray-200 shadow-sm p-5 sm:p-6';
const label = 'text-sm font-medium text-knokspack-gray';
const linkClass = 'text-knokspack-primary font-semibold underline underline-offset-2 focus-visible:ring-2';

const names: Record<string, string> = {
    security: 'Security', ads: 'Ads files', performance: 'Performance', 'performance-ai': 'Performance AI',
    'database-inventory': 'Database inventory', backup: 'Backup', stats: 'Analytics', marketing: 'Marketing',
    search: 'Search', redirects: 'Redirects', blocks: 'Blocks', design: 'Design', 'admin/stats-admin': 'Stats admin',
    activity_log: 'Activity log', backups: 'Backup records', analytics: 'Analytics records',
    analytics_events: 'Analytics events', analytics_daily: 'Daily analytics',
    knokspack_security_scan: 'Security signature scan', knokspack_daily_cleanup: 'Analytics retention cleanup',
    knokspack_scheduled_backup: 'Scheduled backup',
};

const fmtDate = (value: string | null) => value ? new Date(value).toLocaleString() : '—';
const yesNo = (v: boolean) => v ? 'Yes' : 'No';

const Status: React.FC<{ value: string; tone: 'green' | 'amber' | 'neutral' }> = ({ value, tone }) => (
    <span className={`inline-flex rounded-md px-2.5 py-1 text-xs font-semibold ${tone === 'green' ? 'bg-green-100 text-green-900' : tone === 'amber' ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-800'}`}>
        {value}
    </span>
);

const Metric: React.FC<{ title: string; value: string; detail: string }> = ({ title, value, detail }) => (
    <div className={surface}>
        <h2 className={label}>{title}</h2>
        <p className="mt-3 text-3xl font-bold text-knokspack-dark tabular-nums">{value}</p>
        <p className="mt-2 text-sm text-knokspack-gray">{detail}</p>
    </div>
);

const OperationsPage: React.FC = () => {
    const [snapshot, setSnapshot] = useState<OperationsSnapshot | null>(null);
    const [state, setState] = useState<LoadState>(wpData() ? 'loading' : 'offline');
    const [refresh, setRefresh] = useState(0);
    const [filter, setFilter] = useState<Filter>('all');
    const [downloadError, setDownloadError] = useState('');
    const settingsUrl = wpData()?.settingsUrl;

    useEffect(() => {
        if (!wpData()) { setState('offline'); return; }
        let active = true;
        // Do not retain an old successful snapshot as current on refresh failure.
        setSnapshot(null);
        setState('loading');
        setDownloadError('');
        apiFetch<unknown>('operations')
            .then(parseOperationsSnapshot)
            .then(data => {
                if (active) { setSnapshot(data); setState('ready'); }
            })
            .catch(() => {
                if (active) { setSnapshot(null); setState('error'); }
            });
        return () => { active = false; };
    }, [refresh]);

    const download = () => {
        if (!snapshot || state !== 'ready') return;
        setDownloadError('');
        let url: string | undefined;
        try {
            const file = new Blob([serializeOperationsSnapshot(snapshot)], { type: 'application/json' });
            url = URL.createObjectURL(file);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `knokspack-operations-${snapshot.generatedAt.slice(0, 10)}.json`;
            document.body.appendChild(anchor);
            try { anchor.click(); } finally { anchor.remove(); }
        } catch {
            setDownloadError('Could not prepare the local snapshot download.');
        } finally {
            if (url) {
                const downloadUrl = url;
                window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
            }
        }
    };

    const visibleModules = snapshot?.modules.filter(module => {
        const status = moduleState(module);
        if (filter === 'excluded') return status === 'Excluded';
        if (filter === 'attention') return status !== 'Included' && status !== 'Excluded';
        return true;
    }) ?? [];
    const includedCount = snapshot?.modules.filter(module => module.included).length ?? 0;
    const tableCount = snapshot?.tables.filter(table => table.present === true).length ?? 0;
    const scheduledCount = snapshot?.jobs.filter(job => job.nextRunAt !== null).length ?? 0;

    return (
        <div className="bg-knokspack-light-gray min-h-screen py-8 md:py-12">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <NavLink to="/dashboard" className={linkClass}>← Dashboard</NavLink>
                        <h1 className="mt-3 text-3xl sm:text-4xl font-extrabold text-knokspack-dark">Operations Center</h1>
                        <p className="mt-2 text-knokspack-gray">Read-only WordPress diagnostics: module inclusion, database tables and scheduled hooks.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" disabled={!settingsUrl || state === 'loading'} onClick={() => setRefresh(value => value + 1)}>Refresh status</Button>
                        <Button disabled={!snapshot || state !== 'ready'} onClick={download}>Export JSON</Button>
                    </div>
                </div>
                {state === 'offline' && <p role="status" className={surface}>Open Knokspack from the WordPress admin to view live operations data.</p>}
                {state === 'loading' && <p role="status" className={surface}>Retrieving the current operations snapshot…</p>}
                {state === 'error' && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-900">Operations data could not be verified. Check the plugin version, your administrator session, or retry. No sample or stale data is shown.</p>}
                {downloadError && <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-900">{downloadError}</p>}
                {snapshot && state === 'ready' && (
                    <>
                        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-knokspack-gray" role="status">
                            <p>Snapshot: <strong>{fmtDate(snapshot.generatedAt)}</strong></p>
                            <p>Knokspack version: <strong>{snapshot.pluginVersion}</strong></p>
                            <p>Export downloads locally. It contains operational metadata; review it before sharing.</p>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            <Metric title="Built-in module files included" value={`${includedCount}/${snapshot.modules.length}`} detail="Included PHP files, not proof every feature works." />
                            <Metric title="Database tables found" value={`${tableCount}/${snapshot.tables.length}`} detail="Presence only; schema and integrity are not tested." />
                            <Metric title="Scheduled plugin hooks" value={`${scheduledCount}/${snapshot.jobs.length}`} detail="A scheduled timestamp does not prove execution." />
                        </div>
                    </>
                )}
                <OperationsInsights snapshot={state === 'ready' ? snapshot : null} />
                {snapshot && state === 'ready' && (
                    <>
                        <section className={surface} aria-labelledby="ops-modules">
                            <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
                                <div>
                                    <h2 id="ops-modules" className="text-xl font-bold text-knokspack-dark">Built-in modules</h2>
                                    <p className="text-sm text-knokspack-gray mt-1">Registry, file readability and inclusion are independent signals.</p>
                                </div>
                                <label className="flex items-center gap-2 text-sm font-medium">
                                    Filter
                                    <select value={filter} onChange={event => setFilter(event.target.value as Filter)} className="border border-gray-300 rounded-md px-3 py-2 bg-white">
                                        <option value="all">All modules</option>
                                        <option value="attention">Needs attention</option>
                                        <option value="excluded">Excluded</option>
                                    </select>
                                </label>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                    <thead className="border-b bg-gray-50 text-gray-700">
                                        <tr><th scope="col" className="p-3">Module</th><th scope="col" className="p-3">Registered</th><th scope="col" className="p-3">Readable file</th><th scope="col" className="p-3">Included</th><th scope="col" className="p-3">Status</th></tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                        {visibleModules.map(module => {
                                            const status = moduleState(module);
                                            return <tr key={module.id}><th scope="row" className="p-3 font-semibold whitespace-nowrap">{names[module.id]}</th><td className="p-3">{yesNo(module.registered)}</td><td className="p-3">{yesNo(module.readable)}</td><td className="p-3">{yesNo(module.included)}</td><td className="p-3"><Status value={status} tone={status === 'Included' ? 'green' : status === 'Excluded' ? 'neutral' : 'amber'} /></td></tr>;
                                        })}
                                        {visibleModules.length === 0 && <tr><td colSpan={5} className="p-4 text-knokspack-gray">No modules match this filter.</td></tr>}
                                    </tbody>
                                </table>
                            </div>
                        </section>
                        <div className="grid gap-6 lg:grid-cols-2">
                            <section className={surface} aria-labelledby="ops-cron">
                                <h2 id="ops-cron" className="text-xl font-bold text-knokspack-dark">Scheduled jobs</h2>
                                <p className="mt-2 text-sm text-knokspack-gray">{snapshot.cron.automaticSpawnDisabled ? 'Automatic WP-Cron spawning is disabled. An external scheduler may still run jobs; it is not checked here.' : 'Automatic WP-Cron spawning is not disabled by configuration. This is not an execution test.'}</p>
                                <ul className="mt-4 divide-y divide-gray-100">
                                    {snapshot.jobs.map(job => {
                                        const status = jobState(job, snapshot.generatedAt);
                                        return <li key={job.id} className="py-4 space-y-2">
                                            <div className="flex flex-wrap justify-between items-center gap-2"><h3 className="font-semibold">{names[job.id]}</h3><Status value={status} tone={status === 'Scheduled' ? 'green' : status === 'Not expected' ? 'neutral' : 'amber'} /></div>
                                            <p className="text-sm text-knokspack-gray">Expected: {yesNo(job.expected)} · Handler registered: {yesNo(job.handlerRegistered)}</p>
                                            <p className="text-sm">Next recorded run: {fmtDate(job.nextRunAt)}</p>
                                        </li>;
                                    })}
                                </ul>
                            </section>
                            <section className={surface} aria-labelledby="ops-tables">
                                <h2 id="ops-tables" className="text-xl font-bold text-knokspack-dark">Database tables</h2>
                                <p className="mt-2 text-sm text-knokspack-gray">Only five known Knokspack table names are checked. Raw table prefixes, rows and SQL errors are not included.</p>
                                <ul className="mt-4 divide-y divide-gray-100">
                                    {snapshot.tables.map(table => <li key={table.id} className="py-3 flex justify-between items-center gap-3"><span>{names[table.id]}</span><Status value={table.present === true ? 'Present' : table.present === false ? 'Missing' : 'Unknown'} tone={table.present === true ? 'green' : 'amber'} /></li>)}
                                </ul>
                            </section>
                        </div>
                        <section className={surface} aria-labelledby="ops-readiness">
                            <h2 id="ops-readiness" className="text-xl font-bold text-knokspack-dark">Subsystem readiness</h2>
                            <div className="mt-4 grid gap-4 sm:grid-cols-2">
                                <div className="border border-gray-200 rounded-lg p-4">
                                    <h3 className="font-bold">Security</h3>
                                    <p className="mt-2 text-sm">Instance initialized: {yesNo(snapshot.security.initialized)}</p>
                                    <NavLink to="/security" className={`${linkClass} inline-block mt-3`}>Security dashboard</NavLink>
                                </div>
                                <div className="border border-gray-200 rounded-lg p-4">
                                    <h3 className="font-bold">Backup</h3>
                                    <p className="mt-2 text-sm">Instance initialized: {yesNo(snapshot.backup.initialized)} · Schedule opted in: {yesNo(snapshot.backup.scheduleEnabled)}</p>
                                    <p className="mt-2 text-sm">{snapshot.backup.recordStatus === 'recorded' ? `Latest completed database record: ${snapshot.backup.latestCompletedDbTime} (database time)` : snapshot.backup.recordStatus === 'none' ? 'No completed backup record found.' : 'Backup records could not be verified.'}</p>
                                    <p className="mt-2 text-sm text-knokspack-gray">Archive integrity and restore readiness are not tested.</p>
                                </div>
                                <div className="border border-gray-200 rounded-lg p-4">
                                    <h3 className="font-bold">Analytics</h3>
                                    <p className="mt-2 text-sm">Tracking configured: {yesNo(snapshot.analytics.trackingConfigured)}</p>
                                    <p className="mt-2 text-sm text-knokspack-gray">This is configuration only, not a consent-compliance test.</p>
                                </div>
                                <div className="border border-gray-200 rounded-lg p-4">
                                    <h3 className="font-bold">AI provider</h3>
                                    <p className="mt-2 text-sm">{snapshot.ai.provider === 'jarlhalla' ? 'Jarlhalla Local AI' : snapshot.ai.provider === 'openai' ? 'OpenAI-compatible / local AI' : snapshot.ai.provider === 'gemini' ? 'Gemini' : 'Other'} · Configured: {yesNo(snapshot.ai.configured)}</p>
                                    <p className="mt-2 text-sm text-knokspack-gray">No requests were sent to the provider. Connectivity and generation remain untested.</p>
                                    {settingsUrl && <a href={settingsUrl} className={`${linkClass} inline-block mt-3`}>Open settings</a>}
                                </div>
                            </div>
                        </section>
                    </>
                )}
            </div>
        </div>
    );
};

export default OperationsPage;
