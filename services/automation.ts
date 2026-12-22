import { JOB_IDS, jobState, parseOperationsSnapshot, type OperationsSnapshot } from './operations.ts';

export const CONNECTOR_IDS = ['n8n', 'gateway'] as const;
export type ConnectorId = typeof CONNECTOR_IDS[number];
export const CONNECTOR_LABELS: Record<ConnectorId, string> = { n8n: 'n8n', gateway: 'Jarlhalla Gateway' };
export const OBSERVATION_STATES = ['http_response', 'timeout', 'network_error'] as const;
export type ObservationState = typeof OBSERVATION_STATES[number];
export type ConnectorObservation = {
    connector: ConnectorId;
    scope: 'loopback-http';
    checkedAt: string;
    elapsedMs: number;
    status: ObservationState;
    httpStatus: number | null;
};
export type AutomationEvidence = {
    schemaVersion: 1;
    kind: 'knokspack-automation-evidence';
    advisoryOnly: true;
    observations: ConnectorObservation[];
};
export const MAX_EVIDENCE_BYTES = 64 * 1024;
export const RECENT_OBSERVATION_MS = 15 * 60 * 1000;
const invalid = (): never => { throw new Error('Unsupported automation evidence. Select the versioned local collector report.'); };
const record = (v: unknown): Record<string, unknown> =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : invalid();

function exactKeys(value: Record<string, unknown>, fields: string[]) {
    if (Object.keys(value).length !== fields.length || fields.some(field => !Object.hasOwn(value, field))) invalid();
}
function timestamp(v: unknown): string {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)
        || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().replace('.000Z', 'Z') !== v) return invalid();
    return v;
}

export function parseAutomationEvidence(input: unknown): AutomationEvidence {
    const source = record(input);
    exactKeys(source, ['schemaVersion', 'kind', 'advisoryOnly', 'observations']);
    if (source.schemaVersion !== 1 || source.kind !== 'knokspack-automation-evidence' || source.advisoryOnly !== true
        || !Array.isArray(source.observations) || source.observations.length < 1
        || source.observations.length > CONNECTOR_IDS.length) return invalid();
    const rows: ConnectorObservation[] = [];
    const seen = new Set<ConnectorId>();
    for (const raw of source.observations) {
        const row = record(raw);
        exactKeys(row, ['connector', 'scope', 'checkedAt', 'elapsedMs', 'status', 'httpStatus']);
        const connector = row.connector as ConnectorId;
        const status = row.status as ObservationState;
        const elapsedMs = row.elapsedMs;
        const httpStatus = row.httpStatus;
        if (!CONNECTOR_IDS.includes(connector) || seen.has(connector) || row.scope !== 'loopback-http'
            || !OBSERVATION_STATES.includes(status) || typeof elapsedMs !== 'number' || !Number.isSafeInteger(elapsedMs) || elapsedMs < 0
            || (status === 'http_response'
                ? typeof httpStatus !== 'number' || !Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599
                : httpStatus !== null)) return invalid();
        seen.add(connector);
        rows.push({ connector, scope: 'loopback-http', checkedAt: timestamp(row.checkedAt), elapsedMs, status, httpStatus: httpStatus as number | null });
    }
    return { schemaVersion: 1, kind: 'knokspack-automation-evidence', advisoryOnly: true, observations: rows };
}

export function parseAutomationEvidenceFile(text: string): AutomationEvidence {
    if (new TextEncoder().encode(text).length > MAX_EVIDENCE_BYTES) throw new Error('Automation evidence exceeds 64 KiB.');
    let value: unknown;
    try { value = JSON.parse(text); } catch { return invalid(); }
    return parseAutomationEvidence(value);
}

/** Display-age guidance, not an SLA or an authenticated clock. */
export function observationAge(checkedAt: string, now: number): 'recent' | 'older' | 'future' {
    const age = now - Date.parse(timestamp(checkedAt));
    if (!Number.isFinite(age) || age < -60_000) return 'future';
    return age > RECENT_OBSERVATION_MS ? 'older' : 'recent';
}

export const JOB_LABELS: Record<typeof JOB_IDS[number], string> = {
    knokspack_security_scan: 'Security signature scan',
    knokspack_daily_cleanup: 'Analytics retention cleanup',
    knokspack_scheduled_backup: 'Scheduled backup',
};

export function workflowInventory(input: unknown) {
    const snapshot = parseOperationsSnapshot(input);
    return JOB_IDS.map(id => {
        const job = snapshot.jobs.find(row => row.id === id)!;
        return { ...job, state: jobState(job, snapshot.generatedAt) };
    });
}

/** Advisory review packet for manual handoff, never a job request or an approval. */
export function createAutomationReview(snapshotInput: OperationsSnapshot | null, evidenceInput: AutomationEvidence | null) {
    const snapshot = snapshotInput === null ? null : parseOperationsSnapshot(snapshotInput);
    const evidence = evidenceInput === null ? null : parseAutomationEvidence(evidenceInput);
    if (!snapshot && !evidence) throw new Error('No observations to export.');
    return {
        schemaVersion: 1 as const,
        kind: 'knokspack-automation-review' as const,
        advisoryOnly: true as const,
        wordpress: snapshot ? {
            source: 'operations-snapshot' as const,
            observedAt: snapshot.generatedAt,
            pluginVersion: snapshot.pluginVersion,
            automaticSpawnDisabled: snapshot.cron.automaticSpawnDisabled,
            jobs: workflowInventory(snapshot),
        } : null,
        external: evidence ? { source: 'unverified-local-file' as const, observations: evidence.observations } : null,
    };
}
