// Thin wrapper around the plugin's WordPress REST API.
// `window.knokspackData` is printed by PHP (includes/class-knokspack-admin.php).

// The global type lives in types/analytics.d.ts.
export type KnokspackData = Window['knokspackData'];

/** Runtime-only status; booleans are null when the backend cannot verify them. */
export type SecurityOverview = {
    active?: boolean;
    moduleListed?: boolean;
    fileReadable?: boolean;
    classLoaded?: boolean;
    firewallEnabled?: boolean | null;
    bruteForceEnabled?: boolean | null;
    activityLogEnabled?: boolean | null;
    blockedIps: number;
    lastScan: string | null;
    malware: number;
    changed: number;
};

export type Overview = {
    stats: { views30: number | null; visitors30: number | null; visitorDays30?: number | null; source?: string };
    security: SecurityOverview;
    backupHistoryAvailable?: boolean;
    backups: { type: string; size: number | string; status: string; created_at: string }[];
    activity: { action: string; details: Record<string, string> | null; created_at: string }[];
    ai: { configured: boolean; provider?: string };
};

export function scanStatus(security: SecurityOverview): string {
    if (security.active === false) return 'Module inactive';
    if (security.active !== true) return 'Status unknown';
    if (!security.lastScan) return 'Not scanned';
    if (security.malware > 0) return `${security.malware} signature hit(s)`;
    return 'No signature hits';
}

export function wpData(): KnokspackData | undefined {
    return typeof window !== 'undefined' ? window.knokspackData : undefined;
}

export async function apiFetch<T>(path: string, body?: unknown): Promise<T> {
    const data = wpData();
    if (!data) throw new Error('Knokspack must be opened from the WordPress admin.');
    const res = await fetch(data.restUrl + path, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': data.nonce },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: unknown = null;
    try { json = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok) {
        const message = (json as { message?: string } | null)?.message;
        throw new Error(message || `Request failed (${res.status})`);
    }
    return json as T;
}
