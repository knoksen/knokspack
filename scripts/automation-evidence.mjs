#!/usr/bin/env node
/**
 * Manual loopback connectivity collector. No environment proxies, redirects,
 * arbitrary URLs, authentication, response bodies, or workflow execution.
 */
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { parseAutomationEvidence } from '../services/automation.ts';

const paths = Object.freeze({ n8n: '/healthz', gateway: '/health' });
const DEADLINE_MS = 5000;

export function parseCollectorArgs(args) {
    if (![2, 4].includes(args.length)) throw new Error('invalid arguments');
    const targets = [];
    for (let i = 0; i < args.length; i += 2) {
        const flag = args[i];
        const connector = flag === '--n8n-port' ? 'n8n' : flag === '--gateway-port' ? 'gateway' : null;
        const raw = args[i + 1];
        if (!connector || !/^\d{1,5}$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535
            || targets.some(t => t.connector === connector)) throw new Error('invalid arguments');
        targets.push({ connector, port: Number(raw) });
    }
    return targets;
}

export async function observeConnector(target, { deadlineMs = DEADLINE_MS } = {}) {
    const { connector, port } = target;
    if (!Object.hasOwn(paths, connector) || !Number.isInteger(port) || port < 1 || port > 65535
        || !Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > DEADLINE_MS) throw new Error('invalid target');
    const start = performance.now();
    return new Promise(resolve => {
        let done = false;
        let request;
        let timer;
        const finish = (status, httpStatus = null) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve({
                connector, scope: 'loopback-http',
                checkedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
                elapsedMs: Math.max(0, Math.round(performance.now() - start)), status, httpStatus,
            });
            request?.destroy();
        };
        timer = setTimeout(() => finish('timeout'), deadlineMs);
        try {
            request = http.request({
                hostname: '127.0.0.1', port, path: paths[connector], method: 'GET', agent: false,
                headers: { Accept: 'application/json', Connection: 'close' },
            }, response => {
                // Header-level HTTP evidence only. Do not read or export response bodies.
                response.on('error', () => {});
                finish('http_response', response.statusCode);
                response.destroy();
            });
            request.on('error', () => finish('network_error'));
            request.on('upgrade', (_response, socket) => { socket.destroy(); finish('network_error'); });
            request.end();
        } catch { finish('network_error'); }
    });
}

export async function collectEvidence(targets, options) {
    if (!Array.isArray(targets) || targets.length < 1 || targets.length > 2
        || new Set(targets.map(t => t?.connector)).size !== targets.length
        || targets.some(t => !t || !Object.hasOwn(paths, t.connector) || !Number.isInteger(t.port) || t.port < 1 || t.port > 65535)) {
        throw new Error('invalid targets');
    }
    const observations = [];
    // At most 2 fixed, user-selected observations, sequentially.
    for (const target of targets) observations.push(await observeConnector(target, options));
    return parseAutomationEvidence({ schemaVersion: 1, kind: 'knokspack-automation-evidence', advisoryOnly: true, observations });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const targets = parseCollectorArgs(process.argv.slice(2));
        console.log(JSON.stringify(await collectEvidence(targets), null, 2));
    } catch {
        console.error('Usage: node --experimental-strip-types scripts/automation-evidence.mjs [--n8n-port PORT] [--gateway-port PORT] (at least one; verified loopback listener only).');
        process.exitCode = 2;
    }
}
