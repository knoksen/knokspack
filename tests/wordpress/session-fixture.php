<?php
/** CI-only nonce/identity fixture, copied only into the disposable site's mu-plugins. */
if (defined('KNOKSPACK_INTEGRATION_TEST') === false || KNOKSPACK_INTEGRATION_TEST !== true
    || getenv('KNOKSPACK_INTEGRATION_TEST') !== '1' || DB_NAME !== 'knokspack_integration'
    || DB_USER !== 'knokspack_integration' || home_url() !== 'https://127.0.0.1:8092') {
    return;
}
// Fixture users must never trigger outgoing mail.
add_filter('pre_wp_mail', '__return_true');
add_action('wp_ajax_knokspack_integration_session', function () {
    $data = array(
        'user_id' => get_current_user_id(),
        'rest' => wp_create_nonce('wp_rest'),
        'backup' => wp_create_nonce('knokspack_backup_nonce'),
        'stats' => wp_create_nonce('knokspack_stats_nonce'),
        'consent' => wp_create_nonce('knokspack_analytics_consent')
    );
    $spam = get_option('knokspack_integration_spam_fixture');
    if (is_array($spam) === true) {
        $preview_ids = array_map('absint', $spam['preview_ids']);
        $preview_list = implode(',', $preview_ids);
        $oversized_list = implode(',', array_merge($preview_ids, array(absint($spam['excluded_old_id']))));
        $data['spam_preview_list'] = $preview_list;
        $data['spam_nonce'] = wp_create_nonce('knokspack_spam_' . $preview_list);
        $data['spam_oversized_list'] = $oversized_list;
        $data['spam_oversized_nonce'] = wp_create_nonce('knokspack_spam_' . $oversized_list);
    }
    if (current_user_can('manage_options') === true) {
        global $wpdb;
        $data['backup_ids'] = $wpdb->get_col("SELECT id FROM {$wpdb->prefix}knokspack_backups ORDER BY id");
        $data['marker'] = get_option('knokspack_integration_marker');
        if (is_array($spam) === true) {
            $fixture_ids = array_merge($spam['old_ids'], array(absint($spam['recent_id'])));
            $statuses = array();
            foreach ($fixture_ids as $comment_id) {
                $comment = get_comment($comment_id);
                $statuses[(string) $comment_id] = $comment ? (string) $comment->comment_approved : null;
            }
            $data['spam_fixture'] = array(
                'approved_id' => absint($spam['approved_id']),
                'excluded_old_id' => absint($spam['excluded_old_id']),
                'recent_id' => absint($spam['recent_id']),
                'preview_ids' => $preview_ids,
                'statuses' => $statuses,
            );
            $data['spam_fixture_nonce'] = wp_create_nonce('knokspack_integration_spam_fixture');
        }
    }
    wp_send_json_success($data);
});

add_action('wp_ajax_knokspack_integration_approve_spam_preview', function () {
    if (current_user_can('manage_options') !== true
        || check_ajax_referer('knokspack_integration_spam_fixture', '_ajax_nonce', false) === false) {
        wp_send_json_error('Forbidden', 403);
    }

    $fixture = get_option('knokspack_integration_spam_fixture');
    $comment_id = isset($_POST['comment_id']) ? absint(wp_unslash($_POST['comment_id'])) : 0;
    if (is_array($fixture) === false || $comment_id !== absint($fixture['approved_id'])) {
        wp_send_json_error('Unexpected fixture comment', 400);
    }

    $comment = get_comment($comment_id);
    if (!$comment || $comment->comment_approved !== 'spam'
        || wp_set_comment_status($comment_id, 'approve') === false) {
        wp_send_json_error('Could not approve the fixture comment', 409);
    }
    wp_send_json_success();
});
