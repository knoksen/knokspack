<?php
/**
 * REST API for the admin dashboard: real numbers from this site.
 *
 * GET  knokspack/v1/overview  – stats, security, backups and recent activity
 * GET  knokspack/v1/analytics – recorded, consent-based aggregate traffic
 * POST knokspack/v1/scan      – run the malware-signature scan now
 * GET  knokspack/v1/operations – read-only operations snapshot
 * GET  knokspack/v1/performance – read-only performance configuration and cache inventory
 *
 * @package Knokspack
 */

if (!defined('ABSPATH')) {
    exit;
}

class Knokspack_REST {
    public function __construct() {
        add_action('rest_api_init', array($this, 'routes'));
    }

    public function routes() {
        register_rest_route('knokspack/v1', '/overview', array(
            'methods'             => 'GET',
            'callback'            => array($this, 'overview'),
            'permission_callback' => array($this, 'is_admin'),
        ));
        register_rest_route('knokspack/v1', '/analytics', array(
            'methods'             => 'GET',
            'callback'            => array($this, 'analytics'),
            'permission_callback' => array($this, 'is_admin'),
        ));
        register_rest_route('knokspack/v1', '/operations', array(
            'methods'             => 'GET',
            'callback'            => array($this, 'operations'),
            'permission_callback' => array($this, 'is_admin'),
        ));
        register_rest_route('knokspack/v1', '/performance', array(
            'methods'             => 'GET',
            'callback'            => array($this, 'performance'),
            'permission_callback' => array($this, 'is_admin'),
        ));
        register_rest_route('knokspack/v1', '/scan', array(
            'methods'             => 'POST',
            'callback'            => array($this, 'scan'),
            'permission_callback' => array($this, 'is_admin'),
        ));
    }

    public function is_admin() {
        return current_user_can('manage_options');
    }

