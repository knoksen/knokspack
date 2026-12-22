#!/usr/bin/env node
// Offline diagnostic adapter for CLI consumers. No network, credentials or writes.
import { constants, statSync, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import {
    assessOperations, compareOperations, MAX_OPERATIONS_FILE_BYTES, parseOperationsFile,
} from '../services/operations.ts';

const usage = 'Usage: node --experimental-strip-types scripts/operations-report.mjs CURRENT.json [--baseline OLDER.json --same-source]';

function readSnapshot(file) {
    if (!statSync(file).isFile()) throw new Error('invalid file');
    const handle = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK || 0));
    try {
        const stat = fstatSync(handle);
        if (!stat.isFile() || stat.size > MAX_OPERATIONS_FILE_BYTES) throw new Error('invalid file');
        // Bound actual bytes too: do not trust the file's initial size if it changes.
        const buffer = Buffer.alloc(MAX_OPERATIONS_FILE_BYTES + 1);
        let size = 0;
        while (size < buffer.length) {
            const count = readSync(handle, buffer, size, buffer.length - size, null);
            if (count === 0) break;
            size += count;
        }
        if (size > MAX_OPERATIONS_FILE_BYTES) throw new Error('invalid file');
        return parseOperationsFile(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
    } finally {
        closeSync(handle);
    }
}

try {
    const args = process.argv.slice(2);
    const valid = args.length === 1 && !args[0].startsWith('-')
        || args.length === 4 && !args[0].startsWith('-') && args[1] === '--baseline'
            && !args[2].startsWith('-') && args[3] === '--same-source';
    if (!valid) {
        console.error(usage);
        process.exitCode = 2;
    } else {
        const current = readSnapshot(args[0]);
        const assessment = assessOperations(current);
        const comparison = args.length === 4 ? compareOperations(readSnapshot(args[2]), current) : null;
        console.log(JSON.stringify({
            schemaVersion: 1,
            kind: 'knokspack-operations-report',
            source: 'unverified-local-file',
            advisoryOnly: true,
            assessment,
            comparison,
        }, null, 2));
    }
} catch {
    // Do not echo arbitrary file paths, raw JSON, OS errors or input values.
    console.error('Unable to produce report. Check file format, size, and baseline chronology.');
    process.exitCode = 1;
}
