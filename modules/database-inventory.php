<?php
/**
 * Read-only database maintenance inventory for Knokspack.
 */
defined('ABSPATH') || exit;

function knokspack_database_snapshot() {
    global $wpdb;

    $autoload = function_exists('wp_autoload_values_to_autoload') ? wp_autoload_values_to_autoload() : ['yes'];
    $placeholders = implode(', ', array_fill(0, count($autoload), '%s'));
    $storage = $wpdb->get_row($wpdb->prepare(
        "SELECT COUNT(*) AS option_count, COALESCE(SUM(OCTET_LENGTH(option_value)), 0) AS byte_count
        FROM {$wpdb->options} WHERE autoload IN ($placeholders)",
        $autoload
    ));
    if (!$storage) {
        return new WP_Error('knokspack_database_unavailable', 'Could not read the database inventory.');
    }

    $revisions = wp_count_posts('revision');
    $posts = wp_count_posts('post');
    $pages = wp_count_posts('page');
    $comments = wp_count_comments();

    return [
        'revisions' => (int) ($revisions->inherit ?? 0),
        'trashed_posts' => (int) ($posts->trash ?? 0),
        'trashed_pages' => (int) ($pages->trash ?? 0),
        'spam_comments' => (int) ($comments->spam ?? 0),
        'trashed_comments' => (int) ($comments->trash ?? 0),
        'autoloaded_options' => (int) $storage->option_count,
        'autoloaded_bytes' => (int) $storage->byte_count,
    ];
}

function knokspack_database_spam_candidates(): array {
    return get_comments([
        'status' => 'spam',
        'type' => 'comment',
        'fields' => 'ids',
        'number' => 25,
        'orderby' => ['comment_date_gmt' => 'ASC', 'comment_ID' => 'ASC'],
        'date_query' => [['column' => 'comment_date_gmt', 'before' => gmdate('Y-m-d H:i:s', time() - 30 * DAY_IN_SECONDS)]],
    ]);
}

/**
 * @return array{deleted: int, failed: int}
 */
function knokspack_database_remove_spam(array $preview): array {
    $result = ['deleted' => 0, 'failed' => 0];
    if (!current_user_can('manage_options')) {
        return $result;
    }

    $preview_ids = array_values(array_unique(array_filter(array_map('absint', $preview))));
    $eligible = array_slice(array_intersect(knokspack_database_spam_candidates(), $preview_ids), 0, 25);
    foreach ($eligible as $id) {
        clean_comment_cache($id);
        $comment = get_comment($id);
        if (!$comment || $comment->comment_approved !== 'spam') {
            continue;
        }
        if (wp_delete_comment($id, true)) {
            ++$result['deleted'];
        } else {
            ++$result['failed'];
        }
    }
    return $result;
}

add_action('admin_menu', static function (): void {
    add_management_page('Knokspack Database Inventory', 'Knokspack Database Inventory', 'manage_options',
        'knokspack-database-inventory', 'knokspack_database_inventory_screen');
});

function knokspack_database_inventory_screen(): void {
    if (!current_user_can('manage_options')) {
        wp_die(esc_html__('You do not have permission to access this page.'));
    }

    $removed = null;
    if (isset($_POST['knokspack_database_remove_spam'])) {
        $posted = $_POST['knokspack_database_preview'] ?? '';
        $list = is_string($posted) ? wp_unslash($posted) : '';
        check_admin_referer('knokspack_spam_' . $list);
        if (($_POST['knokspack_database_confirm'] ?? '') === '1'
            && preg_match('/^\d+(?:,\d+){0,24}$/D', $list)) {
            $removed = knokspack_database_remove_spam(array_map('absint', explode(',', $list)));
        }
    }
    $preview = knokspack_database_spam_candidates();
    $preview_list = implode(',', $preview);
    $snapshot = knokspack_database_snapshot();
    $labels = [
        'revisions' => 'Post and page revisions',
        'trashed_posts' => 'Posts in trash',
        'trashed_pages' => 'Pages in trash',
        'spam_comments' => 'Spam comments',
        'trashed_comments' => 'Comments in trash',
        'autoloaded_options' => 'Autoloaded options',
        'autoloaded_bytes' => 'Autoloaded options size',
    ];
    ?>
    <div class="wrap">
      <h1>Knokspack Database Inventory</h1>
      <?php if (is_wp_error($snapshot)) : ?>
        <div class="notice notice-error"><p><?php echo esc_html($snapshot->get_error_message()); ?></p></div>
      <?php else : ?>
        <table class="widefat striped">
          <caption class="screen-reader-text">Current database inventory</caption>
          <tbody>
          <?php foreach ($labels as $key => $label) : ?>
            <tr>
              <th scope="row"><?php echo esc_html($label); ?></th>
              <td><?php echo esc_html($key === 'autoloaded_bytes' ? (size_format($snapshot[$key], 1) ?: '0 B') : number_format_i18n($snapshot[$key])); ?></td>
            </tr>
          <?php endforeach; ?>
          </tbody>
        </table>
      <?php endif; ?>
      <h2>Old spam comments</h2>
      <?php if ($removed !== null) : ?>
        <?php if ($removed['failed'] > 0) : ?>
          <div class="notice notice-warning"><p><?php echo esc_html(sprintf('%d spam comments deleted; %d could not be deleted.', $removed['deleted'], $removed['failed'])); ?></p></div>
        <?php else : ?>
          <div class="notice notice-info"><p><?php echo esc_html(sprintf('%d spam comments deleted.', $removed['deleted'])); ?></p></div>
        <?php endif; ?>
      <?php endif; ?>
      <p><?php echo esc_html(sprintf('This batch contains %d spam comments older than 30 days.', count($preview))); ?></p>
      <?php if ($preview) : ?>
        <form method="post">
          <?php wp_nonce_field('knokspack_spam_' . $preview_list); ?>
          <input type="hidden" name="knokspack_database_preview" value="<?php echo esc_attr($preview_list); ?>">
          <label><input type="checkbox" name="knokspack_database_confirm" value="1" required> Permanently delete the spam comments in this batch.</label>
          <?php submit_button('Delete confirmed spam batch', 'secondary', 'knokspack_database_remove_spam'); ?>
        </form>
      <?php endif; ?>
    </div>
    <?php
}
