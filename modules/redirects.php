<?php
/**
 * Knokspack Redirects: simple 301/302/307/308 path redirects.
 *
 * Built to take over the plain URL redirects stored by the Redirection plugin
 * (no regex, no conditions). The module is passive until it is enabled in
 * Tools → Knokspack Redirects, and it never serves while Redirection is active,
 * so both can be installed side by side during the migration.
 */
defined('ABSPATH') || exit;

const KNOKSPACK_REDIRECTS_DB_VERSION = '1';
const KNOKSPACK_REDIRECTS_MAX_HOPS = 5;

function knokspack_redirects_table(): string {
    global $wpdb;
    return $wpdb->prefix . 'knokspack_redirects';
}

/**
 * Normalise a request path the way Redirection does by default:
 * decoded, lower case, query string ignored, one trailing slash.
 */
function knokspack_redirects_normalize(string $url): ?string {
    $path = parse_url($url, PHP_URL_PATH);
    if (!is_string($path) || $path === '' || $path[0] !== '/') {
        return null;
    }
    $path = rawurldecode($path);
    if (preg_match('/[\x00-\x1F\x7F]/', $path)) {
        return null;
    }
    $path = '/' . trim(strtolower($path), '/');
    return $path === '/' ? '/' : $path . '/';
}

/** A target is either a local path or an absolute http(s) URL on an allowed host. */
function knokspack_redirects_valid_target(string $target, string $home_host): bool {
    if ($target === '' || preg_match('/[\x00-\x1F\x7F\s]/', $target)) {
        return false;
    }
    if ($target[0] === '/') {
        return strpos($target, '//') !== 0;
    }
    $parts = parse_url($target);
    return is_array($parts)
        && in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true)
        && strtolower($parts['host'] ?? '') === strtolower($home_host);
}

/**
 * Turn Redirection rows into Knokspack rules.
 * Only plain, enabled URL→URL redirects are taken; chains are flattened to their
 * final target, and loops or self-redirects are skipped.
 *
 * @param array<int,array<string,mixed>> $rows Rows from {prefix}redirection_items.
 * @return array{rules: array<string,array{target:string,code:int,hits:int}>, skipped: array<string,int>}
 */
function knokspack_redirects_build_from_redirection(array $rows, string $home_host): array {
    $skipped = ['disabled' => 0, 'regex' => 0, 'unsupported' => 0, 'invalid' => 0, 'loop' => 0, 'duplicate' => 0];
    $rules = [];

    foreach ($rows as $row) {
        if ((string) ($row['status'] ?? 'enabled') !== 'enabled') { $skipped['disabled']++; continue; }
        if (!empty($row['regex'])) { $skipped['regex']++; continue; }
        $code = (int) ($row['action_code'] ?? 0);
        if (($row['match_type'] ?? '') !== 'url' || ($row['action_type'] ?? '') !== 'url'
            || !in_array($code, [301, 302, 307, 308], true)) {
            $skipped['unsupported']++;
            continue;
        }
        $data = $row['action_data'] ?? '';
        $decoded = is_string($data) ? json_decode($data, true) : null;
        $target = is_array($decoded) ? (string) ($decoded['url'] ?? '') : (string) $data;
        $target = trim($target);
        $source = knokspack_redirects_normalize((string) ($row['url'] ?? ''));
        if ($source === null || !knokspack_redirects_valid_target($target, $home_host)) {
            $skipped['invalid']++;
            continue;
        }
        if (isset($rules[$source])) { $skipped['duplicate']++; continue; }
        $rules[$source] = ['target' => $target, 'code' => $code, 'hits' => (int) ($row['last_count'] ?? 0)];
    }

    // Flatten chains so every visitor gets one hop. Resolve against a fixed
    // snapshot so that dropping one loop member does not hide the others.
    $original = $rules;
    foreach ($original as $source => $rule) {
        $seen = [$source => true];
        $target = $rule['target'];
        for ($hop = 0; $hop < KNOKSPACK_REDIRECTS_MAX_HOPS; $hop++) {
            $next_key = knokspack_redirects_local_key($target, $home_host);
            if ($next_key === null || !isset($original[$next_key])) {
                break;
            }
            if (isset($seen[$next_key])) {
                $target = null;
                break;
            }
            $seen[$next_key] = true;
            $target = $original[$next_key]['target'];
        }
        if ($target === null || knokspack_redirects_local_key($target, $home_host) === $source) {
            unset($rules[$source]);
            $skipped['loop']++;
            continue;
        }
        $rules[$source]['target'] = $target;
    }

    return ['rules' => $rules, 'skipped' => $skipped];
}

