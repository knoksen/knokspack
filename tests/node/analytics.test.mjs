import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAnalytics, analyticsCsv } from '../../services/analytics.ts';

const fixture = () => ({
    schemaVersion: 1, source: 'knokspack_analytics', status: 'recorded', days: 7,
    generatedAt: '2027-01-02T10:00:00Z', periodStart: '2026-12-27',
    periodEnd: '2027-01-02 10:00:00', collectionConfigured: true,
    views: 12, visitorDays: 3, identifiedViews: 7,
    daily: [
        { date: '2026-12-27', views: 8, visitorDays: 3 },
        { date: '2027-01-02', views: 4, visitorDays: null },
    ],
    topPages: [{ label: 'Home', views: 8 }],
    topReferrers: [{ label: 'example.com', views: 5 }],
});
test('reads recorded counts and leaves unobserved dates absent', () => {
    const p = parseAnalytics(fixture(), 7);
    assert.equal(p.views, 12);
    assert.equal(p.visitorDays, 3);
    assert.equal(p.daily.length, 2);
    assert.equal(p.daily[1].visitorDays, null);
    assert.equal(analyticsCsv(p), 'date,recorded_page_views,visitor_days\n2026-12-27,8,3\n2027-01-02,4,\n');
});
test('zero captured records is distinct from unavailable visitor information', () => {
    const p = parseAnalytics({...fixture(), status: 'no_records', views: 0,
        visitorDays: null, identifiedViews: 0, daily: [], topPages: [], topReferrers: []}, 7);
    assert.equal(p.views, 0);
    assert.equal(p.visitorDays, null);
    assert.equal(analyticsCsv(p), 'date,recorded_page_views,visitor_days\n');
});
test('does not convert unknown traffic to zero or accept other sources', () => {
    for (const input of [null, {}, {...fixture(), views: null}, {...fixture(), source: 'demo'},
        {...fixture(), schemaVersion: 2}, {...fixture(), status: 'no_records'}]) {
        assert.throws(() => parseAnalytics(input, 7));
    }
});
test('rejects stale range, duplicate dates, invalid dates and inconsistent totals', () => {
    const f = fixture();
    assert.throws(() => parseAnalytics(f, 30));
    assert.throws(() => parseAnalytics({...f, periodStart: '2026-12-28'}, 7));
    assert.throws(() => parseAnalytics({...f, daily: [f.daily[0], f.daily[0]]}, 7));
    assert.throws(() => parseAnalytics({...f, daily: [{...f.daily[0], date: '2026-02-30'}, f.daily[1]]}, 7));
    assert.throws(() => parseAnalytics({...f, views: 11}, 7));
    assert.throws(() => parseAnalytics({...f, daily: [{...f.daily[0], views: -1}, f.daily[1]]}, 7));
});
test('rejects unsupported visitor counts and rankings', () => {
    const f = fixture();
    for (const input of [{...f, visitorDays: 13}, {...f, visitorDays: 0},
        {...f, identifiedViews: 0}, {...f, identifiedViews: 9},
        {...f, topPages: [{label: 'bad', views: 13}]},
        {...f, topReferrers: [{label: '', views: 1}]}]) {
        assert.throws(() => parseAnalytics(input, 7));
    }
});
test('allows historical views without any visitor identifiers', () => {
    const f = fixture();
    const p = parseAnalytics({...f, visitorDays: null, identifiedViews: 0,
        daily: f.daily.map(x => ({...x, visitorDays: null}))}, 7);
    assert.equal(p.visitorDays, null);
});
