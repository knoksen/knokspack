<?php

use PHPUnit\Framework\TestCase;

class RedirectsTest extends TestCase {
    private const HOST = 'jarlhalla.com';

    private function row(string $url, string $target, array $extra = []): array {
        return array_merge([
            'url' => $url, 'match_type' => 'url', 'action_type' => 'url', 'action_code' => 301,
            'action_data' => $target, 'regex' => 0, 'status' => 'enabled', 'last_count' => 3,
        ], $extra);
    }

    public function test_normalize_matches_redirection_defaults(): void {
        self::assertSame('/old-post/', knokspack_redirects_normalize('/Old-Post'));
        self::assertSame('/old-post/', knokspack_redirects_normalize('/old-post/?utm=x'));
        self::assertSame('/', knokspack_redirects_normalize('/'));
        self::assertSame('/blåbær/', knokspack_redirects_normalize('/bl%C3%A5b%C3%A6r'));
        self::assertNull(knokspack_redirects_normalize('relative'));
        self::assertNull(knokspack_redirects_normalize("/a%0Ab"));
    }

    public function test_target_must_be_local_or_same_host(): void {
        self::assertTrue(knokspack_redirects_valid_target('/new/', self::HOST));
        self::assertTrue(knokspack_redirects_valid_target('https://jarlhalla.com/new/', self::HOST));
        self::assertFalse(knokspack_redirects_valid_target('//evil.example/x', self::HOST));
        self::assertFalse(knokspack_redirects_valid_target('https://evil.example/x', self::HOST));
        self::assertFalse(knokspack_redirects_valid_target('javascript:alert(1)', self::HOST));
        self::assertFalse(knokspack_redirects_valid_target("/new\r\nX-Header: 1", self::HOST));
    }

    public function test_import_keeps_plain_rules_and_skips_the_rest(): void {
        $built = knokspack_redirects_build_from_redirection([
            $this->row('/a/', '/b/'),
            $this->row('/json/', '{"url":"/c/"}'),
            $this->row('/off/', '/x/', ['status' => 'disabled']),
            $this->row('/re/(.*)', '/x/', ['regex' => 1]),
            $this->row('/login/', '/x/', ['match_type' => 'login']),
            $this->row('/gone/', '', ['action_code' => 410, 'action_type' => 'error']),
            $this->row('/ext/', 'https://evil.example/'),
            $this->row('/A', '/dup/'),
        ], self::HOST);

        self::assertSame(['/a/', '/json/'], array_keys($built['rules']));
        self::assertSame('/c/', $built['rules']['/json/']['target']);
        self::assertSame(1, $built['skipped']['disabled']);
        self::assertSame(1, $built['skipped']['regex']);
        self::assertSame(2, $built['skipped']['unsupported']);
        self::assertSame(1, $built['skipped']['invalid']);
        self::assertSame(1, $built['skipped']['duplicate']);
    }

    public function test_chains_are_flattened_to_one_hop(): void {
        $built = knokspack_redirects_build_from_redirection([
            $this->row('/one/', '/two/'),
            $this->row('/two/', 'https://jarlhalla.com/three/'),
            $this->row('/three/', '/final/'),
        ], self::HOST);

        self::assertSame('/final/', $built['rules']['/one/']['target']);
        self::assertSame('/final/', $built['rules']['/two/']['target']);
        self::assertSame('/final/', $built['rules']['/three/']['target']);
    }

    public function test_loops_are_dropped(): void {
        $built = knokspack_redirects_build_from_redirection([
            $this->row('/x/', '/y/'),
            $this->row('/y/', '/x/'),
            $this->row('/self/', '/Self'),
            $this->row('/ok/', '/fine/'),
        ], self::HOST);

        self::assertSame(['/ok/'], array_keys($built['rules']));
        self::assertSame(3, $built['skipped']['loop']);
    }

    public function test_nginx_map_escapes_sources(): void {
        $map = knokspack_redirects_nginx_map(['/a.b/' => ['target' => '/c/', 'code' => 301, 'hits' => 0]]);
        self::assertStringContainsString('~^/a\.b/?$ /c/;', $map);
    }
}
