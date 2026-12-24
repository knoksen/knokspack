<?php
/** Isolated cache inventory fixture; no WordPress installation or network. */
$root = sys_get_temp_dir() . '/knokspack-perf-' . bin2hex(random_bytes(8));
if (!mkdir($root, 0700)) { throw new RuntimeException('Fixture setup failed'); }
define('ABSPATH', $root . '/');
define('WP_CONTENT_DIR', $root);
define('WP_CACHE', true);

function add_action($hook, $callback) {}
function get_option($name, $default = false) { return $GLOBALS['fixture_options'] ?? $default; }
function wp_parse_args($args, $defaults = []) { return array_merge($defaults, $args); }
function wp_using_ext_object_cache() { return true; }
function wp_image_editor_supports($args) { return false; }
class Knokspack_Settings_Defaults {
    public static function performance() {
        return ['enable_cache' => false, 'enable_cdn' => false, 'defer_js' => false, 'enable_lazy_load' => true, 'cdn_url' => '', 'cache_expiry' => 3600];
    }
}
require dirname(__DIR__, 2) . '/modules/performance-ai.php';

function check($condition, $message) {
    if (!$condition) { throw new RuntimeException($message); }
}
function remove_fixture($root) {
    if (is_link($root) || !is_dir($root)) { unlink($root); return; }
    foreach (new FilesystemIterator($root) as $entry) { remove_fixture($entry->getPathname()); }
    rmdir($root);
}
try {
    $absent = knokspack_performance_cache_inventory();
    check($absent === ['files' => 0, 'bytes' => 0, 'complete' => false, 'directory_state' => 'unavailable'], 'Missing cache must be unknown');
    $directory = $root . '/cache/knokspack';
    mkdir($directory, 0700, true);
    $empty = knokspack_performance_cache_inventory();
    check($empty === ['files' => 0, 'bytes' => 0, 'complete' => true, 'directory_state' => 'observed'], 'Observed empty cache must be distinct');
    file_put_contents($directory . '/a.html', 'abc');
    file_put_contents($directory . '/b.html', '12345');
    file_put_contents($directory . '/ignored.txt', 'private-fixture');
    mkdir($directory . '/nested');
    file_put_contents($directory . '/nested/nested.html', 'not counted');
    if (function_exists('symlink')) { @symlink($directory . '/a.html', $directory . '/link.html'); }
    $inventory = knokspack_performance_cache_inventory();
    check($inventory === ['files' => 2, 'bytes' => 8, 'complete' => true, 'directory_state' => 'observed'], 'Only non-link direct HTML files are counted');
    $GLOBALS['fixture_options'] = ['enable_cache' => true, 'enable_cdn' => true, 'cdn_url' => 'https://fixture-private.invalid', 'cache_expiry' => 1800, 'secret' => 'fixture-secret'];
    file_put_contents($root . '/advanced-cache.php', 'fixture');
    $snapshot = knokspack_performance_snapshot();
    check($snapshot['settings']['enable_cache'] === true && $snapshot['cdn_url_configured'] === true, 'Configuration flags');
    check($snapshot['wp_cache_constant_enabled'] && $snapshot['page_cache_dropin_present'] && $snapshot['external_object_cache_active'], 'Separate cache signals');
    check(!$snapshot['media_editor_supports_webp'] && !$snapshot['performance_module_loaded'], 'Capability and module signals');
    check($snapshot['cache_expiry_seconds'] === 1800, 'Cache lifetime');
    check(strpos(json_encode($snapshot), 'fixture-private') === false && strpos(json_encode($snapshot), 'fixture-secret') === false, 'No URLs or private arbitrary fields');
    // Cap is on all entries, not only HTML files.
    for ($i = 0; $i < 10001; ++$i) { touch($directory . '/cap-' . $i . '.txt'); }
    check(knokspack_performance_cache_inventory()['complete'] === false, 'Oversized directory must be partial');
    if (function_exists('symlink')) {
        $other = $root . '/other-cache';
        mkdir($other);
        rename($directory, $root . '/saved-cache');
        if (@symlink($other, $directory)) {
            check(knokspack_performance_cache_inventory()['directory_state'] === 'unavailable', 'Refuse cache symlink');
        }
    }
    echo "Performance snapshot fixture passed\n";
} finally {
    remove_fixture($root);
}
