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
    ai: { provider: 'openai' | 'gemini' | 'jarlhalla' | 'other'; configured: boolean };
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
    && Number.isFinite(Date.parse(v))
    && new Date(v).toISOString().replace('.000Z', 'Z') === v.replace('+00:00', 'Z') ? v : invalid()
);
const asNullableDate = (v: unknown): string | null => v === null ? null : asDate(v);
const asVersion = (v: unknown): string =>
    typeof v === 'string' && v.length <= 64 && /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,40})?$/.test(v) ? v : invalid();
const asDbTime = (v: unknown): string | null => {
    if (v === null) return null;
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)) return invalid();
    // Calendar validation only. The database timestamp itself has no asserted timezone.
    asDate(v.replace(' ', 'T') + 'Z');
    return v;
};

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
        ai: { provider: asEnum(ai.provider, ['openai', 'gemini', 'jarlhalla', 'other'] as const), configured: asBoolean(ai.configured) },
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

/** Local file exchange: never upload or persist imported snapshots. */
export const MAX_OPERATIONS_FILE_BYTES = 64 * 1024;

export function parseOperationsFile(text: string): OperationsSnapshot {
    if (new TextEncoder().encode(text).length > MAX_OPERATIONS_FILE_BYTES) {
        throw new Error('Operations file exceeds the 64 KiB limit.');
    }
    let input: unknown;
    try {
        input = JSON.parse(text);
    } catch {
        throw new Error('Operations file is not valid JSON.');
    }
    return parseOperationsSnapshot(input);
}

export type FindingSeverity = 'attention' | 'unknown' | 'review';
export type OperationsFinding = {
    id: string;
    severity: FindingSeverity;
    subject: string;
    observation: string;
    recommendation: string;
};

export type OperationsAssessment = {
    schemaVersion: 1;
    generatedAt: string;
    pluginVersion: string;
    findings: OperationsFinding[];
};

/**
 * Deterministic, advisory triage of a single observation. No AI invocation,
 * automatic fixes, release approval, invented SLA or inferred connectivity.
 */
export function assessOperations(input: unknown): OperationsAssessment {
    const snapshot = parseOperationsSnapshot(input);
    const findings: OperationsFinding[] = [];
    const add = (id: string, severity: FindingSeverity, subject: string, observation: string, recommendation: string) => {
        findings.push({ id, severity, subject, observation, recommendation });
    };
    for (const mod of snapshot.modules) {
        const status = moduleState(mod);
        if (status !== 'Included' && status !== 'Excluded') {
            add('module:' + mod.id, 'attention', mod.id, status,
                'Review the module registry and installed release in a test environment before changing files.');
        }
    }
    for (const table of snapshot.tables) {
        if (table.present === null) {
            add('table:' + table.id, 'unknown', table.id, 'Table lookup could not be verified.',
                'Check database access and health through an approved read-only diagnostic.');
        } else if (table.present === false) {
            add('table:' + table.id, 'review', table.id, 'Expected inventory table was not found.',
                'Confirm whether the module uses this table; review schema setup before any migration.');
        }
    }
    for (const job of snapshot.jobs) {
        const status = jobState(job, snapshot.generatedAt);
        if (status === 'Handler missing' || status === 'Not scheduled' || status === 'Unexpected schedule') {
            add('job:' + job.id, 'attention', job.id, status,
                'Review the module and scheduling configuration; do not execute or recreate the hook automatically.');
        } else if (status === 'Due / past due') {
            add('job:' + job.id, 'review', job.id, 'Recorded run is due or past due at snapshot time.',
                'Check scheduler execution evidence. A due timestamp alone does not establish a failure.');
        }
    }
    if (snapshot.cron.automaticSpawnDisabled) {
        add('cron:spawn', 'review', 'WP-Cron', 'Automatic spawning is disabled.',
            'Verify whether an external scheduler is configured and running.');
    }
    const registered = (id: string) => snapshot.modules.some(module => module.id === id && module.registered);
    if (registered('security') && !snapshot.security.initialized) {
        add('security:instance', 'attention', 'Security', 'Registered security module instance was not initialized.',
            'Inspect module loading and runtime errors in a test environment.');
    }
    if (registered('backup') && !snapshot.backup.initialized) {
        add('backup:instance', 'attention', 'Backup', 'Registered backup module instance was not initialized.',
            'Inspect module loading before relying on backup scheduling.');
    }
    if (snapshot.backup.scheduleEnabled && !registered('backup')) {
        add('backup:schedule', 'attention', 'Backup', 'Scheduling is enabled but the backup module is excluded.',
            'Review the intended backup configuration before making changes.');
    }
    if (snapshot.backup.recordStatus === 'unknown') {
        add('backup:record', 'unknown', 'Backup', 'Completed backup records could not be verified.',
            'Verify backup records and restore evidence separately.');
    } else if (snapshot.backup.recordStatus === 'none' && (registered('backup') || snapshot.backup.scheduleEnabled)) {
        add('backup:record', 'review', 'Backup', 'No completed backup record was found.',
            'Confirm a suitable backup exists and a restore has been tested. Other backup systems are not checked.');
    }
    if (!snapshot.ai.configured) {
        add('ai:configuration', 'review', 'AI provider', 'Provider configuration is incomplete.',
            'If AI is intended, review server-side settings. Do not export credentials or infer provider connectivity.');
    }
    const order: Record<FindingSeverity, number> = { attention: 0, unknown: 1, review: 2 };
    findings.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id, 'en'));
    return { schemaVersion: 1, generatedAt: snapshot.generatedAt, pluginVersion: snapshot.pluginVersion, findings };
}

