import React, { useEffect, useState } from 'react';
import { apiFetch, wpData, type Overview } from '../../services/wpApi';

type Row = Overview['backups'][number];

function validRecord(row: Row): boolean {
    return !!row && typeof row.type === 'string' && typeof row.status === 'string'
        && typeof row.created_at === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.created_at)
        && (typeof row.size === 'string' || typeof row.size === 'number') && /^\d+$/.test(String(row.size));
}

export default function BackupDashboardPage() {
    const [rows, setRows] = useState<Row[] | null>(null);
    const [revision, setRevision] = useState(0);
    const [pending, setPending] = useState(true);
    useEffect(() => {
        let active = true;
        async function load() {
            try {
                if (!wpData()) return;
                const data = await apiFetch<Overview>('overview');
                if (active && data?.backupHistoryAvailable === true && Array.isArray(data.backups)
                    && data.backups.length <= 5 && data.backups.every(validRecord)) {
                    setRows(data.backups);
                }
            } catch {
                // Do not display response bodies or previously loaded records after a failure.
            } finally {
                if (active) setPending(false);
            }
        }
        void load();
        return () => { active = false; };
    }, [revision]);

    return (
        <section className="bg-white p-6 rounded-lg shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <h1 className="text-2xl font-bold">Backup history</h1>
                <button type="button" className="border rounded px-4 py-2" disabled={pending || !wpData()}
                    onClick={() => { setRows(null); setPending(true); setRevision(value => value + 1); }}>Refresh</button>
            </div>
            <p>Up to five recent KnoksPack records. A completed record does not confirm that an archive exists or can be restored.</p>
            {pending ? <p role="status">Loading backup history…</p>
                : !rows ? <p role="alert">Backup history unavailable. Check WordPress administrator access and the backup table.</p>
                : !rows.length ? <p role="status">No backup records found.</p>
                : <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead><tr>{['Created (database time)', 'Type', 'Status', 'Bytes'].map(label =>
                            <th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
                        <tbody>{rows.map((row, index) => (
                            <tr key={index} className="border-t">
                                {[row.created_at, row.type, row.status, String(row.size)].map((value, col) =>
                                    <td key={col} className="p-3">{value}</td>)}
                            </tr>
                        ))}</tbody>
                    </table>
                </div>}
        </section>
    );
}
