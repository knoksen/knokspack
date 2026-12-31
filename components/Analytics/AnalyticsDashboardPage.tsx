import React, { useEffect, useState } from 'react';
import Button from '../Button';
import { EyeIcon, UsersIcon, ClockIcon, ChartBarIcon } from '../../constants';
import { apiFetch, wpData } from '../../services/wpApi';
import { analyticsCsv, parseAnalytics, type AnalyticsDays, type AnalyticsRanking, type AnalyticsSnapshot } from '../../services/analytics';

const fmt = (n: number | null) => n === null ? 'Unavailable' : n.toLocaleString();
const StatCard: React.FC<{title: string; value: string; icon: React.ReactNode}> = ({ title, value, icon }) => (
    <div className="stats-card flex items-center gap-4">
        <div className="text-knokspack-primary bg-knokspack-primary-light p-3 rounded-full">{icon}</div>
        <div><h3>{title}</h3><div className="stats-value">{value}</div></div>
    </div>
);
const Ranking: React.FC<{title: string; rows: AnalyticsRanking[]}> = ({title, rows}) => (
    <div className="top-pages">
        <h2>{title}</h2>
        {!rows.length ? <p>No recorded data.</p> : <table className="w-full">
            <thead><tr><th className="text-left">Source</th><th className="text-right">Recorded views</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>
                <td className="py-2 break-words">{r.label}</td>
                <td className="text-right py-2 font-semibold">{fmt(r.views)}</td>
            </tr>)}</tbody>
        </table>}
    </div>
);

const AnalyticsDashboardPage: React.FC = () => {
    const [days, setDays] = useState<AnalyticsDays>(30);
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState<{days: AnalyticsDays; revision: number; data: AnalyticsSnapshot | null; error: string} | null>(null);
    useEffect(() => {
        let cancelled = false;
        apiFetch<unknown>('analytics?days=' + days)
            .then(raw => parseAnalytics(raw, days))
            .then(data => { if (!cancelled) setResult({days, revision, data, error: ''}); })
            .catch(() => { if (!cancelled) setResult({days, revision, data: null, error: 'Recorded analytics could not be loaded or verified. Check the plugin version and tracking configuration.'}); });
        return () => { cancelled = true; };
    }, [days, revision]);
    const current = result?.days === days && result.revision === revision ? result : null;
    const data = current?.data ?? null;
    const maxViews = Math.max(1, ...(data?.daily.map(p => p.views) ?? []));
    const exportCsv = () => {
        if (!data || data.status !== 'recorded') return;
        const url = URL.createObjectURL(new Blob([analyticsCsv(data)], {type: 'text/csv;charset=utf-8'}));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'knokspack-recorded-analytics-' + data.periodStart + '.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    return (
        <div className="py-20 md:py-24 bg-knokspack-light-gray">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
                    <div>
                        <h1 className="text-4xl md:text-5xl font-extrabold text-knokspack-dark">Analytics</h1>
                        <p className="mt-2 text-lg text-knokspack-gray">Recorded WordPress traffic, not estimated total traffic.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <label htmlFor="analytics-period" className="sr-only">Period</label>
                        <select id="analytics-period" className="rounded border border-gray-300 bg-white p-2"
                            value={days} onChange={e => setDays(Number(e.target.value) as AnalyticsDays)}>
                            <option value="7">Last 7 calendar days</option>
                            <option value="30">Last 30 calendar days</option>
                            <option value="90">Last 90 calendar days</option>
                        </select>
                        <Button variant="outline" onClick={() => setRevision(r => r + 1)}>Refresh</Button>
                        <Button variant="primary" onClick={exportCsv} disabled={data?.status !== 'recorded'}>Export CSV</Button>
                    </div>
                </div>
                {!current && <p role="status" className="rounded-lg bg-white p-4 mb-6">Loading recorded analytics…</p>}
                {current?.error && <p role="alert" className="rounded-lg bg-red-50 text-red-800 p-4 mb-6">{current.error}</p>}
                {data && <>
                    <div className="rounded-lg bg-white p-4 mb-6 text-sm text-knokspack-gray">
                        <p><strong>Source:</strong> KnoksPack's consent-based WordPress analytics table.</p>
                        <p><strong>Window:</strong> {data.periodStart} – {data.periodEnd} (database time; today may be partial).</p>
                        <p><strong>Fetched:</strong> {new Date(data.generatedAt).toLocaleString()}. Observed record dates: {data.daily.length} of {days}.</p>
                        <p><strong>Collection:</strong> {data.collectionConfigured ? 'Configured for page-view tracking with consent; coverage is not guaranteed.' : 'Not configured for page-view tracking.'} {wpData() && <a href={wpData()!.settingsUrl} className="underline">Settings</a>}</p>
                        <p>Cached requests, excluded traffic and visitors without consent may be absent. Missing dates are not proven zero-traffic days. Visitor-days are summed daily identifier counts, not unique people over the period.</p>
                    </div>
                    {data.status === 'no_records' && <p role="status" className="rounded-lg bg-amber-50 text-amber-900 p-4 mb-6">No recorded page views in this window. This does not establish that the site had no visitors.</p>}
                    <div className="stats-overview">
                        <StatCard title="Recorded page views" value={fmt(data.views)} icon={<EyeIcon />} />
                        <StatCard title="Visitor-days" value={fmt(data.visitorDays)} icon={<UsersIcon />} />
                        <StatCard title="Bounce rate" value="Not measured" icon={<ChartBarIcon />} />
                        <StatCard title="Average session" value="Not measured" icon={<ClockIcon />} />
                    </div>
                    {data.identifiedViews < data.views && <p className="text-sm text-knokspack-gray mb-6">Visitor identifiers are available for {fmt(data.identifiedViews)} of {fmt(data.views)} recorded views.</p>}
                    <div className="bg-white rounded-lg shadow-md p-6 my-8">
                        <h2 className="text-2xl font-bold text-knokspack-dark mb-4">Daily recorded traffic</h2>
                        {data.daily.length === 0 ? <p>No recorded dates.</p> :
                            <div className="overflow-x-auto"><table className="w-full text-sm">
                                <thead><tr><th className="text-left">Date</th><th className="text-left">Recorded views</th><th className="text-right">Visitor-days</th></tr></thead>
                                <tbody>{data.daily.map(p => <tr key={p.date} className="border-t border-gray-100">
                                    <td className="py-2 pr-3 whitespace-nowrap">{p.date}</td>
                                    <td className="py-2 pr-3">
                                        <div className="flex items-center gap-2"><div className="bg-knokspack-primary h-3 rounded" aria-hidden="true" style={{width: (p.views / maxViews * 75) + '%'}}/><span>{fmt(p.views)}</span></div>
                                    </td>
                                    <td className="text-right py-2">{fmt(p.visitorDays)}</td>
                                </tr>)}</tbody>
                            </table></div>}
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
                        <Ranking title="Top recorded content" rows={data.topPages}/>
                        <Ranking title="Top referring hosts" rows={data.topReferrers}/>
                    </div>
                </>}
            </div>
        </div>
    );
};
export default AnalyticsDashboardPage;