export type OperationsChange = {
    id: string;
    before: string;
    after: string;
};
export type OperationsComparison = {
    schemaVersion: 1;
    baselineAt: string;
    observedAt: string;
    changes: OperationsChange[];
};

/**
 * Compare condition/configuration changes, not routine next-run timestamp changes.
 * Snapshot files contain no site identity; caller must confirm matching source.
 */
export function compareOperations(baselineInput: unknown, currentInput: unknown): OperationsComparison {
    const baseline = parseOperationsSnapshot(baselineInput);
    const current = parseOperationsSnapshot(currentInput);
    if (Date.parse(baseline.generatedAt) >= Date.parse(current.generatedAt)) {
        throw new Error('The baseline must be older than the current snapshot.');
    }
    const changes: OperationsChange[] = [];
    const change = (id: string, before: string, after: string) => {
        if (before !== after) changes.push({ id, before, after });
    };
    const yesNo = (value: boolean) => value ? 'Yes' : 'No';
    const moduleSummary = (mod: ModuleStatus) =>
        `${moduleState(mod)} · registered: ${yesNo(mod.registered)}, readable: ${yesNo(mod.readable)}, included: ${yesNo(mod.included)}`;
    const tableSummary = (table: TableStatus) => table.present === null ? 'Unknown' : table.present ? 'Present' : 'Missing';
    const jobSummary = (job: JobStatus, at: string) =>
        `${jobState(job, at)} · expected: ${yesNo(job.expected)}, handler: ${yesNo(job.handlerRegistered)}`;
    change('plugin:version', baseline.pluginVersion, current.pluginVersion);
    for (const id of MODULE_IDS) {
        change('module:' + id, moduleSummary(baseline.modules.find(row => row.id === id)!), moduleSummary(current.modules.find(row => row.id === id)!));
    }
    for (const id of TABLE_IDS) {
        change('table:' + id, tableSummary(baseline.tables.find(row => row.id === id)!), tableSummary(current.tables.find(row => row.id === id)!));
    }
    for (const id of JOB_IDS) {
        change('job:' + id, jobSummary(baseline.jobs.find(row => row.id === id)!, baseline.generatedAt), jobSummary(current.jobs.find(row => row.id === id)!, current.generatedAt));
    }
    change('cron:automatic-spawn-disabled', yesNo(baseline.cron.automaticSpawnDisabled), yesNo(current.cron.automaticSpawnDisabled));
    change('security:initialized', yesNo(baseline.security.initialized), yesNo(current.security.initialized));
    change('backup:initialized', yesNo(baseline.backup.initialized), yesNo(current.backup.initialized));
    change('backup:schedule-enabled', yesNo(baseline.backup.scheduleEnabled), yesNo(current.backup.scheduleEnabled));
    const backupSummary = (backup: OperationsSnapshot['backup']) =>
        backup.recordStatus === 'recorded' ? `Recorded · ${backup.latestCompletedDbTime} (database time)` : backup.recordStatus === 'none' ? 'No completed record found' : 'Unknown';
    change('backup:record', backupSummary(baseline.backup), backupSummary(current.backup));
    change('analytics:tracking-configured', yesNo(baseline.analytics.trackingConfigured), yesNo(current.analytics.trackingConfigured));
    change('ai:provider', baseline.ai.provider, current.ai.provider);
    change('ai:configured', yesNo(baseline.ai.configured), yesNo(current.ai.configured));
    return { schemaVersion: 1, baselineAt: baseline.generatedAt, observedAt: current.generatedAt, changes };
}
