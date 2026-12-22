# Automation Hub — bounded observation and manual handoff

The previous Integrations page's simulated Connect state is replaced by a
functional read-only surface. Both existing `#/integrations` and new
`#/automation` routes show the same page. No authentication scope is widened.

## WordPress scheduled workflows

Inside authenticated WordPress admin, Automation Hub reads the existing
administrator-only `GET /knokspack/v1/operations` endpoint. It projects the three
known plugin-owned scheduled hooks (signature scan, retention cleanup and
scheduled backup). Counts and status reflect the returned observation, not
example data. A failed read clears the previous snapshot. Expected opt-outs,
missing handlers, missing schedules, due timestamps and unexpected schedules
remain distinct. Neither an event timestamp nor a callback registration proves
execution.

The page does not run hooks, modify schedules, create posts, call AI, trigger
webhooks, or change any configuration.

## Local connector evidence

On a machine with an independently verified, authorized loopback listener or SSH
forward, run the manual collector from the reviewed source with Node 22+:

```sh
node --experimental-strip-types scripts/automation-evidence.mjs --n8n-port 12345 --gateway-port 12346 > automation-evidence.json
```

The example ports are placeholders; replace them with the **actual verified
local listener ports**, and omit either flag if its listener is not available.
Do not start a tunnel or relay solely from a suggested port number.

The collector accepts only numeric ports and two fixed target families:
n8n `GET /healthz` and Gateway `GET /health`. Destination is literal IPv4
loopback, no external URL, credentials, request body, proxy, redirect or
arbitrary path. It makes at most two sequential requests, each with a five-second
total deadline, and records headers-only HTTP response status, timing or
timeout/network error. It does not read or export response bodies or imply
successful authentication, health, workflow execution, or endpoint identity.
No actual deployment endpoint has been tested by the repository test suite.
Exit zero means that a report was generated, not that services are healthy.

Import the report under **External integration evidence**. The exact versioned
schema is validated, input is capped at 64 KiB, and unknown fields are refused.
The UI labels imported observations as unauthenticated and distinguishes
timestamps older than 15 minutes at display time or far in the future; this
display threshold is not an operational SLA. The file remains in memory, with
no upload or persistent storage. Clear evidence or navigate away to discard it.

## Command Center / Gateway / n8n handoff

**Export review JSON** creates a bounded advisory packet with
`kind: "knokspack-automation-review"`, `schemaVersion: 1`, `advisoryOnly: true`.
It keeps directly observed WordPress schedules and imported external
observations in separate, nullable fields (`wordpress`, `external`) with their
source labels and observation timestamps. It is a manual review format, not an
n8n importable workflow, authenticated integration, job request or release gate.
No site identity, token, report body, URL or executable command is included.
Keep reports internal and have the receiver verify provenance independently.

Live machine-to-machine synchronization requires separately approved
least-privilege identities, verified source URLs, authorization, retention and
a reviewed consumer. Notion stays the task authority; no task or content state
is changed by this feature.

## Checks and rollback

```sh
npm run test:automation
npm test -- --runInBand components/__tests__/AutomationHub.test.tsx
npm run build
```

The Node tests exercise validation, unknown fields, schedule projection, review
exports and actual synthetic loopback HTTP fixture servers (including redirect,
timeout, network error and CLI output). No real n8n/Gateway endpoint is contacted.
The UI tests verify live schedule projection, failure clearing, local imports and
offline behavior. Review CI, authenticated staging and rollback before rollout.
Revert the feature commit to restore previous routes/UI; no database or settings
migration is needed.
