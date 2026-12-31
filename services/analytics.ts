/** Strict contract for recorded analytics; never substitute sample values. */
export type AnalyticsDays = 7 | 30 | 90;
export type AnalyticsPoint = { date: string; views: number; visitorDays: number | null };
export type AnalyticsRanking = { label: string; views: number };
export type AnalyticsSnapshot = {
    schemaVersion: 1;
    source: 'knokspack_analytics';
    status: 'recorded' | 'no_records';
    generatedAt: string;
    days: AnalyticsDays;
    periodStart: string;
    periodEnd: string;
    collectionConfigured: boolean;
    views: number;
    visitorDays: number | null;
    identifiedViews: number;
    daily: AnalyticsPoint[];
    topPages: AnalyticsRanking[];
    topReferrers: AnalyticsRanking[];
};

const record = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const date = (value: unknown): value is string => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
function reject(): never { throw new Error('Recorded analytics could not be verified.'); }

export function parseAnalytics(raw: unknown, days: AnalyticsDays): AnalyticsSnapshot {
    if (!record(raw) || raw.schemaVersion !== 1 || raw.source !== 'knokspack_analytics'
        || raw.days !== days || typeof raw.collectionConfigured !== 'boolean'
        || typeof raw.generatedAt !== 'string' || !Number.isFinite(Date.parse(raw.generatedAt))
        || !date(raw.periodStart) || typeof raw.periodEnd !== 'string'
        || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw.periodEnd)
        || !date(raw.periodEnd.slice(0, 10))
        || !count(raw.views) || !count(raw.identifiedViews) || raw.identifiedViews > raw.views
        || (raw.visitorDays !== null && (!count(raw.visitorDays) || raw.visitorDays > raw.identifiedViews))
        || (raw.identifiedViews === 0 ? raw.visitorDays !== null : raw.visitorDays === null || raw.visitorDays === 0)
        || raw.status !== (raw.views > 0 ? 'recorded' : 'no_records')
        || !Array.isArray(raw.daily) || raw.daily.length > days) reject();
    const periodStart = raw.periodStart;
    const totalViews = raw.views;
    const endDate = raw.periodEnd.slice(0, 10);
    const expectedDays = (Date.parse(endDate) - Date.parse(raw.periodStart)) / 86400000 + 1;
    if (expectedDays !== days) reject();

    let previous = '';
    let views = 0;
    let visitorDays = 0;
    let identifiedCapacity = 0;
    const daily = raw.daily.map((p): AnalyticsPoint => {
        if (!record(p) || !date(p.date) || p.date <= previous
            || p.date < periodStart || p.date > endDate
            || !count(p.views) || p.views === 0
            || (p.visitorDays !== null && (!count(p.visitorDays) || p.visitorDays === 0 || p.visitorDays > p.views))) reject();
        previous = p.date;
        views += p.views;
        visitorDays += p.visitorDays ?? 0;
        if (p.visitorDays !== null) identifiedCapacity += p.views;
        return { date: p.date, views: p.views, visitorDays: p.visitorDays };
    });
    if (views !== raw.views || visitorDays !== (raw.visitorDays ?? 0) || raw.identifiedViews > identifiedCapacity) reject();

    const rankings = (rows: unknown): AnalyticsRanking[] => {
        if (!Array.isArray(rows) || rows.length > 10) reject();
        let sum = 0;
        const result = rows.map((p): AnalyticsRanking => {
            if (!record(p) || typeof p.label !== 'string' || p.label.trim() === ''
                || !count(p.views) || p.views === 0) reject();
            sum += p.views;
            return { label: p.label, views: p.views };
        });
        if (sum > totalViews) reject();
        return result;
    };
    return {
        schemaVersion: 1, source: 'knokspack_analytics', status: raw.status,
        generatedAt: raw.generatedAt, days, periodStart: raw.periodStart, periodEnd: raw.periodEnd,
        collectionConfigured: raw.collectionConfigured, views: raw.views,
        visitorDays: raw.visitorDays, identifiedViews: raw.identifiedViews, daily,
        topPages: rankings(raw.topPages), topReferrers: rankings(raw.topReferrers),
    } as AnalyticsSnapshot;
}

/** Only actual observed dates are exported; absence of a measurement is blank. */
export function analyticsCsv(snapshot: AnalyticsSnapshot): string {
    return ['date,recorded_page_views,visitor_days', ...snapshot.daily.map(p =>
        [p.date, p.views, p.visitorDays ?? ''].join(',')
    )].join('\n') + '\n';
}
