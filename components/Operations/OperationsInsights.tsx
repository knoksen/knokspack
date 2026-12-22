import React, { useEffect, useRef, useState } from 'react';
import {
    assessOperations, compareOperations, MAX_OPERATIONS_FILE_BYTES, parseOperationsFile,
    type FindingSeverity, type OperationsComparison, type OperationsSnapshot,
} from '../../services/operations';
import Button from '../Button';

const surface = 'bg-white rounded-xl border border-gray-200 shadow-sm p-5 sm:p-6';
const severityLabels: Record<FindingSeverity, string> = {
    attention: 'Needs attention',
    unknown: 'Unknown',
    review: 'Review',
};
const severityClasses: Record<FindingSeverity, string> = {
    attention: 'bg-red-100 text-red-900',
    unknown: 'bg-gray-100 text-gray-800',
    review: 'bg-amber-100 text-amber-900',
};
const formatDate = (value: string) => new Date(value).toLocaleString();
type Filter = 'all' | FindingSeverity;

const OperationsInsights: React.FC<{ snapshot: OperationsSnapshot | null }> = ({ snapshot }) => {
    const [filter, setFilter] = useState<Filter>('all');
    const [baseline, setBaseline] = useState<OperationsSnapshot | null>(null);
    const [sameSource, setSameSource] = useState(false);
    const [importError, setImportError] = useState('');
    const [reading, setReading] = useState(false);
    const request = useRef(0);

    useEffect(() => () => { request.current++; }, []);

    const clear = () => {
        request.current++;
        setBaseline(null);
        setSameSource(false);
        setImportError('');
        setReading(false);
    };
    const importFile = async (file: File) => {
        const id = ++request.current;
        setBaseline(null);
        setSameSource(false);
        setImportError('');
        setReading(true);
        try {
            if (file.size > MAX_OPERATIONS_FILE_BYTES) throw new Error('too-large');
            const data = parseOperationsFile(await file.text());
            if (request.current === id) setBaseline(data);
        } catch {
            if (request.current === id) {
                setImportError(file.size > MAX_OPERATIONS_FILE_BYTES
                    ? 'Select a JSON snapshot of 64 KiB or less.'
                    : 'This file is not a supported Knokspack operations snapshot.');
            }
        } finally {
            if (request.current === id) setReading(false);
        }
    };

    // Never display findings or comparison against a failed or stale live read.
    if (!snapshot) return null;
    const { findings } = assessOperations(snapshot);
    const visible = findings.filter(finding => filter === 'all' || finding.severity === filter);

    let comparison: OperationsComparison | null = null;
    let comparisonError = '';
    if (baseline && sameSource) {
        try {
            comparison = compareOperations(baseline, snapshot);
        } catch {
            comparisonError = 'The baseline must be older than the current snapshot. Select a prior export.';
        }
    }

    return (
        <div className="space-y-6">
            <section className={surface} aria-labelledby="ops-triage">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <h2 id="ops-triage" className="text-xl font-bold text-knokspack-dark">Action center</h2>
                        <p className="mt-1 text-sm text-knokspack-gray">Prioritized recommendations from the current snapshot. Nothing is repaired or executed automatically.</p>
                    </div>
                    <label className="flex items-center gap-2 text-sm font-medium">
                        Finding filter
                        <select value={filter} onChange={event => setFilter(event.target.value as Filter)} className="border border-gray-300 rounded-md px-3 py-2 bg-white">
                            <option value="all">All findings</option>
                            <option value="attention">Needs attention</option>
                            <option value="unknown">Unknown</option>
                            <option value="review">Review</option>
                        </select>
                    </label>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-3" role="status">
                    {(Object.keys(severityLabels) as FindingSeverity[]).map(severity => (
                        <div key={severity} className="rounded-lg border border-gray-200 p-3">
                            <p className="text-sm text-knokspack-gray">{severityLabels[severity]}</p>
                            <p className="mt-1 text-2xl font-bold tabular-nums text-knokspack-dark">{findings.filter(f => f.severity === severity).length}</p>
                        </div>
                    ))}
                </div>
                <ul className="mt-4 divide-y divide-gray-100">
                    {visible.map(f => (
                        <li key={f.id} className="py-4">
                            <div className="flex flex-wrap gap-2 items-center">
                                <span className={`rounded-md px-2 py-1 text-xs font-semibold ${severityClasses[f.severity]}`}>{severityLabels[f.severity]}</span>
                                <h3 className="font-semibold">{f.subject}</h3>
                            </div>
                            <p className="mt-2 text-sm">{f.observation}</p>
                            <p className="mt-1 text-sm text-knokspack-gray">Next step: {f.recommendation}</p>
                        </li>
                    ))}
                </ul>
                {visible.length === 0 && (
                    <p className="mt-4 text-sm text-knokspack-gray">{findings.length === 0 ? 'No findings from these checks. This does not prove service health, backup integrity or release readiness.' : 'No findings match this filter.'}</p>
                )}
            </section>
            <section className={surface} aria-labelledby="ops-comparison">
                <h2 id="ops-comparison" className="text-xl font-bold text-knokspack-dark">Before / after comparison</h2>
                <p className="mt-1 text-sm text-knokspack-gray">Import an earlier Operations JSON export to review condition and configuration changes. The selected file stays in this tab and is never uploaded or saved by Knokspack.</p>
                <div className="mt-4 flex flex-wrap items-end gap-3">
                    <label className="block flex-1 min-w-0 text-sm font-medium">
                        Baseline JSON file
                        <input type="file" accept=".json,application/json" className="mt-2 block w-full max-w-lg text-sm border border-gray-300 rounded-md p-2 bg-white"
                            onChange={event => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = '';
                                if (file) void importFile(file);
                            }} />
                    </label>
                    {(baseline || reading || importError) && <Button variant="secondary" onClick={clear}>Clear baseline</Button>}
                </div>
                {reading && <p role="status" className="mt-3 text-sm">Reading snapshot locally…</p>}
                {importError && <p role="alert" className="mt-3 text-sm text-red-900">{importError}</p>}
                {baseline && (
                    <div className="mt-4 space-y-3">
                        <p className="text-sm">Baseline: <strong>{formatDate(baseline.generatedAt)}</strong> · Version {baseline.pluginVersion}</p>
                        <p className="text-sm">Current snapshot: <strong>{formatDate(snapshot.generatedAt)}</strong> · Version {snapshot.pluginVersion}</p>
                        <label className="flex items-start gap-2 text-sm font-medium">
                            <input type="checkbox" checked={sameSource} onChange={event => setSameSource(event.target.checked)} className="mt-1" />
                            I confirm both snapshots are from the same WordPress installation.
                        </label>
                        <p className="text-xs text-knokspack-gray">Imported files are not authenticated. The export omits site identity; source identity and accuracy cannot be verified here.</p>
                    </div>
                )}
                {comparisonError && <p role="alert" className="mt-3 text-sm text-red-900">{comparisonError}</p>}
                {comparison && (
                    <div className="mt-4">
                        <p role="status" className="font-semibold">{comparison.changes.length} observed condition/configuration {comparison.changes.length === 1 ? 'change' : 'changes'}</p>
                        <p className="mt-1 text-xs text-knokspack-gray">Routine rescheduling timestamps are ignored. A change is not proof of repair or successful execution.</p>
                        {comparison.changes.length > 0 && (
                            <div className="mt-3 overflow-x-auto">
                                <table className="w-full text-left text-sm" aria-label="Snapshot differences">
                                    <thead className="border-b bg-gray-50"><tr><th scope="col" className="p-3">Signal</th><th scope="col" className="p-3">Before</th><th scope="col" className="p-3">After</th></tr></thead>
                                    <tbody className="divide-y divide-gray-100">
                                        {comparison.changes.map(change => (
                                            <tr key={change.id}><th scope="row" className="p-3 font-semibold break-words">{change.id}</th><td className="p-3">{change.before}</td><td className="p-3">{change.after}</td></tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}
            </section>
        </div>
    );
};

export default OperationsInsights;
