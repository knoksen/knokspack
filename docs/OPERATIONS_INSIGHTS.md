# Operations Insights — advisory workflow

The Operations Center's **Action center** derives a review queue from the existing administrator-only version 1 snapshot. It does not create jobs, contact AI providers, activate modules, modify settings or make release decisions.

- **Needs attention:** observed module inclusion/handler/schedule mismatch or missing registered subsystem instance.
- **Unknown:** an observation could not be verified; it is not counted as a confirmed failure.
- **Review:** a situation that requires context before deciding whether to change anything (including a due scheduled event, missing table in the inventory, or incomplete AI configuration).
- A completed backup database record is not evidence of archive integrity or a successful restore. No findings is not proof of health, privacy compliance or release readiness.

## Before / after

1. Export a baseline from Operations Center.
2. Perform only independently approved maintenance.
3. Refresh Operations Center, select the older JSON file and confirm both exports originated from the **same installation**.
4. Review condition/configuration differences alongside the source timestamps.

The 64 KiB file limit is enforced before browser reads and by the shared parser. Only schema version 1, exactly the known inventory IDs, bounded metadata and valid dates are accepted. Unknown fields are dropped; files are held only in the tab's memory. The baseline remains available while refreshing; no comparison appears on failed live reads. Clear it or leave the page to discard it. The export omits site identity, so the UI cannot authenticate the file or prove common origin. A normal next-run timestamp shift is omitted; a change between scheduled/due/missing states is shown.

## Offline Command Center adapter (not a deployed integration)

From a checked-out repository using Node 24:

```sh
node --experimental-strip-types scripts/operations-report.mjs current.json
node --experimental-strip-types scripts/operations-report.mjs current.json --baseline older.json --same-source
```

The caller must independently confirm same-installation provenance before passing `--same-source`. Stdout is a bounded JSON report containing `schemaVersion: 1`, `kind: "knokspack-operations-report"`, `source: "unverified-local-file"`, `advisoryOnly: true`, an assessment and optional comparison. Exit 0 indicates successful parsing/report generation, **not** healthy services or release authorization; 1 means input/report error, and 2 means invalid arguments. Errors use generic messages rather than paths, raw JSON or OS error details. No files are written, network calls made or credentials requested. Keep the reports internal because they contain operational metadata.

Live machine-to-machine access remains unimplemented and requires a separately reviewed identity, authorization, provenance and data policy. Do not turn an imported report into a trusted health or approval signal.

## Validation and rollback

```sh
npm run test:operations
npm test -- --runInBand components/__tests__/OperationsPage.test.tsx
npm run build
```

The no-dependency Node tests cover parsing, malformed/oversized files, invalid calendar dates, sorting, intentional opt-outs, unknowns, stable-ID comparisons, routine rescheduling and CLI error handling. UI tests cover filters, same-installation confirmation, invalid imports, clearing and failed refreshes. Run the complete CI suite before rollout. Revert the feature commit to remove the insights UI, pure functions and local CLI; no database migration, new REST endpoint, permissions change or stored settings are introduced.
