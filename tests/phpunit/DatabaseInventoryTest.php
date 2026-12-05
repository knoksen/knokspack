<?php

use PHPUnit\Framework\TestCase;

if (!defined('DAY_IN_SECONDS')) {
    define('DAY_IN_SECONDS', 86400);
}

$GLOBALS['knokspack_test_database_comments'] = array();
$GLOBALS['knokspack_test_deleted_comments'] = array();
$GLOBALS['knokspack_test_failed_deletions'] = array();
$GLOBALS['knokspack_test_nonce_actions'] = array();
$GLOBALS['knokspack_test_nonce_sequence'] = 0;
$GLOBALS['knokspack_test_ignore_comment_limit'] = false;

function get_comments($args) {
    $GLOBALS['knokspack_test_comment_query'] = $args;
    $ids = array();
    foreach ($GLOBALS['knokspack_test_database_comments'] as $id => $comment) {
        if ($comment['comment_approved'] === 'spam') {
            $ids[] = $id;
        }
    }

    if (empty($GLOBALS['knokspack_test_ignore_comment_limit'])) {
        return array_slice($ids, 0, $args['number']);
    }
    return $ids;
}

function get_comment($id) {
    $comment = $GLOBALS['knokspack_test_database_comments'][$id] ?? null;
    return $comment ? (object) $comment : null;
}

function clean_comment_cache($id) {}

function wp_delete_comment($id, $force_delete = false) {
    $GLOBALS['knokspack_test_deleted_comments'][] = $id;
    if (in_array($id, $GLOBALS['knokspack_test_failed_deletions'], true)) {
        return false;
    }
    unset($GLOBALS['knokspack_test_database_comments'][$id]);
    return true;
}

function check_admin_referer($action = -1, $query_arg = '_wpnonce') {
    $nonce = $_POST[$query_arg] ?? '';
    if (($GLOBALS['knokspack_test_nonce_actions'][$nonce] ?? null) !== $action) {
        throw new RuntimeException('Invalid nonce.');
    }
    return 1;
}

function wp_nonce_field($action = -1, $name = '_wpnonce', $referer = true, $echo = true) {
    $nonce = 'inventory-test-nonce-' . ++$GLOBALS['knokspack_test_nonce_sequence'];
    $GLOBALS['knokspack_test_nonce_actions'][$nonce] = $action;
    if ($echo) {
        echo '<input type="hidden" name="' . esc_attr($name) . '" value="' . esc_attr($nonce) . '">';
    }
    return $nonce;
}

function wp_die($message = '') {
    throw new RuntimeException((string) $message);
}

function wp_count_posts($type = 'post') {
    return (object) array('inherit' => 0, 'trash' => 0);
}

function wp_count_comments() {
    $spam = 0;
    foreach ($GLOBALS['knokspack_test_database_comments'] as $comment) {
        $spam += $comment['comment_approved'] === 'spam' ? 1 : 0;
    }
    return (object) array('spam' => $spam, 'trash' => 0);
}

function esc_html__($text, $domain = null) {
    return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
}

function esc_html($text) {
    return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
}

function esc_attr($text) {
    return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
}

function number_format_i18n($number) {
    return (string) $number;
}

function size_format($bytes, $decimals = 0) {
    return (string) $bytes . ' B';
}

function submit_button($text = null, $type = 'primary', $name = 'submit') {}

class DatabaseInventoryTest extends TestCase {
    protected function setUp(): void {
        $GLOBALS['wpdb'] = new Knokspack_Test_Wpdb();
        $GLOBALS['knokspack_test_database_comments'] = array();
        $GLOBALS['knokspack_test_deleted_comments'] = array();
        $GLOBALS['knokspack_test_failed_deletions'] = array();
        $GLOBALS['knokspack_test_nonce_actions'] = array();
        $GLOBALS['knokspack_test_nonce_sequence'] = 0;
        $GLOBALS['knokspack_test_ignore_comment_limit'] = false;
        $GLOBALS['knokspack_test_user_capabilities'] = array('manage_options' => true);
        $_POST = array();
    }

    protected function tearDown(): void {
        $GLOBALS['knokspack_test_user_capabilities'] = array();
        $_POST = array();
    }

    public function test_database_inventory_query_is_limited_to_old_spam_comments(): void {
        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(30);

        $ids = knokspack_database_spam_candidates();

        self::assertCount(25, $ids);
        self::assertSame('spam', $GLOBALS['knokspack_test_comment_query']['status']);
        self::assertSame('comment', $GLOBALS['knokspack_test_comment_query']['type']);
        self::assertSame('ids', $GLOBALS['knokspack_test_comment_query']['fields']);
        self::assertSame(25, $GLOBALS['knokspack_test_comment_query']['number']);
        self::assertSame('comment_date_gmt', $GLOBALS['knokspack_test_comment_query']['date_query'][0]['column']);
    }

