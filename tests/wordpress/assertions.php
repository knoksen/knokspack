<?php
/** Real WordPress/SQL checks, only against the CI-created disposable installation. */
if (defined('KNOKSPACK_INTEGRATION_TEST') === false || KNOKSPACK_INTEGRATION_TEST !== true
    || DB_NAME !== 'knokspack_integration' || DB_USER !== 'knokspack_integration'
    || home_url() !== 'https://127.0.0.1:8092') {
    throw new RuntimeException('Refusing unrecognized fixture: ' . json_encode(array(
        'enabled' => defined('KNOKSPACK_INTEGRATION_TEST') === true ? KNOKSPACK_INTEGRATION_TEST : null,
        'database' => DB_NAME, 'database_user' => DB_USER, 'home' => home_url()
    )));
}
function knokspack_integration_check($condition, $description) {
    if ($condition !== true) throw new RuntimeException($description);
    WP_CLI::log('PASS: ' . $description);
}
global $wpdb;
knokspack_integration_check(count(knokspack_modules()) === 13, 'thirteen default modules registered');
foreach (knokspack_modules() as $module) {
    knokspack_integration_check(in_array(realpath(KNOKSPACK_MODULES_DIR . $module . '.php'), get_included_files(), true), 'module loaded: ' . $module);
}
foreach (array('activity_log', 'backups', 'analytics', 'analytics_events', 'analytics_daily') as $suffix) {
    $table = $wpdb->prefix . 'knokspack_' . $suffix;
    knokspack_integration_check($wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $table)) === $table, 'schema exists: ' . $suffix);
}
knokspack_integration_check(get_option('knokspack_stats')['enable_tracking'] === false, 'new-install core analytics default is off');
add_option('knokspack_integration_marker', 'synthetic-only');
update_option('knokspack_db_version', '0');
knokspack()->init();
knokspack_integration_check(get_option('knokspack_db_version') === KNOKSPACK_DB_VERSION && get_option('knokspack_integration_marker') === 'synthetic-only', 'schema refresh preserves existing option');

$spam_post_id = wp_insert_post(array(
    'post_title' => 'Knokspack synthetic spam fixture',
    'post_status' => 'private',
    'comment_status' => 'open',
), true);
if (is_wp_error($spam_post_id)) {
    throw new RuntimeException('Could not create the synthetic spam fixture post');
}

$old_spam_ids = array();
$now = time();
for ($index = 0; $index < 26; ++$index) {
    $date = gmdate('Y-m-d H:i:s', $now - (60 - $index) * DAY_IN_SECONDS);
    $comment_id = wp_insert_comment(array(
        'comment_post_ID' => $spam_post_id,
        'comment_author' => 'Synthetic spam fixture',
        'comment_author_email' => 'spam-fixture@example.invalid',
        'comment_content' => 'Synthetic old spam fixture ' . $index,
        'comment_type' => 'comment',
        'comment_date' => $date,
        'comment_date_gmt' => $date,
        'comment_approved' => 'spam',
    ));
    if (!$comment_id) {
        throw new RuntimeException('Could not create a synthetic old spam comment');
    }
    $old_spam_ids[] = (int) $comment_id;
}

$recent_date = gmdate('Y-m-d H:i:s', $now - 10 * DAY_IN_SECONDS);
$recent_spam_id = wp_insert_comment(array(
    'comment_post_ID' => $spam_post_id,
    'comment_author' => 'Synthetic spam fixture',
    'comment_author_email' => 'spam-fixture@example.invalid',
    'comment_content' => 'Synthetic recent spam fixture',
    'comment_type' => 'comment',
    'comment_date' => $recent_date,
    'comment_date_gmt' => $recent_date,
    'comment_approved' => 'spam',
));
if (!$recent_spam_id) {
    throw new RuntimeException('Could not create the synthetic recent spam comment');
}

$spam_fixture = array(
    'old_ids' => $old_spam_ids,
    'preview_ids' => array_slice($old_spam_ids, 0, 25),
    'approved_id' => $old_spam_ids[0],
    'excluded_old_id' => $old_spam_ids[25],
    'recent_id' => (int) $recent_spam_id,
);
if (add_option('knokspack_integration_spam_fixture', $spam_fixture, '', 'no') === false) {
    throw new RuntimeException('Could not register the synthetic spam fixture');
}

