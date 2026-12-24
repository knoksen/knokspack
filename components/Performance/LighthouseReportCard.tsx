import React, { useEffect, useRef, useState } from 'react';
import Button from '../Button';
import { LAB_METRICS, LIGHTHOUSE_MAX_BYTES, parseLighthouseFile, type Device, type LabObservation } from '../../services/performance';

const LighthouseReportCard: React.FC<{ device: Device }> = ({ device }) => {
    const [observation, setObservation] = useState<LabObservation | null>(null);
    const [reading, setReading] = useState(false);
    const [error, setError] = useState('');
    const readId = useRef(0);
    useEffect(() => () => { readId.current++; }, []);
    const clear = () => {
        readId.current++;
        setObservation(null);
        setReading(false);
        setError('');
    };
    const read = async (file: File) => {
        const id = ++readId.current;
        setObservation(null);
        setError('');
        setReading(true);
        try {
            if (file.size > LIGHTHOUSE_MAX_BYTES) throw new Error('oversize');
            const parsed = parseLighthouseFile(await file.text(), device);
            if (id === readId.current) setObservation(parsed);
        } catch {
            if (id === readId.current) setError(file.size > LIGHTHOUSE_MAX_BYTES ? 'Report exceeds 10 MiB.' : 'Unsupported report. Select a successful Lighthouse JSON result for this device profile.');
        } finally {
            if (id === readId.current) setReading(false);
        }
    };
    const title = device === 'desktop' ? 'Desktop' : 'Mobile';

    return (
        <article className="rounded-xl border border-gray-200 p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-lg font-bold text-knokspack-dark">{title} lab report</h3>
                <p className="text-xs text-knokspack-gray">{observation ? 'Imported · unverified source' : 'No measurement'}</p>
            </div>
            <label className="mt-4 block text-sm font-medium">
                {title} Lighthouse JSON
                <input type="file" accept=".json,application/json" className="mt-2 block w-full rounded-md border border-gray-300 p-2 text-sm"
                    onChange={event => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = '';
                        if (file) void read(file);
                    }} />
            </label>
            {(observation || reading || error) && <Button variant="secondary" size="sm" className="mt-3" onClick={clear}>Clear {device} report</Button>}
            {reading && <p role="status" className="mt-3 text-sm">Reading report locally…</p>}
            {error && <p role="alert" className="mt-3 text-sm text-red-900">{error}</p>}
            {observation && (
                <div className="mt-4 space-y-3">
                    <div className="flex items-baseline gap-2">
                        <p className="text-4xl font-bold tabular-nums text-knokspack-dark">{Math.round(observation.score * 100)}<span className="text-lg text-knokspack-gray">/100</span></p>
                        <p className="text-sm text-knokspack-gray">Lighthouse performance score</p>
                    </div>
                    <p className="text-xs text-knokspack-gray">Reported {new Date(observation.fetchTime).toLocaleString()} · Lighthouse {observation.lighthouseVersion}</p>
                    <dl className="divide-y divide-gray-100">
                        {LAB_METRICS.map(metric => {
                            const value = observation.metrics[metric.key];
                            return <div key={metric.key} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                                <dt>{metric.name}</dt>
                                <dd className="font-semibold tabular-nums">{value === null ? 'Not measured' : metric.unit === 'millisecond' ? `${Math.round(value).toLocaleString()} ms` : value.toFixed(3)}</dd>
                            </div>;
                        })}
                    </dl>
                    <p className="text-xs text-knokspack-gray">One imported lab run, not real-user field data. Confirm the tested page and conditions independently. No comparison across device profiles is inferred.</p>
                </div>
            )}
        </article>
    );
};
export default LighthouseReportCard;
