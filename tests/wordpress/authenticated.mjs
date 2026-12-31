import assert from 'node:assert/strict';

const origin = 'https://127.0.0.1:8092';
assert.equal(process.env.KNOKSPACK_INTEGRATION_TEST, '1', 'CI fixture must be explicitly enabled');
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Only disposable CI is supported');

// Every transport target is literal; neither path arguments nor redirects can select another host.
const transports = new Map([
    ['/wp-login.php', (options) => fetch('https://127.0.0.1:8092/wp-login.php', options)],
    ['/wp-admin/admin-ajax.php', (options) => fetch('https://127.0.0.1:8092/wp-admin/admin-ajax.php', options)],
    ['/wp-admin/admin.php?page=knokspack', (options) => fetch('https://127.0.0.1:8092/wp-admin/admin.php?page=knokspack', options)],
    ['/wp-admin/tools.php?page=knokspack-database-inventory', (options) => fetch('https://127.0.0.1:8092/wp-admin/tools.php?page=knokspack-database-inventory', options)],
    ['/index.php?rest_route=/knokspack/v1/performance', (options) => fetch('https://127.0.0.1:8092/index.php?rest_route=/knokspack/v1/performance', options)],
    ['/index.php?rest_route=/knokspack/v1/operations', (options) => fetch('https://127.0.0.1:8092/index.php?rest_route=/knokspack/v1/operations', options)],
    ['/index.php?rest_route=/knokspack/v1/analytics&days=7', (options) => fetch('https://127.0.0.1:8092/index.php?rest_route=/knokspack/v1/analytics&days=7', options)],
    ['/index.php?rest_route=/knokspack/v1/analytics&days=8', (options) => fetch('https://127.0.0.1:8092/index.php?rest_route=/knokspack/v1/analytics&days=8', options)],
    ['/index.php?rest_route=/knokspack/v1/overview', (options) => fetch('https://127.0.0.1:8092/index.php?rest_route=/knokspack/v1/overview', options)],
    ['/index.php?rest_route=/knokspack/v1/ai/status', (options) => fetch('https://127.0.0.1:8092/index.php?rest_route=/knokspack/v1/ai/status', options)],
]);

class Session {
    cookies = new Map();
    cookieAttributes = new Map();

    async request(path, { form, nonce } = {}) {
        const send = transports.get(path);
        assert.ok(send, 'Only explicitly allowed loopback fixture routes may be requested');
        const headers = { Cookie: [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ') };
        if (nonce !== undefined) headers['X-WP-Nonce'] = nonce;
        if (form !== undefined) headers.Origin = origin;
        const response = await send({
            method: form === undefined ? 'GET' : 'POST',
            body: form === undefined ? undefined : new URLSearchParams(form),
            headers,
            redirect: 'manual',
        });
        for (const cookie of response.headers.getSetCookie()) {
            const pair = cookie.split(';', 1)[0];
            const split = pair.indexOf('=');
            const name = pair.slice(0, split);
            this.cookies.set(name, pair.slice(split + 1));
            this.cookieAttributes.set(name, new Set(cookie.split(';').slice(1).map((part) => part.trim().toLowerCase())));
        }
        return response;
    }

    async ajax(action, data = {}) {
        return this.request('/wp-admin/admin-ajax.php', { form: { action, ...data } });
    }

    async login(user, password) {
        assert.equal(typeof password, 'string', 'Fixture password is required');
        await this.request('/wp-login.php');
        const response = await this.request('/wp-login.php', {
            form: { log: user, pwd: password, testcookie: '1', redirect_to: origin + '/wp-admin/' },
        });
        assert.equal(response.status, 302, 'WordPress login must redirect after setting cookies');
        const loginCookie = [...this.cookies.keys()].find((name) => name.startsWith('wordpress_logged_in_'));
        assert.ok(loginCookie, 'WordPress must issue a logged-in cookie');
        assert.ok(this.cookieAttributes.get(loginCookie).has('secure'), 'HTTPS login cookie must be Secure');
        assert.ok(this.cookieAttributes.get(loginCookie).has('httponly'), 'Login cookie must be HttpOnly');
        return this.identity();
    }

    async identity() {
        const response = await this.ajax('knokspack_integration_session');
        const result = await response.json();
        assert.equal(result.success, true, 'Fixture must recognize a real authenticated session');
        assert.ok(result.data.user_id > 0, 'WordPress user must be authenticated');
        return result.data;
    }

    async operations(nonce) {
        return this.request('/index.php?rest_route=/knokspack/v1/operations', { nonce });
    }

    async performance(nonce) {
        return this.request('/index.php?rest_route=/knokspack/v1/performance', { nonce });
    }

    async overview(nonce) {
        return this.request('/index.php?rest_route=/knokspack/v1/overview', { nonce });
    }
}

function inputValue(html, name) {
    const match = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*value="([^"]*)"`, 'i'));
    assert.ok(match, `Admin form must contain ${name}`);
    return match[1];
}