$admin = get_user_by('login', 'integration_admin');
wp_set_current_user($admin->ID);
wp_cache_delete('comments-0', 'counts');
$snapshot = knokspack_database_snapshot();
knokspack_integration_check(is_wp_error($snapshot) === false && $snapshot['spam_comments'] === 27, 'database inventory counts synthetic spam in the WordPress schema');
$preview = array_map('intval', knokspack_database_spam_candidates());
knokspack_integration_check($preview === $spam_fixture['preview_ids'], 'spam preview selects only the 25 oldest eligible fixture comments');
wp_set_current_user(0);

wp_set_current_user(0);
$request = new WP_REST_Request('GET', '/knokspack/v1/overview');
$operations_request = new WP_REST_Request('GET', '/knokspack/v1/operations');
knokspack_integration_check(rest_do_request($operations_request)->get_status() === 401, 'guest cannot read operations snapshot');
knokspack_integration_check(rest_do_request($request)->get_status() === 401, 'guest cannot read admin overview');
$subscriber = wp_create_user('integration_subscriber', wp_generate_password(32), 'subscriber@example.invalid');
knokspack_integration_check(is_wp_error($subscriber) === false, 'subscriber fixture created');
wp_set_current_user($subscriber);
knokspack_integration_check(rest_do_request($request)->get_status() === 403, 'subscriber cannot read admin overview');
knokspack_integration_check(rest_do_request($operations_request)->get_status() === 403, 'subscriber cannot read operations snapshot');
$admin = get_user_by('login', 'integration_admin');
wp_set_current_user($admin->ID);
$operations_response = rest_do_request($operations_request);
knokspack_integration_check($operations_response->get_status() === 200, 'administrator can read operations snapshot');
$operations = $operations_response->get_data();
$headers = array_change_key_case($operations_response->get_headers(), CASE_LOWER);
knokspack_integration_check(strpos($headers['cache-control'] ?? '', 'no-store') !== false, 'operations snapshot forbids browser/proxy caching');
knokspack_integration_check($operations['schemaVersion'] === 1 && count($operations['modules']) === 13
    && count($operations['tables']) === 5 && count($operations['jobs']) === 3, 'operations schema has bounded known inventory');
foreach ($operations['modules'] as $module) {
    knokspack_integration_check($module['registered'] === true && $module['readable'] === true
        && $module['included'] === true, 'operations confirms module inclusion: ' . $module['id']);
}
foreach ($operations['tables'] as $table) {
    knokspack_integration_check($table['present'] === true, 'operations reports table presence: ' . $table['id']);
}
knokspack_integration_check($operations['security']['initialized'] === true && $operations['backup']['initialized'] === true,
    'operations distinguishes initialized instances');
knokspack_integration_check($operations['backup']['scheduleEnabled'] === false, 'backup scheduling remains opt-in');
knokspack_integration_check(rest_do_request(new WP_REST_Request('POST', '/knokspack/v1/operations'))->get_status() === 404, 'no mutation route for operations snapshot');
$previous_ai = get_option(Knokspack_AI::OPTION, null);
try {
    update_option(Knokspack_AI::OPTION, array('provider' => 'openai', 'base_url' => 'https://example.invalid/fixture-private',
        'api_key' => 'fixture-secret-not-real', 'model' => 'fixture-private-model'));
    $snapshot = wp_json_encode(rest_do_request($operations_request)->get_data());
    knokspack_integration_check(strpos($snapshot, 'fixture-secret-not-real') === false
        && strpos($snapshot, 'fixture-private') === false
        && strpos($snapshot, ABSPATH) === false
        && strpos($snapshot, $wpdb->prefix . 'knokspack_') === false, 'operations omits provider details, paths, credentials and database prefixes');
} finally {
    if ($previous_ai === null) {
        delete_option(Knokspack_AI::OPTION);
    } else {
        update_option(Knokspack_AI::OPTION, $previous_ai);
    }
}
$overview_response = rest_do_request($request);
knokspack_integration_check($overview_response->get_status() === 200, 'administrator can read admin overview');
$security_status = $overview_response->get_data()['security'];
knokspack_integration_check($security_status['active'] === true && $security_status['moduleListed'] === true
    && $security_status['fileReadable'] === true && $security_status['classLoaded'] === true, 'overview verifies module registry, file, class and instance');
