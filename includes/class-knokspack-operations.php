<?php
/**
 * Bounded, read-only operations snapshot for administrators.
 *
 * No remote probes, user data, arbitrary paths, database prefixes, credentials,
 * raw errors, settings writes, cleanup, backups or scan execution.
 *
 * @package Knokspack
 */
if (!defined('ABSPATH')) {
    exit;
}

final class Knokspack_Operations {
    private const MODULE_IDS = array(
        'security', 'ads', 'performance', 'performance-ai', 'database-inventory',
        'backup', 'stats', 'marketing', 'search', 'redirects', 'blocks', 'design', 'admin/stats-admin',
    );
    private const TABLE_IDS = array('activity_log', 'backups', 'analytics', 'analytics_events', 'analytics_daily');

    /** Actual inclusion is independent of the filtered module registry. */
    private static function module_inventory($registered) {
        $included = get_included_files();
        $rows = array();
        foreach (self::MODULE_IDS as $id) {
            $path = KNOKSPACK_MODULES_DIR . $id . '.php';
            $resolved = realpath($path);
            $rows[] = array(
                'id' => $id,
                'registered' => in_array($id, $registered, true),
                'readable' => is_file($path) && is_readable($path),
                'included' => $resolved !== false && in_array($resolved, $included, true),
            );
        }
        return $rows;
    }

    /** Table presence, not schema integrity. Null means lookup failed. */
    private static function table_inventory() {
        global $wpdb;
        $rows = array();
        $previous = $wpdb->suppress_errors(true);
        try {
            foreach (self::TABLE_IDS as $id) {
                $table = $wpdb->prefix . 'knokspack_' . $id;
                $found = $wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $wpdb->esc_like($table)));
                $rows[] = array(
                    'id' => $id,
                    'present' => $wpdb->last_error !== '' ? null : $found === $table,
                );
            }
        } finally {
            $wpdb->suppress_errors($previous);
        }
        return $rows;
    }

    /** No paths or SQL errors are included; database time is deliberately not labelled UTC. */
    private static function backup_record($tables) {
        global $wpdb;
        $known = false;
        foreach ($tables as $row) {
            if ($row['id'] === 'backups' && $row['present'] === true) {
                $known = true;
            }
        }
        if (!$known) {
            return array('recordStatus' => 'unknown', 'latestCompletedDbTime' => null);
        }
        $previous = $wpdb->suppress_errors(true);
        try {
            $value = $wpdb->get_var($wpdb->prepare(
                "SELECT created_at FROM {$wpdb->prefix}knokspack_backups WHERE status = %s ORDER BY created_at DESC LIMIT 1",
                'completed'
            ));
            if ($wpdb->last_error !== '') {
                return array('recordStatus' => 'unknown', 'latestCompletedDbTime' => null);
            }
            if ($value === null) {
                return array('recordStatus' => 'none', 'latestCompletedDbTime' => null);
            }
            if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/D', $value)) {
                return array('recordStatus' => 'unknown', 'latestCompletedDbTime' => null);
            }
            return array('recordStatus' => 'recorded', 'latestCompletedDbTime' => $value);
        } finally {
            $wpdb->suppress_errors($previous);
        }
    }

    /** Observe only these three plugin-owned schedules; never execute a hook. */
    private static function scheduled_jobs($registered, $backup_enabled) {
        $jobs = array(
            'knokspack_security_scan' => in_array('security', $registered, true),
            'knokspack_daily_cleanup' => in_array('stats', $registered, true),
            'knokspack_scheduled_backup' => $backup_enabled && in_array('backup', $registered, true),
        );
        $rows = array();
        foreach ($jobs as $hook => $expected) {
            $next = wp_next_scheduled($hook);
            $rows[] = array(
                'id' => $hook,
                'expected' => $expected,
                'handlerRegistered' => has_action($hook) !== false,
                'nextRunAt' => $next === false ? null : gmdate('c', (int) $next),
            );
        }
        return $rows;
    }

    public static function snapshot() {
        $registered = (array) knokspack_modules();
        $backup_settings = (array) get_option('knokspack_backup_settings', array());
        $stats_settings = (array) get_option('knokspack_stats_settings', array());
        $backup_enabled = !empty($backup_settings['schedule_enabled']);
        $tables = self::table_inventory();
        $provider = Knokspack_AI::settings()['provider'];
        return array(
            'schemaVersion' => 1,
            'generatedAt' => gmdate('c'),
            'pluginVersion' => KNOKSPACK_VERSION,
            'modules' => self::module_inventory($registered),
            'tables' => $tables,
            'jobs' => self::scheduled_jobs($registered, $backup_enabled),
            'cron' => array(
                'automaticSpawnDisabled' => defined('DISABLE_WP_CRON') && (bool) DISABLE_WP_CRON,
            ),
            'security' => array(
                'initialized' => ($GLOBALS['knokspack_security'] ?? null) instanceof Knokspack_Security,
            ),
            'backup' => array(
                'initialized' => ($GLOBALS['knokspack_backup'] ?? null) instanceof Knokspack_Backup,
                'scheduleEnabled' => $backup_enabled,
            ) + self::backup_record($tables),
            'analytics' => array('trackingConfigured' => !empty($stats_settings['enable_tracking'])),
            'ai' => array(
                'provider' => in_array($provider, array('openai', 'gemini', 'jarlhalla'), true) ? $provider : 'other',
                'configured' => Knokspack_AI::is_configured(),
            ),
        );
    }
}
