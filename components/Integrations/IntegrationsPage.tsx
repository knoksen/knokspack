import React, { useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import Button from '../Button';
import { apiFetch, wpData } from '../../services/wpApi';
import { parseOperationsSnapshot, type OperationsSnapshot } from '../../services/operations';
import {
    CONNECTOR_IDS, CONNECTOR_LABELS, JOB_LABELS, MAX_EVIDENCE_BYTES, createAutomationReview,
    observationAge, parseAutomationEvidenceFile, workflowInventory, type AutomationEvidence,
    type ConnectorObservation,
} from '../../services/automation';

const surface = 'bg-white rounded-xl border border-gray-200 p-5 sm:p-6 shadow-sm';
type LoadState = 'offline' | 'loading' | 'ready' | 'error';
const date = (value: string) => new Date(value).toLocaleString();
const Status: React.FC<{ children: React.ReactNode; attention?: boolean }> = ({ children, attention }) => (
    <span className={`inline-flex rounded-md px-2.5 py-1 text-xs font-semibold ${attention ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-800'}`}>{children}</span>
);

const ConnectorCard: React.FC<{ name: string; observation?: ConnectorObservation }> = ({ name, observation }) => {
    const age = observation ? observationAge(observation.checkedAt, Date.now()) : null;
    return (
        <article className="rounded-lg border border-gray-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-knokspack-dark">{name}</h3>
                <Status attention={!observation || observation.status !== 'http_response' || age !== 'recent'}>{observation ? 'Imported observation' : 'Not observed'}</Status>
            </div>
            {observation ? (
                <>
                    <p className="mt-3 font-semibold">{observation.status === 'http_response' ? `HTTP ${observation.httpStatus} observed`
                        : observation.status === 'timeout' ? 'Request timed out' : 'Connection error'}</p>
                    <p className="mt-1 text-sm text-knokspack-gray">Reported: {date(observation.checkedAt)} · {observation.elapsedMs} ms</p>
                    <p className="mt-2 text-sm text-knokspack-gray">{age === 'future' ? 'Check the source clock; timestamp is in the future.'
                        : age === 'older' ? 'Observation older than 15 minutes at display time.' : 'Recent at display time.'} Source identity is not authenticated; HTTP response alone is not service health.</p>
                </>
            ) : <p className="mt-3 text-sm text-knokspack-gray">Import a local collector report to inspect the endpoint response. No live connector is configured by this page.</p>}
        </article>
    );
};

const IntegrationsPage: React.FC = () => {
    const [snapshot, setSnapshot] = useState<OperationsSnapshot | null>(null);
    const [state, setState] = useState<LoadState>(wpData() ? 'loading' : 'offline');
    const [refresh, setRefresh] = useState(0);
    const [evidence, setEvidence] = useState<AutomationEvidence | null>(null);
    const [importError, setImportError] = useState('');
    const [downloadError, setDownloadError] = useState('');
    const [reading, setReading] = useState(false);
    const fileRead = useRef(0);

    useEffect(() => {
        let active = true;
        if (!wpData()) { setState('offline'); setSnapshot(null); return; }
        setSnapshot(null);
        setState('loading');
        apiFetch<unknown>('operations').then(parseOperationsSnapshot).then(result => {
            if (active) { setSnapshot(result); setState('ready'); }
        }).catch(() => {
            if (active) { setSnapshot(null); setState('error'); }
        });
        return () => { active = false; };
    }, [refresh]);
    useEffect(() => () => { fileRead.current++; }, []);

    const clear = () => {
        fileRead.current++;
        setEvidence(null);
        setImportError('');
        setReading(false);
    };
    const importFile = async (file: File) => {
        const current = ++fileRead.current;
        setEvidence(null);
        setImportError('');
        setReading(true);
        try {
            if (file.size > MAX_EVIDENCE_BYTES) throw new Error('too large');
            const data = parseAutomationEvidenceFile(await file.text());
            if (fileRead.current === current) setEvidence(data);
        } catch {
            if (fileRead.current === current) setImportError(file.size > MAX_EVIDENCE_BYTES ? 'Select a file of 64 KiB or less.' : 'Invalid or unsupported automation evidence file.');
        } finally {
            if (fileRead.current === current) setReading(false);
        }
    };
    const live = state === 'ready' ? snapshot : null;
    const jobs = live ? workflowInventory(live) : [];
    const exportReview = () => {
        if (!live && !evidence) return;
        setDownloadError('');
        let url: string | undefined;
        try {
            const blob = new Blob([JSON.stringify(createAutomationReview(live, evidence), null, 2) + '\n'], { type: 'application/json' });
            url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = 'knokspack-automation-review.json';
            document.body.appendChild(anchor);
            try { anchor.click(); } finally { anchor.remove(); }
        } catch { setDownloadError('Could not prepare the local review file.'); }
        finally { if (url) { const value = url; window.setTimeout(() => URL.revokeObjectURL(value), 1000); } }
    };

    return (
        <div className="bg-knokspack-light-gray min-h-screen py-8 md:py-12">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
                <header className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <NavLink to="/dashboard" className="text-sm font-semibold text-knokspack-primary underline underline-offset-2">← Dashboard</NavLink>
                        <h1 className="mt-3 text-3xl sm:text-4xl font-extrabold text-knokspack-dark">Automation Hub</h1>
                        <p className="mt-2 text-knokspack-gray">Review scheduled WordPress jobs and local integration observations without executing workflows.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" disabled={state === 'offline' || state === 'loading'} onClick={() => setRefresh(value => value + 1)}>Refresh WordPress</Button>
                        <Button disabled={(!live && !evidence) || reading || state === 'loading'} onClick={exportReview}>Export review JSON</Button>
                    </div>
                </header>
                {downloadError && <p role="alert" className="rounded-md bg-red-50 p-3 text-red-900">{downloadError}</p>}
                <section className={surface} aria-labelledby="automation-wordpress">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 id="automation-wordpress" className="text-xl font-bold text-knokspack-dark">WordPress scheduled workflows</h2>
                        <NavLink to="/operations" className="text-sm font-semibold text-knokspack-primary underline underline-offset-2">Operations Center</NavLink>
                    </div>
                    {state === 'offline' && <p role="status" className="mt-3 text-sm text-knokspack-gray">Open Knokspack from the WordPress admin to read its scheduled job inventory.</p>}
                    {state === 'loading' && <p role="status" className="mt-3 text-sm">Reading the Operations snapshot…</p>}
                    {state === 'error' && <p role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-900">WordPress data could not be verified. No sample or stale schedules are displayed.</p>}
                    {live && (
                        <>
                            <p className="mt-2 text-sm text-knokspack-gray">Snapshot: {date(live.generatedAt)} · Version {live.pluginVersion}</p>
                            <div className="mt-4 grid gap-3 sm:grid-cols-3">
                                {[
                                    ['Expected jobs', jobs.filter(job => job.expected).length],
                                    ['Scheduled records', jobs.filter(job => job.nextRunAt !== null).length],
                                    ['Needs review', jobs.filter(job => !['Scheduled', 'Not expected'].includes(job.state)).length],
                                ].map(([label, count]) => <div key={label} className="rounded-lg border border-gray-200 p-3"><p className="text-sm text-knokspack-gray">{label}</p><p className="mt-1 text-2xl font-bold tabular-nums">{count}</p></div>)}
                            </div>
                            <p className="mt-4 text-sm text-knokspack-gray">{live.cron.automaticSpawnDisabled ? 'Automatic WP-Cron spawning is disabled. External scheduler execution is not checked.' : 'Automatic WP-Cron spawning is not disabled by configuration. Execution is not checked.'}</p>
                            <div className="mt-4 overflow-x-auto">
                                <table className="w-full text-sm text-left" aria-label="WordPress scheduled workflows">
                                    <thead className="bg-gray-50 border-b"><tr><th scope="col" className="p-3">Workflow</th><th scope="col" className="p-3">Expected</th><th scope="col" className="p-3">Handler</th><th scope="col" className="p-3">Next recorded run</th><th scope="col" className="p-3">Observation</th></tr></thead>
                                    <tbody className="divide-y divide-gray-100">
                                        {jobs.map(job => <tr key={job.id}><th scope="row" className="p-3 font-semibold">{JOB_LABELS[job.id]}</th><td className="p-3">{job.expected ? 'Yes' : 'No'}</td><td className="p-3">{job.handlerRegistered ? 'Registered' : 'Missing'}</td><td className="p-3">{job.nextRunAt ? date(job.nextRunAt) : '—'}</td><td className="p-3"><Status attention={!['Scheduled', 'Not expected'].includes(job.state)}>{job.state}</Status></td></tr>)}
                                    </tbody>
                                </table>
                            </div>
                            <p className="mt-2 text-xs text-knokspack-gray">A scheduled record or registered hook does not show whether a job actually ran.</p>
                        </>
                    )}
                </section>
                <section className={surface} aria-labelledby="automation-external">
                    <h2 id="automation-external" className="text-xl font-bold text-knokspack-dark">External integration evidence</h2>
                    <p className="mt-2 text-sm text-knokspack-gray">Select a versioned JSON report from the local collector. It stays in this tab; nothing is uploaded or automatically scheduled.</p>
                    <div className="mt-4 flex flex-wrap items-end gap-3">
                        <label className="flex-1 min-w-0 text-sm font-medium">
                            Collector JSON file
                            <input type="file" accept=".json,application/json" className="mt-2 block w-full max-w-lg rounded-md border border-gray-300 p-2" onChange={event => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = '';
                                if (file) void importFile(file);
                            }} />
                        </label>
                        {(reading || evidence || importError) && <Button variant="secondary" onClick={clear}>Clear evidence</Button>}
                    </div>
                    {reading && <p role="status" className="mt-2 text-sm">Reading the report locally…</p>}
                    {importError && <p role="alert" className="mt-2 text-sm text-red-900">{importError}</p>}
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        {CONNECTOR_IDS.map(id => <ConnectorCard key={id} name={CONNECTOR_LABELS[id]} observation={evidence?.observations.find(row => row.connector === id)} />)}
                    </div>
                    <p className="mt-4 text-xs text-knokspack-gray">Imported evidence is unauthenticated. It cannot establish a connector identity, permissions, successful workflow execution or release approval.</p>
                </section>
                <section className={surface} aria-labelledby="automation-handoff">
                    <h2 id="automation-handoff" className="text-xl font-bold text-knokspack-dark">Command Center handoff</h2>
                    <p className="mt-2 text-sm text-knokspack-gray">Export the bounded review JSON above for manual inspection in Command Center or an authorized operations workflow. The review keeps WordPress and imported evidence separate, with no executable commands, credentials or site identity.</p>
                    <p className="mt-2 text-sm font-medium">Live machine-to-machine synchronization: not implemented.</p>
                    <p className="mt-1 text-xs text-knokspack-gray">Keep operational reports internal. Review source provenance, permissions and required approvals before using findings.</p>
                </section>
            </div>
        </div>
    );
};

export default IntegrationsPage;
