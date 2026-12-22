/** Versioned, explicitly allowlisted operations snapshot. Never export arbitrary REST fields. */
export const MODULE_IDS = [
    'security', 'ads', 'performance', 'performance-ai', 'database-inventory',
    'backup', 'stats', 'marketing', 'search', 'redirects', 'blocks', 'design', 'admin/stats-admin',
] as const;
export const TABLE_IDS = ['activity_log', 'backups', 'analytics', 'analytics_events', 'analytics_daily'] as const;
export const JOB_IDS = ['knokspack_security_scan', 'knokspack_daily_cleanup', 'knokspack_scheduled_backup'] as const;

export type ModuleStatus = {
    id: typeof MODULE_IDS[number];
    registered: boolean;
    readable: boolean;
    included: boolean;
};
export type TableStatus = { id: typeof TABLE_IDS[number]; present: boolean | null };
export type JobStatus = {
    id: typeof JOB_IDS[number];
    expected: boolean;
    handlerRegistered: boolean;
    nextRunAt: string | null;
};
export type OperationsSnapshot = {
    schemaVersion: 1;
    generatedAt: string;
    pluginVersion: string;
    modules: ModuleStatus[];
    tables: TableStatus[];
    jobs: JobStatus[];
    cron: { automaticSpawnDisabled: boolean };
    security: { initialized: boolean };
    backup: {
        initialized: boolean;
        scheduleEnabled: boolean;
        recordStatus: 'recorded' | 'none' | 'unknown';
        latestCompletedDbTime: string | null;
    };
    analytics: { trackingConfigured: boolean };
    ai: { provider: 'openai' | 'gemini' | 'other'; configured: boolean };
};

const invalid = (): never => { throw new Error('Unsupported or incomplete operations snapshot. Check the installed plugin version.'); };
const asRecord = (v: unknown): Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : invalid();
const asBoolean = (v: unknown): boolean => typeof v === 'boolean' ? v : invalid();
const asNullableBoolean = (v: unknown): boolean | null => v === null ? null : asBoolean(v);
const asEnum = <T extends string>(v: unknown, values: readonly T[]): T =>
    typeof v === 'string' && values.includes(v as T) ? v as T : invalid();
const asDate = (v: unknown): string => (
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|\+00:00)$/.test(v)
    && Number.isFinite(Date.parse(v)) ? v : invalid()
);
const asNullableDate = (v: unknown): string | null => v === null ? null : asDate(v);
const asVersion = (v: unknown): string =>
    typeof v === 'string' && /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})?$/.test(v) ? v : invalid();
const asDbTime = (v: unknown): string | null =>
    v === null ? null : typeof v === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? v : invalid();

function parseRows<Id extends string, Row extends { id: Id }>(
    value: unknown, ids: readonly Id[], parse: (row: Record<string, unknown>, id: Id) => Row
): Row[] {
    if (!Array.isArray(value) || value.length !== ids.length) return invalid();
    const rows = value.map(raw => {
        const row = asRecord(raw);
        return parse(row, asEnum(row.id, ids));
    });
    if (new Set(rows.map(row => row.id)).size !== ids.length) return invalid();
    return rows;
}

/** Reject missing, unexpected or malformed required fields. Drop unrecognized extra fields. */
export function parseOperationsSnapshot(input: unknown): OperationsSnapshot {
    const source = asRecord(input);
    if (source.schemaVersion !== 1) return invalid();
    const cron = asRecord(source.cron);
    const security = asRecord(source.security);
    const backup = asRecord(source.backup);
    const analytics = asRecord(source.analytics);
    const ai = asRecord(source.ai);
    const recordStatus = asEnum(backup.recordStatus, ['recorded', 'none', 'unknown'] as const);
    const latest = asDbTime(backup.latestCompletedDbTime);
    if ((recordStatus === 'recorded') !== (latest !== null)) return invalid();
    return {
        schemaVersion: 1,
        generatedAt: asDate(source.generatedAt),
        pluginVersion: asVersion(source.pluginVersion),
        modules: parseRows(source.modules, MODULE_IDS, (row, id) => ({
            id, registered: asBoolean(row.registered), readable: asBoolean(row.readable), included: asBoolean(row.included),
        })),
        tables: parseRows(source.tables, TABLE_IDS, (row, id) => ({ id, present: asNullableBoolean(row.present) })),
        jobs: parseRows(source.jobs, JOB_IDS, (row, id) => ({
            id, expected: asBoolean(row.expected), handlerRegistered: asBoolean(row.handlerRegistered), nextRunAt: asNullableDate(row.nextRunAt),
        })),
        cron: { automaticSpawnDisabled: asBoolean(cron.automaticSpawnDisabled) },
        security: { initialized: asBoolean(security.initialized) },
        backup: {
            initialized: asBoolean(backup.initialized),
            scheduleEnabled: asBoolean(backup.scheduleEnabled),
            recordStatus,
            latestCompletedDbTime: latest,
        },
        analytics: { trackingConfigured: asBoolean(analytics.trackingConfigured) },
        ai: { provider: asEnum(ai.provider, ['openai', 'gemini', 'other'] as const), configured: asBoolean(ai.configured) },
    };
}

export function moduleState(module: ModuleStatus): 'Included' | 'Excluded' | 'File unavailable' | 'Not included' | 'Unexpected inclusion' {
    if (!module.registered) return module.included ? 'Unexpected inclusion' : 'Excluded';
    if (!module.readable) return 'File unavailable';
    return module.included ? 'Included' : 'Not included';
}

export function jobState(job: JobStatus, observedAt: string): 'Scheduled' | 'Due / past due' | 'Not scheduled' | 'Not expected' | 'Handler missing' | 'Unexpected schedule' {
    if (job.expected && !job.handlerRegistered) return 'Handler missing';
    if (job.nextRunAt === null) return job.expected ? 'Not scheduled' : 'Not expected';
    if (!job.handlerRegistered) return 'Handler missing';
    if (!job.expected) return 'Unexpected schedule';
    return Date.parse(job.nextRunAt) <= Date.parse(observedAt) ? 'Due / past due' : 'Scheduled';
}

export function serializeOperationsSnapshot(input: unknown): string {
    return JSON.stringify(parseOperationsSnapshot(input), null, 2) + '\n';
}