const guest = new Session();
await assert.rejects(() => guest.request('https://example.invalid/'), /Only explicitly allowed/);
await assert.rejects(() => guest.request('//example.invalid/'), /Only explicitly allowed/);
assert.equal((await guest.ajax('knokspack_integration_session')).status, 400, 'Guest cannot obtain authenticated fixture nonces');
assert.equal((await guest.operations()).status, 401, 'Guest cannot read operations data');
assert.equal((await guest.performance()).status, 401, 'Guest cannot read performance diagnostics');
const analyticsRoute = '/index.php?rest_route=/knokspack/v1/analytics&days=7';
assert.equal((await guest.request(analyticsRoute)).status, 401, 'Guest cannot read recorded analytics');

const admin = new Session();
const administrator = await admin.login('integration_admin', process.env.TEST_ADMIN_PASSWORD);
assert.equal((await admin.overview(administrator.rest)).status, 200, 'Admin cookie plus nonce authorizes REST');
assert.equal((await admin.overview()).status, 401, 'Admin cookie alone does not authorize REST');
assert.equal((await admin.overview('invalid-fixture-nonce')).status, 403, 'Invalid REST nonce is rejected');
// A nonce from the live admin screen must work, not only the test fixture.
const adminPage = await (await admin.request('/wp-admin/admin.php?page=knokspack')).text();
const localized = adminPage.match(/var knokspackData = (\{[^;]+\});/);
assert.ok(localized, 'Packaged admin page must expose its normal REST bootstrap');
const bootstrap = JSON.parse(localized[1]);
assert.equal((await admin.overview(bootstrap.nonce)).status, 200, 'Real admin-page nonce authorizes REST');
const operationsResponse = await admin.operations(bootstrap.nonce);
assert.equal(operationsResponse.status, 200, 'Normal administrator nonce authorizes operations snapshot');
assert.match(operationsResponse.headers.get('cache-control') ?? '', /no-store/i);
const operations = await operationsResponse.json();
assert.equal(operations.schemaVersion, 1);
assert.equal(operations.modules.length, 13);
assert.equal(operations.tables.length, 5);
assert.equal(operations.jobs.length, 3);
assert.equal((await admin.operations()).status, 401, 'Admin cookie alone cannot read operations data');
assert.equal((await admin.operations('invalid-fixture-nonce')).status, 403, 'Invalid nonce cannot read operations data');
const performanceResponse = await admin.performance(bootstrap.nonce);
assert.equal(performanceResponse.status, 200, 'Administrator nonce authorizes performance diagnostics');
assert.match(performanceResponse.headers.get('cache-control') ?? '', /no-store/i);
const performance = await performanceResponse.json();
assert.equal(performance.schemaVersion, 1);
assert.deepEqual(Object.keys(performance.settings).sort(), ['enable_cache', 'enable_cdn', 'defer_js', 'enable_lazy_load'].sort());
assert.ok(['observed', 'unavailable'].includes(performance.knokspack_page_cache.directory_state));
assert.equal(typeof performance.external_object_cache_active, 'boolean');
assert.equal(typeof performance.performance_module_loaded, 'boolean');
assert.equal(Object.hasOwn(performance, 'cdn_url'), false);
assert.equal(Object.hasOwn(performance.knokspack_page_cache, 'path'), false);
assert.equal((await admin.performance()).status, 401, 'Admin cookie alone cannot read performance diagnostics');
assert.equal((await admin.performance('invalid-fixture-nonce')).status, 403, 'Bad nonce cannot read performance diagnostics');
assert.equal(Object.hasOwn(bootstrap, 'api_key'), false, 'Admin bootstrap must not expose an API key');
const analyticsResponse = await admin.request(analyticsRoute, { nonce: bootstrap.nonce });
assert.equal(analyticsResponse.status, 200, 'Administrator with nonce can read recorded analytics');
assert.match(analyticsResponse.headers.get('cache-control') ?? '', /no-store/i);
const analytics = await analyticsResponse.json();
assert.equal(analytics.source, 'knokspack_analytics');
assert.equal(analytics.schemaVersion, 1);
assert.equal(analytics.status, 'recorded');
assert.equal(analytics.days, 7);
assert.equal(analytics.daily.reduce((sum, p) => sum + p.views, 0), analytics.views);
const fixtureDay = process.env.TEST_ANALYTICS_DATE;
assert.match(fixtureDay ?? '', /^\d{4}-\d{2}-\d{2}$/);
assert.deepEqual(analytics.daily.find(p => p.date === fixtureDay), {date: fixtureDay, views: 3, visitorDays: 1}, 'Two matching identifiers plus one blank identifier give three views and one visitor-day');
assert.ok(analytics.topReferrers.some(r => r.label === 'ref.example.invalid' && r.views === 3));
assert.doesNotMatch(JSON.stringify(analytics), /fixture-query-secret|fixture-private-path|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);
assert.equal((await admin.request(analyticsRoute)).status, 401);
assert.equal((await admin.request(analyticsRoute, {nonce: 'invalid-fixture-nonce'})).status, 403);
assert.equal((await admin.request('/index.php?rest_route=/knokspack/v1/analytics&days=8', {nonce: bootstrap.nonce})).status, 400);