    private function table_exists($table) {
        global $wpdb;
        return $wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $wpdb->esc_like($table))) === $table;
    }

    /**
     * Only aggregate recorded, consent-based page views. Database-local dates
     * match the existing created_at DEFAULT CURRENT_TIMESTAMP column.
     */
    private function analytics_daily($days) {
        global $wpdb;
        $table = $wpdb->prefix . 'knokspack_analytics';
        if (!$this->table_exists($table)) {
            return null;
        }
        $period = $wpdb->get_row($wpdb->prepare(
            'SELECT DATE_SUB(CURDATE(), INTERVAL %d DAY) AS period_start, NOW() AS period_end',
            $days - 1
        ), ARRAY_A);
        if (!is_array($period) || !empty($wpdb->last_error)) {
            return null;
        }
        $rows = $wpdb->get_results($wpdb->prepare(
            "SELECT DATE(created_at) AS day, COUNT(*) AS views,
                    COUNT(DISTINCT NULLIF(visitor_id, '')) AS visitor_days,
                    COUNT(NULLIF(visitor_id, '')) AS identified_views
             FROM {$table} WHERE created_at >= %s AND created_at <= %s
             GROUP BY DATE(created_at) ORDER BY day ASC",
            $period['period_start'], $period['period_end']
        ), ARRAY_A);
        if (!is_array($rows) || !empty($wpdb->last_error)) {
            return null;
        }
        $daily = array();
        $views = 0;
        $visitor_days = 0;
        $identified = 0;
        foreach ($rows as $row) {
            $count = (int) $row['views'];
            $with_id = (int) $row['identified_views'];
            $visitors = (int) $row['visitor_days'];
            $views += $count;
            $visitor_days += $visitors;
            $identified += $with_id;
            $daily[] = array(
                'date' => $row['day'],
                'views' => $count,
                'visitorDays' => $with_id > 0 ? $visitors : null,
            );
        }
        return array(
            'periodStart' => $period['period_start'],
            'periodEnd' => $period['period_end'],
            'views' => $views,
            'visitorDays' => $identified > 0 ? $visitor_days : null,
            'identifiedViews' => $identified,
            'daily' => $daily,
        );
    }

    public function analytics(WP_REST_Request $request) {
        global $wpdb;
        $raw = $request->get_param('days');
        $raw = $raw === null ? '30' : $raw;
        if ((!is_string($raw) && !is_int($raw)) || !in_array((string) $raw, array('7', '30', '90'), true)) {
            return new WP_Error('knokspack_analytics_period', __('Choose 7, 30 or 90 days.', 'knokspack'), array('status' => 400));
        }
        $days = (int) $raw;
        $data = $this->analytics_daily($days);
        $unavailable = new WP_Error('knokspack_analytics_unavailable', __('Recorded analytics are unavailable.', 'knokspack'), array('status' => 503));
        if ($data === null) {
            return $unavailable;
        }
        $table = $wpdb->prefix . 'knokspack_analytics';
        $start = $data['periodStart'];
        $end = $data['periodEnd'];
        // Group public content by post ID; do not return raw request URLs,
        // query strings, private post titles or individual visitor identifiers.
        $page_rows = $wpdb->get_results($wpdb->prepare(
            "SELECT page_id, COUNT(*) AS views FROM {$table}
             WHERE created_at >= %s AND created_at <= %s
             GROUP BY page_id ORDER BY views DESC, page_id ASC LIMIT 10",
            $start, $end
        ), ARRAY_A);
        if (!is_array($page_rows) || !empty($wpdb->last_error)) {
            return $unavailable;
        }
        $pages = array();
        foreach ($page_rows as $row) {
            $id = (int) $row['page_id'];
            $post = $id > 0 ? get_post($id) : null;
            $public = $post instanceof WP_Post && is_post_publicly_viewable($post) && $post->post_password === '';
            $label = $public ? trim(wp_strip_all_tags($post->post_title)) : __('Other recorded pages', 'knokspack');
            $pages[] = array('label' => $label !== '' ? $label : __('Untitled page', 'knokspack'), 'views' => (int) $row['views']);
        }

        // Aggregate the referring host only, never the full stored URL.
        $host = "LOWER(SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(referrer, '://', -1), '/', 1), '?', 1), '#', 1), '@', -1), ':', 1))";
        $bucket = "CASE WHEN referrer IS NULL OR referrer = '' THEN '(direct / unknown)'
                    WHEN LOWER(referrer) LIKE 'http://%%' OR LOWER(referrer) LIKE 'https://%%' THEN {$host}
                    ELSE '(other / unknown)' END";
        $ref_rows = $wpdb->get_results($wpdb->prepare(
            "SELECT {$bucket} AS domain, COUNT(*) AS views FROM {$table}
             WHERE created_at >= %s AND created_at <= %s
             GROUP BY domain ORDER BY views DESC, domain ASC LIMIT 10",
            $start, $end
        ), ARRAY_A);
        if (!is_array($ref_rows) || !empty($wpdb->last_error)) {
            return $unavailable;
        }
        $referrers = array();
        foreach ($ref_rows as $row) {
            $domain = (string) $row['domain'];
            if (!in_array($domain, array('(direct / unknown)', '(other / unknown)'), true)
                && (!preg_match('/^[a-z0-9.-]+$/D', $domain) || filter_var($domain, FILTER_VALIDATE_IP))) {
                $domain = '(other / unknown)';
            }
            $referrers[] = array('label' => $domain, 'views' => (int) $row['views']);
        }
        $settings = (array) get_option('knokspack_stats_settings', array());
        $data['schemaVersion'] = 1;
        $data['source'] = 'knokspack_analytics';
        $data['generatedAt'] = gmdate('c');
        $data['days'] = $days;
        $data['status'] = $data['views'] > 0 ? 'recorded' : 'no_records';
        $data['collectionConfigured'] = class_exists('Knokspack_Stats', false)
            && !empty($settings['enable_tracking']) && !empty($settings['track_page_views']);
        $data['topPages'] = $pages;
        $data['topReferrers'] = $referrers;
        $response = rest_ensure_response($data);
        $response->header('Cache-Control', 'private, no-store, max-age=0');
        return $response;
    }

    public function overview() {
        global $wpdb;
        $traffic = $this->analytics_daily(30);
        $views = $traffic === null ? null : $traffic['views'];
        $visitors = $traffic === null ? null : $traffic['visitorDays'];

        $blocked = 0;
        foreach ((array) get_option('knokspack_blocked_ips', array()) as $entry) {
            if (!empty($entry['expires']) && $entry['expires'] > time()) {
                $blocked++;
            }
        }

        // The configured module list is not proof that a module was loaded.
        $security = $GLOBALS['knokspack_security'] ?? null;
        $security_active = $security instanceof Knokspack_Security;
        $modules = knokspack_modules();
        // A partially upgraded install may still have the older security class.
        $security_flags = $security_active && is_callable(array($security, 'runtime_status'))
            ? $security->runtime_status()
            : array();

        $scan = (array) get_option('knokspack_last_scan_results', array());
        $scan_time = (int) get_option('knokspack_last_scan_time', 0);

        $backups = array();
        $history_available = false;
        $backups_table = $wpdb->prefix . 'knokspack_backups';
        if ($this->table_exists($backups_table)) {
            $backups = $wpdb->get_results("SELECT type, size, status, created_at FROM {$backups_table} ORDER BY created_at DESC, id DESC LIMIT 5", ARRAY_A);
            $history_available = is_array($backups) && empty($wpdb->last_error);
            if (!$history_available) {
                $backups = array();
            }
        }

        $activity = array();
        $log = $wpdb->prefix . 'knokspack_activity_log';
        if ($this->table_exists($log)) {
            $activity = $wpdb->get_results("SELECT action, details, created_at FROM {$log} ORDER BY id DESC LIMIT 10", ARRAY_A);
        }

        return array(
            'stats'    => array('views30' => $views, 'visitors30' => $visitors, 'visitorDays30' => $visitors, 'source' => 'knokspack_analytics'),
            'security' => array(
                'active' => $security_active,
                'moduleListed' => in_array('security', $modules, true),
                'fileReadable' => is_readable(KNOKSPACK_MODULES_DIR . 'security.php'),
                'classLoaded' => class_exists('Knokspack_Security', false),
                'firewallEnabled' => $security_flags['firewallEnabled'] ?? null,
                'bruteForceEnabled' => $security_flags['bruteForceEnabled'] ?? null,
                'activityLogEnabled' => $security_flags['activityLogEnabled'] ?? null,
                'blockedIps' => $blocked,
                'lastScan'   => $scan_time ? gmdate('c', $scan_time) : null,
                'malware'    => count((array) ($scan['malware'] ?? array())),
                'changed'    => count((array) ($scan['file_changes'] ?? array())),
            ),
            'backups'  => $backups,
            'backupHistoryAvailable' => $history_available,
            'activity' => array_map(function ($row) {
                $row['details'] = json_decode((string) $row['details'], true);
                return $row;
            }, $activity),
            'ai'       => array(
                'configured' => Knokspack_AI::is_configured(),
                'provider' => Knokspack_AI::settings()['provider'],
            ),
            'modules'  => $modules,
        );
    }

    public function operations() {
        $response = rest_ensure_response(Knokspack_Operations::snapshot());
        $response->header('Cache-Control', 'private, no-store, max-age=0');
        return $response;
    }

    public function performance() {
        if (!function_exists('knokspack_performance_snapshot')) {
            return new WP_Error('knokspack_performance_unavailable', __('Performance diagnostics are unavailable.', 'knokspack'), array('status' => 503));
        }
        $response = rest_ensure_response(array(
            'schemaVersion' => 1,
            'generatedAt' => gmdate('c'),
            'pluginVersion' => KNOKSPACK_VERSION,
        ) + knokspack_performance_snapshot());
        $response->header('Cache-Control', 'private, no-store, max-age=0');
        return $response;
    }

    public function scan() {
        $security = $GLOBALS['knokspack_security'] ?? null;
        if (!$security instanceof Knokspack_Security) {
            return new WP_Error('knokspack_scan', __('The security module is not active.', 'knokspack'), array('status' => 400));
        }
        if (function_exists('set_time_limit')) {
            @set_time_limit(120);
        }
        $results = $security->run_security_scan();
        return array(
            'time'    => gmdate('c'),
            'malware' => array_map(function ($m) {
                return str_replace(ABSPATH, '', $m['file']);
            }, (array) $results['malware']),
            'changed' => array_map(function ($f) {
                return str_replace(ABSPATH, '', $f);
            }, (array) $results['file_changes']),
        );
    }
}
