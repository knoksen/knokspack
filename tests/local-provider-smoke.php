<?php
// Standalone CLI fixture. No WordPress installation or network required.
if (PHP_SAPI !== 'cli' || defined('ABSPATH')) {
    exit(1);
}
define('ABSPATH', __DIR__);
function add_action(...$args) {}
function __($message, $domain) { return $message; }
function wp_parse_args($args, $defaults) { return $args + $defaults; }
function get_option($name, $default) { return ['provider' => 'jarlhalla', 'api_key' => 'ignored']; }
function current_user_can($cap) { return $GLOBALS['admin']; }
function is_wp_error($value) { return $value instanceof WP_Error; }
if (!function_exists('mb_strlen')) {
    function mb_strlen($text) { return strlen($text); }
}
class WP_Error {
    public $code;
    public function __construct($code) { $this->code = $code; }
}
class WP_REST_Request {
    public $search = false;
    public function get_param($key) { return $key === 'prompt' ? ' hello ' : $this->search; }
}
function verify_local($ok) {
    if (!$ok) { throw new RuntimeException('Local provider check failed'); }
}
require dirname(__DIR__) . '/includes/class-knokspack-ai.php';
$ai = new Knokspack_AI();
$request = new WP_REST_Request();
verify_local(!$ai::is_configured());
verify_local($ai->generate($request)->code === 'knokspack_ai_setup');
if (!$ai::is_configured()) {
    function jh_local_ai_generate($mode, $prompt) {
        verify_local($mode === 'chat' && $prompt === 'hello');
        ++$GLOBALS['calls'];
        return $GLOBALS['reply'];
    }
}
$calls = 0;
$admin = false;
verify_local($ai->generate($request)->code === 'knokspack_local_denied');
$admin = true;
$request->search = true;
verify_local($ai->generate($request)->code === 'knokspack_local_search');
$request->search = false;
verify_local($ai->image($request)->code === 'knokspack_ai_image');
verify_local($calls === 0);
foreach ([' ', new WP_Error('private'), []] as $reply) {
    verify_local($ai->generate($request)->code === 'knokspack_local_failed');
}
$reply = 'OK';
verify_local($ai->generate($request) === ['text' => 'OK'] && $calls === 4);
echo "PASS\n";