function knokspack_redirects_local_key(string $target, string $home_host): ?string {
    if ($target !== '' && $target[0] === '/') {
        return knokspack_redirects_normalize($target);
    }
    $host = parse_url($target, PHP_URL_HOST);
    return is_string($host) && strtolower($host) === strtolower($home_host)
        ? knokspack_redirects_normalize($target)
        : null;
}

/** Nginx `map` lines, for moving the rules to the web server later. */
function knokspack_redirects_nginx_map(array $rules): string {
    $out = "# Knokspack redirects — generated " . gmdate('c') . "\n";
    foreach ($rules as $source => $rule) {
        $out .= '    ~^' . preg_quote(rtrim($source, '/'), '#') . '/?$ ' . $rule['target'] . ";\n";
    }
    return $out;
}

/* ---------------------------------------------------------------- WordPress */

function knokspack_redirects_enabled(): bool {
    return (bool) get_option('knokspack_redirects_enabled', false) && !defined('REDIRECTION_VERSION');
}

function knokspack_redirects_install(): void {
    global $wpdb;
    if (get_option('knokspack_redirects_db_version') === KNOKSPACK_REDIRECTS_DB_VERSION) {
        return;
    }
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    $table = knokspack_redirects_table();
    dbDelta("CREATE TABLE {$table} (
        id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
        source varchar(191) NOT NULL,
        target text NOT NULL,
        code smallint(3) unsigned NOT NULL DEFAULT 301,
        hits bigint(20) unsigned NOT NULL DEFAULT 0,
        last_hit datetime NULL DEFAULT NULL,
        created datetime NOT NULL,
        PRIMARY KEY  (id),
        UNIQUE KEY source (source)
    ) {$wpdb->get_charset_collate()};");
    update_option('knokspack_redirects_db_version', KNOKSPACK_REDIRECTS_DB_VERSION, false);
}

add_action('parse_request', static function (): void {
    if (!knokspack_redirects_enabled() || is_admin() || wp_doing_ajax() || wp_doing_cron()
        || (defined('REST_REQUEST') && REST_REQUEST)
        || !in_array($_SERVER['REQUEST_METHOD'] ?? '', ['GET', 'HEAD'], true)) {
        return;
    }
    $source = knokspack_redirects_normalize((string) ($_SERVER['REQUEST_URI'] ?? ''));
    if ($source === null || $source === '/' || strlen($source) > 191) {
        return;
    }
    global $wpdb;
    $table = knokspack_redirects_table();
    $row = $wpdb->get_row($wpdb->prepare("SELECT id, target, code FROM {$table} WHERE source = %s", $source));
    if (!$row) {
        return;
    }
    $target = wp_validate_redirect((string) $row->target, '');
    if ($target === '') {
        return;
    }
    $wpdb->query($wpdb->prepare("UPDATE {$table} SET hits = hits + 1, last_hit = %s WHERE id = %d",
        current_time('mysql', true), (int) $row->id));
    header('X-Redirect-By: Knokspack');
    wp_redirect($target, (int) $row->code, 'Knokspack');
    exit;
}, 1);

add_action('admin_init', 'knokspack_redirects_install');

add_action('admin_menu', static function (): void {
    add_management_page('Knokspack Redirects', 'Knokspack Redirects', 'manage_options',
        'knokspack-redirects', 'knokspack_redirects_screen');
});

