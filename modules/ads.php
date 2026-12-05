<?php
/**
 * Knokspack management of ads.txt and app-ads.txt.
 */
defined('ABSPATH') || exit;

function knokspack_ads_routes(): array {
    return [
        '/ads.txt' => ['knokspack_ads_txt', 'adstxt_post', 'adstxt'],
        '/app-ads.txt' => ['knokspack_app_ads_txt', 'app_adstxt_post', 'app-adstxt'],
    ];
}

function knokspack_ads_content(array $route): ?string {
    [$option, $legacy_option, $legacy_type] = $route;
    $content = get_option($option, null);
    if (is_string($content)) {
        return $content;
    }

    $post = get_post((int) get_option($legacy_option, 0) ?: -1);
    if ($post && $post->post_type === $legacy_type && $post->post_status === 'publish') {
        return $post->post_content;
    }

    return null;
}

add_action('parse_request', static function (): void {
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    if (defined('ADS_TXT_MANAGER_VERSION') || is_multisite() || !in_array($method, ['GET', 'HEAD'], true)) {
        return;
    }
    $path = wp_parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH);
    $routes = knokspack_ads_routes();
    if (!is_string($path) || !isset($routes[$path]) || is_file(ABSPATH . basename($path))) {
        return;
    }

    $content = knokspack_ads_content($routes[$path]);
    if ($content === null || trim($content) === '') {
        return;
    }

    status_header(200);
    header('Content-Type: text/plain; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: max-age=300');
    if ($method === 'GET') {
        echo $content;
    }
    exit;
});

add_action('admin_init', static function (): void {
    foreach (knokspack_ads_routes() as $path => [$option]) {
        register_setting('knokspack_ads', $option, [
            'type' => 'string',
            'sanitize_callback' => static function ($value) use ($option, $path) {
                if (is_multisite() || is_file(ABSPATH . basename($path))) {
                    return get_option($option, '');
                }
                if (!is_string($value) || strlen($value) > 65536 || !seems_utf8($value)
                    || preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', $value)) {
                    add_settings_error($option, 'invalid_ads_text', 'Use plain UTF-8 text, up to 64 KiB.');
                    return get_option($option, '');
                }
                return str_replace(["\r\n", "\r"], "\n", $value);
            },
        ]);
    }
});

add_action('admin_menu', static function (): void {
    if (!is_multisite()) {
        add_options_page('Knokspack Ads Files', 'Knokspack Ads Files', 'manage_options',
            'knokspack-ads', 'knokspack_ads_screen');
    }
});

function knokspack_ads_screen(): void {
    if (!current_user_can('manage_options') || is_multisite()) {
        wp_die(esc_html__('You do not have permission to access this page.'));
    }
    ?>
    <div class="wrap">
      <h1>Knokspack Ads Files</h1>
      <?php settings_errors(); ?>
      <?php if (defined('ADS_TXT_MANAGER_VERSION')) : ?>
        <p>Ads.txt Manager is active. Knokspack will serve the WordPress-managed files once it is deactivated.</p>
      <?php endif; ?>
      <form method="post" action="options.php">
        <?php settings_fields('knokspack_ads'); ?>
        <?php foreach (knokspack_ads_routes() as $path => $route) : ?>
          <h2><label for="<?php echo esc_attr($route[0]); ?>"><?php echo esc_html($path); ?></label></h2>
          <?php if (is_file(ABSPATH . basename($path))) : ?>
            <p>Served from the site's document root.</p>
          <?php else : ?>
            <textarea class="large-text code" rows="8" id="<?php echo esc_attr($route[0]); ?>" name="<?php echo esc_attr($route[0]); ?>"><?php echo esc_textarea(knokspack_ads_content($route) ?? ''); ?></textarea>
          <?php endif; ?>
        <?php endforeach; ?>
        <?php submit_button(); ?>
      </form>
    </div>
    <?php
}