    public function test_non_administrator_cannot_delete_spam(): void {
        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(2);
        $GLOBALS['knokspack_test_user_capabilities']['manage_options'] = false;

        $result = knokspack_database_remove_spam(array(1, 2));

        self::assertSame(array('deleted' => 0, 'failed' => 0), $result);
        self::assertSame(array(), $GLOBALS['knokspack_test_deleted_comments']);
        $this->expectException(RuntimeException::class);
        knokspack_database_inventory_screen();
    }

    public function test_nonce_is_bound_to_preview_ids_and_tampering_deletes_nothing(): void {
        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(2);
        ob_start();
        knokspack_database_inventory_screen();
        ob_end_clean();
        $nonce = array_key_first($GLOBALS['knokspack_test_nonce_actions']);

        $_POST = array(
            'knokspack_database_remove_spam' => '1',
            'knokspack_database_confirm' => '1',
            'knokspack_database_preview' => '999',
            '_wpnonce' => $nonce,
        );

        $this->expectException(RuntimeException::class);
        try {
            knokspack_database_inventory_screen();
        } finally {
            self::assertSame(array(), $GLOBALS['knokspack_test_deleted_comments']);
        }
    }

    public function test_server_side_limit_and_preview_intersection_bound_deletions(): void {
        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(30);
        $GLOBALS['knokspack_test_ignore_comment_limit'] = true;

        $result = knokspack_database_remove_spam(range(1, 30));

        self::assertSame(25, $result['deleted']);
        self::assertSame(25, count($GLOBALS['knokspack_test_deleted_comments']));
        self::assertNotContains(30, $GLOBALS['knokspack_test_deleted_comments']);

        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(3);
        $GLOBALS['knokspack_test_deleted_comments'] = array();
        $result = knokspack_database_remove_spam(array(1));
        self::assertSame(1, $result['deleted']);
        self::assertSame(array(1), $GLOBALS['knokspack_test_deleted_comments']);
    }

    public function test_comment_approved_after_preview_is_preserved(): void {
        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(2);
        $preview = knokspack_database_spam_candidates();
        $GLOBALS['knokspack_test_database_comments'][1]['comment_approved'] = '1';

        $result = knokspack_database_remove_spam($preview);

        self::assertSame(1, $result['deleted']);
        self::assertSame(array(2), $GLOBALS['knokspack_test_deleted_comments']);
        self::assertSame('1', $GLOBALS['knokspack_test_database_comments'][1]['comment_approved']);
    }

    public function test_repeated_submission_deletes_only_once(): void {
        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(1);
        ob_start();
        knokspack_database_inventory_screen();
        ob_end_clean();
        $nonce = array_key_first($GLOBALS['knokspack_test_nonce_actions']);
        $_POST = array(
            'knokspack_database_remove_spam' => '1',
            'knokspack_database_confirm' => '1',
            'knokspack_database_preview' => '1',
            '_wpnonce' => $nonce,
        );

        ob_start();
        knokspack_database_inventory_screen();
        $first_output = ob_get_clean();
        ob_start();
        knokspack_database_inventory_screen();
        $second_output = ob_get_clean();

        self::assertStringContainsString('1 spam comments deleted.', $first_output);
        self::assertStringContainsString('0 spam comments deleted.', $second_output);
        self::assertSame(array(1), $GLOBALS['knokspack_test_deleted_comments']);
    }

    public function test_partial_deletion_failure_is_reported_with_accurate_counts(): void {
        $GLOBALS['knokspack_test_database_comments'] = $this->spamComments(2);
        $GLOBALS['knokspack_test_failed_deletions'] = array(2);
        ob_start();
        knokspack_database_inventory_screen();
        ob_end_clean();
        $nonce = array_key_first($GLOBALS['knokspack_test_nonce_actions']);
        $_POST = array(
            'knokspack_database_remove_spam' => '1',
            'knokspack_database_confirm' => '1',
            'knokspack_database_preview' => '1,2',
            '_wpnonce' => $nonce,
        );

        ob_start();
        knokspack_database_inventory_screen();
        $output = ob_get_clean();

        self::assertSame(array(1, 2), $GLOBALS['knokspack_test_deleted_comments']);
        self::assertStringContainsString('1 spam comments deleted; 1 could not be deleted.', $output);
        self::assertSame('spam', $GLOBALS['knokspack_test_database_comments'][2]['comment_approved']);
    }

    private function spamComments(int $count): array {
        $comments = array();
        for ($id = 1; $id <= $count; ++$id) {
            $comments[$id] = array('comment_approved' => 'spam');
        }
        return $comments;
    }
}