foreach (array('firewallEnabled', 'bruteForceEnabled', 'activityLogEnabled') as $flag) {
    knokspack_integration_check(is_bool($security_status[$flag]) === true, 'overview reports effective security flag: ' . $flag);
}
// Simulate an absent module without modifying the installation or invoking a scan.
$security_instance = $GLOBALS['knokspack_security'];
try {
    unset($GLOBALS['knokspack_security']);
    $missing = rest_do_request($request)->get_data()['security'];
    knokspack_integration_check($missing['active'] === false && $missing['classLoaded'] === true && $missing['firewallEnabled'] === null
        && $missing['bruteForceEnabled'] === null && $missing['activityLogEnabled'] === null, 'overview never substitutes configured flags for missing runtime module');
    $scan_error = rest_do_request(new WP_REST_Request('POST', '/knokspack/v1/scan'));
    knokspack_integration_check($scan_error->get_status() === 400, 'scan fails closed without initialized security module');
} finally {
    $GLOBALS['knokspack_security'] = $security_instance;
}
wp_set_current_user(0);

$backup = $GLOBALS['knokspack_backup'];
$result = $backup->restore_backup(1);
knokspack_integration_check(is_wp_error($result) === true && $result->get_error_code() === 'restore_disabled', 'restore fails closed in real WordPress');
$id = $backup->create_backup('database');
knokspack_integration_check(is_int($id) === true && $id > 0, 'real database backup recorded');
$record = $wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->prefix}knokspack_backups WHERE id = %d", $id));
knokspack_integration_check($record->status === 'completed' && is_file($record->file_path) === true, 'archive completion persisted');
wp_set_current_user($admin->ID);
$after_backup = rest_do_request($operations_request)->get_data()['backup'];
knokspack_integration_check($after_backup['recordStatus'] === 'recorded'
    && $after_backup['latestCompletedDbTime'] === $record->created_at, 'operations reports completed record without claiming restore readiness');
wp_set_current_user(0);
$archive = new ZipArchive();
knokspack_integration_check($archive->open($record->file_path, ZipArchive::CHECKCONS) === true, 'generated ZIP consistency verified');
$folder = basename($record->file_path, '.zip');
$sql = $archive->getFromName($folder . '/database.sql');
knokspack_integration_check(is_string($sql) === true && strpos($sql, 'knokspack_integration_marker') !== false && strpos($sql, 'synthetic-only') !== false, 'SQL export contains synthetic database fixture');
$manifest = json_decode($archive->getFromName($folder . '/manifest.json'), true);
knokspack_integration_check($manifest['id'] === $id && $manifest['type'] === 'database', 'manifest agrees with database record');
$archive->close();
$preflight = new Knokspack_Backup_Archive(KNOKSPACK_PRIVATE_BACKUP_DIR);
// Synthetic fixture digest is trusted here because this test created the archive itself.
$inspection = $preflight->inspect($record->file_path, hash_file('sha256', $record->file_path));
knokspack_integration_check(is_array($inspection) === true && $inspection['backup_id'] === $id && $inspection['restore_enabled'] === false, 'read-only preflight accepts generated archive without enabling restore');
knokspack_integration_check(get_option('knokspack_integration_marker') === 'synthetic-only', 'archive inspection preserves database fixture');
knokspack_integration_check($wpdb->last_error === '', 'no database error after export');

update_option('knokspack_stats_settings', array('enable_tracking' => true, 'track_page_views' => true, 'track_visitors' => true, 'track_events' => true));
knokspack()->deactivate();
foreach (array('knokspack_daily_cleanup', 'knokspack_security_scan', 'knokspack_scheduled_backup') as $hook) {
    knokspack_integration_check(wp_next_scheduled($hook) === false, 'deactivation clears scheduled hook: ' . $hook);
}
knokspack_integration_check(get_option('knokspack_integration_marker') === 'synthetic-only', 'deactivation preserves fixture data');