add_action('admin_post_knokspack_redirects', static function (): void {
    if (!current_user_can('manage_options')) {
        wp_die(esc_html__('You do not have permission to do this.'), 403);
    }
    check_admin_referer('knokspack_redirects');
    global $wpdb;
    $table = knokspack_redirects_table();
    $op = sanitize_key($_POST['op'] ?? '');
    $notice = 'none';
    $home_host = (string) wp_parse_url(home_url(), PHP_URL_HOST);

    if ($op === 'import') {
        $source_table = $wpdb->prefix . 'redirection_items';
        if ($wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $source_table)) !== $source_table) {
            $notice = 'no-source';
        } else {
            $rows = $wpdb->get_results("SELECT url, match_type, action_type, action_code, action_data, regex, status, last_count FROM {$source_table}", ARRAY_A);
            $built = knokspack_redirects_build_from_redirection($rows ?: [], $home_host);
            $added = 0;
            $now = current_time('mysql', true);
            foreach ($built['rules'] as $source => $rule) {
                if (strlen($source) > 191) { continue; }
                $added += (int) $wpdb->query($wpdb->prepare(
                    "INSERT IGNORE INTO {$table} (source, target, code, hits, created) VALUES (%s, %s, %d, %d, %s)",
                    $source, $rule['target'], $rule['code'], $rule['hits'], $now));
            }
            update_option('knokspack_redirects_last_import', [
                'time' => $now, 'read' => count($rows ?: []), 'added' => $added, 'skipped' => $built['skipped'],
            ], false);
            $notice = 'imported';
        }
    } elseif ($op === 'add') {
        $source = knokspack_redirects_normalize(wp_unslash((string) ($_POST['source'] ?? '')));
        $target = trim(wp_unslash((string) ($_POST['target'] ?? '')));
        $code = (int) ($_POST['code'] ?? 301);
        if ($source === null || $source === '/' || strlen($source) > 191
            || !knokspack_redirects_valid_target($target, $home_host)
            || !in_array($code, [301, 302, 307, 308], true)
            || knokspack_redirects_local_key($target, $home_host) === $source) {
            $notice = 'invalid';
        } else {
            $wpdb->replace($table, ['source' => $source, 'target' => $target, 'code' => $code,
                'created' => current_time('mysql', true)], ['%s', '%s', '%d', '%s']);
            $notice = 'added';
        }
    } elseif ($op === 'delete') {
        $wpdb->delete($table, ['id' => absint($_POST['id'] ?? 0)], ['%d']);
        $notice = 'deleted';
    } elseif ($op === 'toggle') {
        update_option('knokspack_redirects_enabled', !get_option('knokspack_redirects_enabled', false), false);
        $notice = 'toggled';
    } elseif ($op === 'export') {
        $rules = [];
        foreach ($wpdb->get_results("SELECT source, target, code, hits FROM {$table} ORDER BY source", ARRAY_A) ?: [] as $r) {
            $rules[$r['source']] = ['target' => $r['target'], 'code' => (int) $r['code'], 'hits' => (int) $r['hits']];
        }
        $format = ($_POST['format'] ?? 'csv') === 'nginx' ? 'nginx' : 'csv';
        nocache_headers();
        header('Content-Type: text/plain; charset=utf-8');
        header('Content-Disposition: attachment; filename="knokspack-redirects.' . ($format === 'nginx' ? 'conf' : 'csv') . '"');
        if ($format === 'nginx') {
            echo knokspack_redirects_nginx_map($rules);
        } else {
            $fh = fopen('php://output', 'w');
            fputcsv($fh, ['source', 'target', 'code', 'hits']);
            foreach ($rules as $s => $r) { fputcsv($fh, [$s, $r['target'], $r['code'], $r['hits']]); }
            fclose($fh);
        }
        exit;
    }

    wp_safe_redirect(add_query_arg('kp_notice', $notice, admin_url('tools.php?page=knokspack-redirects')));
    exit;
});