const subscriber = new Session();
const reader = await subscriber.login('integration_subscriber', process.env.TEST_SUBSCRIBER_PASSWORD);
assert.equal((await subscriber.overview(reader.rest)).status, 403, 'Subscriber cookie and valid nonce cannot elevate privileges');
assert.equal((await subscriber.operations(reader.rest)).status, 403, 'Subscriber cannot read operations data');
assert.equal((await subscriber.performance(reader.rest)).status, 403, 'Subscriber cannot read performance diagnostics');
assert.equal((await subscriber.request(analyticsRoute, {nonce: reader.rest})).status, 403, 'Subscriber cannot read analytics');

const editor = new Session();
const writer = await editor.login('integration_editor', process.env.TEST_EDITOR_PASSWORD);
assert.equal((await editor.overview(writer.rest)).status, 403, 'Editor cannot read administrative overview');
assert.equal((await editor.operations(writer.rest)).status, 403, 'Editor cannot read operations data');
assert.equal((await editor.performance(writer.rest)).status, 403, 'Editor cannot read performance diagnostics');
assert.equal((await editor.request(analyticsRoute, {nonce: writer.rest})).status, 403, 'Editor cannot read analytics');
const aiStatus = await editor.request('/index.php?rest_route=/knokspack/v1/ai/status', { nonce: writer.rest });
assert.equal(aiStatus.status, 200, 'Editor can read authorized AI readiness');
assert.equal((await aiStatus.json()).configured, false, 'No provider credential is configured or used');

for (const action of ['knokspack_create_backup', 'knokspack_delete_backup', 'knokspack_restore_backup']) {
    const rejected = await admin.ajax(action, { _ajax_nonce: 'invalid-fixture-nonce', type: 'database', backup_id: '1' });
    assert.equal(rejected.status, 403, 'Invalid nonce must reject privileged backup operation');
    const denied = await subscriber.ajax(action, { _ajax_nonce: reader.backup, type: 'database', backup_id: '1' });
    assert.equal((await denied.json()).success, false, 'Subscriber with valid nonce must still fail capability check');
}
const unchanged = await admin.identity();
assert.deepEqual(unchanged.backup_ids, administrator.backup_ids, 'Rejected backup requests must preserve records');
assert.equal(unchanged.marker, 'synthetic-only', 'Rejected requests must preserve fixture data');

