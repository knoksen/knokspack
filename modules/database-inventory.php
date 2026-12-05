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

add_action('admin_menu', static function (): void {
    add_management_page('Knokspack Database Inventory', 'Knokspack Database Inventory', 'manage_options',
        'knokspack-database-inventory', 'knokspack_database_inventory_screen');
});

function knokspack_database_inventory_screen(): void {
    if (!current_user_can('manage_options')) {
        wp_die(esc_html__('You do not have permission to access this page.'));
    }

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
    </div>
    <?php
}
