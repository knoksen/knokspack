<?php
/**
 * Knokspack performance diagnostics and local AI recommendations.
 */
defined('ABSPATH') || exit;

/**
 * Read a fixed cache directory only. A missing/inaccessible directory is unknown,
 * not an observed empty cache. A capped or interrupted scan is a lower bound.
 */
function knokspack_performance_cache_inventory(): array {
    $directory = WP_CONTENT_DIR . '/cache/knokspack';
    $files = $bytes = $scanned = 0;
    $complete = false;
    $state = 'unavailable';
    // Do not traverse a symlink at either cache path component.
    if (!is_link(dirname($directory)) && !is_link($directory) && is_dir($directory) && is_readable($directory)) {
        try {
            $iterator = new FilesystemIterator($directory);
            $state = 'observed';
            $complete = true;
            foreach ($iterator as $entry) {
                if (++$scanned > 10000) {
                    $complete = false;
                    break;
                }
                if (!$entry->isLink() && $entry->isFile() && $entry->getExtension() === 'html') {
                    $size = $entry->getSize();
                    if ($size === false || $size < 0 || $size > 9007199254740991 - $bytes) {
                        $complete = false;
                        continue;
                    }
                    ++$files;
                    $bytes += $size;
                }
            }
        } catch (RuntimeException $error) {
            $complete = false;
        }
    }
    return ['files' => $files, 'bytes' => $bytes, 'complete' => $complete, 'directory_state' => $state];
}

function knokspack_performance_snapshot(): array {
    $settings = wp_parse_args(
        (array) get_option('knokspack_performance_settings', []),
        Knokspack_Settings_Defaults::performance()
    );
    $flags = array_intersect_key($settings, array_flip(['enable_cache', 'enable_cdn', 'defer_js', 'enable_lazy_load']));
    $expiry = (int) $settings['cache_expiry'];
    return [
        'settings' => array_map('boolval', $flags),
        'knokspack_page_cache' => knokspack_performance_cache_inventory(),
        'page_cache_dropin_present' => is_file(WP_CONTENT_DIR . '/advanced-cache.php'),
        'external_object_cache_active' => (bool) wp_using_ext_object_cache(),
        'media_editor_supports_webp' => (bool) wp_image_editor_supports(['mime_type' => 'image/webp']),
        'performance_module_loaded' => class_exists('Knokspack_Performance', false),
        'wp_cache_constant_enabled' => defined('WP_CACHE') && (bool) WP_CACHE,
        'cdn_url_configured' => !empty($settings['cdn_url']),
        'cache_expiry_seconds' => $expiry >= 0 && $expiry <= 9007199254740991 ? $expiry : null,
    ];
}

function knokspack_performance_local_advice() {
    if (!function_exists('jh_local_ai_generate')) {
        return new WP_Error('knokspack_local_ai_unavailable', 'The Jarlhalla Local AI integration is unavailable.');
    }

    return jh_local_ai_generate('chat',
        "Review the WordPress performance snapshot below. Give three concise checks with verification steps. "
        . "Distinguish capabilities from enabled features. Do not claim optimizations were performed.\n"
        . wp_json_encode(knokspack_performance_snapshot())
    );
}

add_action('wp_abilities_api_categories_init', static function (): void {
    wp_register_ability_category('knokspack-performance', [
        'label' => 'Knokspack performance',
        'description' => 'Administrator diagnostics for WordPress performance.',
    ]);
});

add_action('wp_abilities_api_init', static function (): void {
    wp_register_ability('knokspack/performance-status', [
        'label' => 'Inspect WordPress performance',
        'description' => 'Report cache sizes, object caching and local optimization capabilities.',
        'category' => 'knokspack-performance',
        'permission_callback' => static fn (): bool => current_user_can('manage_options'),
        'execute_callback' => 'knokspack_performance_snapshot',
        'output_schema' => ['type' => 'object'],
        'meta' => ['annotations' => ['readonly' => true], 'show_in_rest' => false],
    ]);
});

add_action('admin_menu', static function (): void {
    add_management_page('Knokspack Performance AI', 'Knokspack Performance AI', 'manage_options',
        'knokspack-performance-ai', 'knokspack_performance_ai_screen');
});

function knokspack_performance_ai_screen(): void {
    if (!current_user_can('manage_options')) {
        wp_die(esc_html__('You do not have permission to access this page.'));
    }
    $result = null;
    if (isset($_POST['knokspack_performance_review'])) {
        check_admin_referer('knokspack_performance_review');
        $result = knokspack_performance_local_advice();
    }
    ?>
    <div class="wrap">
      <h1>Knokspack Performance AI</h1>
      <h2>Current diagnostics</h2>
      <pre><?php echo esc_html(wp_json_encode(knokspack_performance_snapshot(), JSON_PRETTY_PRINT)); ?></pre>
      <form method="post">
        <?php wp_nonce_field('knokspack_performance_review'); ?>
        <?php submit_button('Review with Jarlhalla AI', 'primary', 'knokspack_performance_review'); ?>
      </form>
      <?php if (is_wp_error($result)) : ?>
        <div class="notice notice-error"><p><?php echo esc_html($result->get_error_message()); ?></p></div>
      <?php elseif (is_string($result)) : ?>
        <h2>Local AI recommendations</h2>
        <p style="white-space:pre-wrap"><?php echo esc_html($result); ?></p>
      <?php endif; ?>
    </div>
    <?php
}