const restored = await admin.ajax('knokspack_restore_backup', { _ajax_nonce: administrator.backup, backup_id: '1' });
const restoreResult = await restored.json();
assert.equal(restoreResult.success, false, 'Even an authorized administrator cannot execute disabled restore');
assert.match(restoreResult.data, /Restore is temporarily disabled/);
assert.deepEqual((await admin.identity()).backup_ids, administrator.backup_ids, 'Disabled restore cannot alter backup records');

const created = await (await admin.ajax('knokspack_create_backup', { _ajax_nonce: administrator.backup, type: 'database' })).json();
assert.equal(created.success, true, 'Authorized admin can create fixture database archive');
assert.ok(Number.isInteger(created.data), 'Creation returns a database identity');
const deleted = await (await admin.ajax('knokspack_delete_backup', { _ajax_nonce: administrator.backup, backup_id: String(created.data) })).json();
assert.equal(deleted.success, true, 'Authorized admin can delete only the newly created fixture archive');
assert.deepEqual((await admin.identity()).backup_ids, administrator.backup_ids, 'Create/delete leaves prior backup records intact');

const inventoryPath = '/wp-admin/tools.php?page=knokspack-database-inventory';
const inventoryResponse = await admin.request(inventoryPath);
assert.equal(inventoryResponse.status, 200, 'Administrator can open the real database inventory screen');
const inventoryHtml = await inventoryResponse.text();
assert.match(inventoryHtml, /<h1>Knokspack Database Inventory<\/h1>/, 'Admin screen renders the Knokspack database inventory');
assert.match(inventoryHtml, /<th scope="row">Spam comments<\/th>\s*<td>27<\/td>/, 'Inventory shows the actual synthetic WordPress spam count');

const spamPreviewList = inputValue(inventoryHtml, 'knokspack_database_preview');
const spamNonce = inputValue(inventoryHtml, '_wpnonce');
const previewIds = spamPreviewList.split(',').map(Number);
const spamFixture = administrator.spam_fixture;
assert.equal(spamPreviewList, administrator.spam_preview_list, 'Real admin form nonce is bound to the fixture preview IDs');
assert.equal(spamNonce, administrator.spam_nonce, 'Form nonce matches the current administrator session');
assert.equal(previewIds.length, 25, 'Preview form is limited to 25 comments');
assert.deepEqual(previewIds, spamFixture.preview_ids, 'Preview includes only the 25 oldest eligible synthetic comments');
assert.equal(previewIds.includes(spamFixture.excluded_old_id), false, 'Older spam outside the 25-ID preview is excluded');
assert.equal(previewIds.includes(spamFixture.recent_id), false, 'Recent spam is excluded from the preview');

const beforeInvalidSubmissions = (await admin.identity()).spam_fixture.statuses;
const tamperedList = `${spamPreviewList},${spamFixture.excluded_old_id}`;
const tamperedResponse = await admin.request(inventoryPath, { form: {
    knokspack_database_remove_spam: '1',
    knokspack_database_preview: tamperedList,
    knokspack_database_confirm: '1',
    _wpnonce: spamNonce,
} });
assert.equal(tamperedResponse.status, 403, 'Changing preview IDs invalidates the real WordPress nonce');

const invalidNonceResponse = await admin.request(inventoryPath, { form: {
    knokspack_database_remove_spam: '1',
    knokspack_database_preview: spamPreviewList,
    knokspack_database_confirm: '1',
    _wpnonce: 'invalid-fixture-nonce',
} });
assert.equal(invalidNonceResponse.status, 403, 'Invalid nonce rejects the otherwise unchanged preview');

const oversizedResponse = await admin.request(inventoryPath, { form: {
    knokspack_database_remove_spam: '1',
    knokspack_database_preview: administrator.spam_oversized_list,
    knokspack_database_confirm: '1',
    _wpnonce: administrator.spam_oversized_nonce,
} });
assert.equal(oversizedResponse.status, 200, 'Oversized form submission is safely rejected by the admin screen');
assert.doesNotMatch(await oversizedResponse.text(), /\d+ spam comments deleted\./, 'Oversized submission reports no deletion');