function knokspack_redirects_screen(): void {
    if (!current_user_can('manage_options')) {
        wp_die(esc_html__('You do not have permission to access this page.'));
    }
    global $wpdb;
    $table = knokspack_redirects_table();
    $count = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$table}");
    $rows = $wpdb->get_results("SELECT id, source, target, code, hits, last_hit FROM {$table} ORDER BY hits DESC LIMIT 100");
    $enabled = (bool) get_option('knokspack_redirects_enabled', false);
    $last = get_option('knokspack_redirects_last_import');
    $notices = [
        'imported' => 'Import ferdig.', 'added' => 'Redirect lagret.', 'deleted' => 'Redirect slettet.',
        'toggled' => 'Status endret.', 'invalid' => 'Ugyldig kilde eller mål.',
        'no-source' => 'Fant ingen Redirection-tabell å importere fra.',
    ];
    $notice = sanitize_key($_GET['kp_notice'] ?? '');
    $form = static function (string $op, string $label, array $fields = [], string $class = 'button') {
        echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '" style="display:inline">';
        wp_nonce_field('knokspack_redirects');
        echo '<input type="hidden" name="action" value="knokspack_redirects"><input type="hidden" name="op" value="' . esc_attr($op) . '">';
        foreach ($fields as $k => $v) { echo '<input type="hidden" name="' . esc_attr($k) . '" value="' . esc_attr($v) . '">'; }
        submit_button($label, $class, 'submit', false);
        echo '</form> ';
    };
    ?>
    <div class="wrap">
      <h1>Knokspack Redirects</h1>
      <?php if (isset($notices[$notice])) : ?><div class="notice notice-info"><p><?php echo esc_html($notices[$notice]); ?></p></div><?php endif; ?>
      <?php if (defined('REDIRECTION_VERSION')) : ?>
        <div class="notice notice-warning"><p>Redirection er aktiv. Knokspack serverer ingen redirects før Redirection er deaktivert.</p></div>
      <?php endif; ?>
      <p><strong>Status:</strong> <?php echo $enabled ? 'På' : 'Av'; ?> · <strong>Regler:</strong> <?php echo (int) $count; ?></p>
      <p>
        <?php $form('toggle', $enabled ? 'Slå av' : 'Slå på', [], $enabled ? 'button' : 'button-primary'); ?>
        <?php $form('import', 'Importer fra Redirection'); ?>
        <?php $form('export', 'Eksporter CSV', ['format' => 'csv']); ?>
        <?php $form('export', 'Eksporter nginx-map', ['format' => 'nginx']); ?>
      </p>
      <?php if (is_array($last)) : ?>
        <p>Siste import <?php echo esc_html($last['time']); ?>: leste <?php echo (int) $last['read']; ?>, la til <?php echo (int) $last['added']; ?>.
          Hoppet over: <?php echo esc_html(wp_json_encode($last['skipped'])); ?></p>
      <?php endif; ?>
      <h2>Legg til</h2>
      <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
        <?php wp_nonce_field('knokspack_redirects'); ?>
        <input type="hidden" name="action" value="knokspack_redirects"><input type="hidden" name="op" value="add">
        <label>Fra <input name="source" placeholder="/gammel-adresse/" required></label>
        <label>Til <input name="target" placeholder="/ny-adresse/" class="regular-text" required></label>
        <label>Kode <select name="code"><option>301</option><option>302</option><option>307</option><option>308</option></select></label>
        <?php submit_button('Lagre', 'secondary', 'submit', false); ?>
      </form>
      <h2>Mest brukte (topp 100)</h2>
      <table class="widefat striped">
        <thead><tr><th>Fra</th><th>Til</th><th>Kode</th><th>Treff</th><th>Sist brukt</th><th></th></tr></thead>
        <tbody>
        <?php foreach ($rows ?: [] as $r) : ?>
          <tr><td><code><?php echo esc_html($r->source); ?></code></td><td><code><?php echo esc_html($r->target); ?></code></td>
            <td><?php echo (int) $r->code; ?></td><td><?php echo (int) $r->hits; ?></td><td><?php echo esc_html($r->last_hit ?: '–'); ?></td>
            <td><?php $form('delete', 'Slett', ['id' => (string) $r->id], 'link-delete'); ?></td></tr>
        <?php endforeach; ?>
        </tbody>
      </table>
    </div>
    <?php
}