const subscriberInventory = await subscriber.request(inventoryPath);
assert.equal(subscriberInventory.status, 403, 'Subscriber cannot open the administrator-only inventory screen');
const subscriberDeletion = await subscriber.request(inventoryPath, { form: {
    knokspack_database_remove_spam: '1',
    knokspack_database_preview: reader.spam_preview_list,
    knokspack_database_confirm: '1',
    _wpnonce: reader.spam_nonce,
} });
assert.equal(subscriberDeletion.status, 403, 'Subscriber with a valid user-bound nonce cannot submit the deletion action');
assert.deepEqual((await admin.identity()).spam_fixture.statuses, beforeInvalidSubmissions, 'Tampered, oversized and unauthorized requests preserve every fixture comment');

const approved = await (await admin.ajax('knokspack_integration_approve_spam_preview', {
    _ajax_nonce: administrator.spam_fixture_nonce,
    comment_id: String(spamFixture.approved_id),
})).json();
assert.equal(approved.success, true, 'A synthetic preview comment is approved after the preview has loaded');

const deletionResponse = await admin.request(inventoryPath, { form: {
    knokspack_database_remove_spam: '1',
    knokspack_database_preview: spamPreviewList,
    knokspack_database_confirm: '1',
    _wpnonce: spamNonce,
} });
assert.equal(deletionResponse.status, 200, 'Administrator can submit the confirmed preview with its valid nonce');
const deletionHtml = await deletionResponse.text();
assert.match(deletionHtml, /24 spam comments deleted\./, 'Result reports exactly the 24 comments still eligible at submission time');

const afterSpamDeletion = (await admin.identity()).spam_fixture;
assert.equal(afterSpamDeletion.statuses[String(spamFixture.approved_id)], '1', 'Comment approved after preview is preserved');
assert.equal(afterSpamDeletion.statuses[String(spamFixture.excluded_old_id)], 'spam', 'Old spam outside preview is preserved');
assert.equal(afterSpamDeletion.statuses[String(spamFixture.recent_id)], 'spam', 'Recent spam is preserved');
for (const id of previewIds) {
    if (id !== spamFixture.approved_id) {
        assert.equal(afterSpamDeletion.statuses[String(id)], null, 'Every remaining confirmed preview comment is deleted');
    }
}

const repeatedDeletionResponse = await admin.request(inventoryPath, { form: {
    knokspack_database_remove_spam: '1',
    knokspack_database_preview: spamPreviewList,
    knokspack_database_confirm: '1',
    _wpnonce: spamNonce,
} });
assert.equal(repeatedDeletionResponse.status, 200, 'A repeated stale preview submission is handled safely');
assert.match(await repeatedDeletionResponse.text(), /0 spam comments deleted\./, 'Repeated submission reports zero additional deletions');
assert.equal((await admin.identity()).spam_fixture.statuses[String(spamFixture.excluded_old_id)], 'spam', 'Repeated stale submission cannot delete an eligible comment outside the original preview');

const statsDenied = await (await subscriber.ajax('knokspack_get_stats', { _ajax_nonce: reader.stats })).json();
assert.equal(statsDenied.success, false, 'Subscriber cannot read admin analytics');
assert.equal((await (await admin.ajax('knokspack_get_stats', { _ajax_nonce: administrator.stats })).json()).success, true, 'Administrator can read analytics');
const event = { _ajax_nonce: reader.stats, event_type: 'click', event_name: 'fixture_click' };
assert.equal((await subscriber.ajax('knokspack_track_event', event)).status, 403, 'Authenticated event still requires visitor consent');
assert.equal((await (await subscriber.ajax('knokspack_set_analytics_consent', { nonce: reader.consent, consent: 'granted' })).json()).success, true);
assert.equal((await (await subscriber.ajax('knokspack_track_event', event)).json()).success, true, 'Valid opt-in enables fixture event');
assert.equal((await (await subscriber.ajax('knokspack_set_analytics_consent', { nonce: reader.consent, consent: 'denied' })).json()).success, true);
assert.equal((await subscriber.ajax('knokspack_track_event', event)).status, 403, 'Withdrawal also stops authenticated events');
console.log('PASS: real login cookies, normal admin-page nonce, role boundaries, privileged AJAX, disabled restore and event-consent withdrawal');
