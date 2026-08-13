# BrokerPro SA

BrokerPro SA is a standalone, white-labelled external broker workspace prototype for South African insurance brokerages. It provides local workflows for clients, policies, quotes, FNOL claims, documents, actions, communication drafts and notifications, a separate platform control centre, a neutral submission exchange with reconciliation controls, and a Phase 5 controlled-pilot security foundation.

This is an internal functional prototype. It uses synthetic or empty data only. It is not production-ready, POPIA-certified, or suitable for real broker or policyholder data.

## Run locally

Prerequisites: Node.js 20 or newer.

```text
npm install
npm run dev
```

Configure these values before starting a fresh environment:

```text
BROKERPRO_PLATFORM_PASSWORD=<long unique secret>
BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD=<long unique initial administrator password>
```

Open the local URL printed by the server. No external API key is required.

Prototype accounts:

- Brokerage administrator: `STF-01` / the value configured in `BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD` on first sign-in
- Platform operator: `platform@brokerpro.local` / the value configured in `BROKERPRO_PLATFORM_PASSWORD`

Set both credentials through local environment variables or Railway secrets. There are no repository password fallbacks. The first successful STF-01 sign-in stores only a scrypt password hash. Existing prototype plaintext credentials are migrated to hashes when the database is loaded.

## Validate the project

```text
npm run lint
npm test
npm run build
```

The 36-gate test suite covers the Phase 2 workflows, Phase 3 control plane, Phase 4 durable exchange and Phase 5 controlled-pilot controls: hashed credentials, expiring one-time invitations, HttpOnly sessions, CSRF checks, membership revocation, throttling, security headers, readiness, correlation IDs, fail-closed repository loading and notification/communication book scoping.

## Phase 5 controlled-pilot controls

- Browser sessions use an eight-hour `HttpOnly`, `SameSite=Strict` cookie. Bearer tokens and browser local storage are not used for brokerage or platform sessions.
- State-changing authenticated requests require a session-bound CSRF proof.
- Passwords are stored as salted scrypt hashes. Raw invitation secrets are revealed once; only a SHA-256 hash and 72-hour expiry are persisted.
- A corrupt persisted repository aborts startup instead of silently replacing operational state with defaults.
- Repeated login and invitation failures are throttled with a bounded retry window.
- API responses are non-cacheable and carry correlation, clickjacking, MIME-sniffing, permissions and referrer protections. Production responses also receive HSTS and a restrictive content security policy.
- `GET /api/readiness` verifies writable persistence plus required platform and brokerage administrator credentials. `GET /api/health` remains a liveness check.
- Notifications and communication updates are enforced against server-confirmed book assignments.

## Product boundaries

- BrokerPro is an external brokerage workspace. It does not replace or embed an internal processing platform.
- Fresh runtime operational data is empty. Test fixtures are isolated to the test suite.
- Quote and FNOL receipts confirm local BrokerPro recording. Queued and Awaiting Acknowledgement do not claim external delivery; only a recorded acknowledgement advances the delivery state.
- Policies remain read-only and empty while their neutral status port is not configured.
- Communication drafts can be copied or downloaded. There is no functional send action.
- Document downloads use expiring signed links from the prototype API.
- All seven neutral ports default to `Integration Not Configured`. Phase 4 allows only quote submission, claim submission, status update and email-intake endpoints to be explicitly enabled after metadata is complete and `BROKERPRO_CONNECTOR_KEY` exists.
- Enabling an endpoint does not create a delivery. A connector must claim a durable outbox event and return an idempotent acknowledgement.
- Status updates require an acknowledged submission, a monotonically increasing sequence and a broker-safe status. Duplicate updates are replay-safe and stale updates cannot regress the record.
- Email intake accepts reconciliation metadata only. Message bodies and HTML are rejected; unmatched metadata enters the integration exception queue.
- Policy, document handoff, notification delivery and payment operations remain unconfigured.
- Platform onboarding creates a brokerage registry record and an immutable provisioning receipt. It does not create operational dummy data or imply DNS, email, identity or processing activation.

## Credential handling and remaining security boundaries

Do not commit real passwords, invitation tokens, connector keys, customer data, policy data or secrets. Set `BROKERPRO_PLATFORM_PASSWORD`, `BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD` and, only when a connector is ready, `BROKERPRO_CONNECTOR_KEY` through Railway secrets or another secret manager.

Phase 5 reduces prototype risk but does not make BrokerPro production-secure or suitable for real data. The file-backed repository and in-memory session registry remain single-instance constraints. A managed database, managed identity/password recovery, secret rotation, malware scanning, backup/restore verification, POPIA governance and production-grade multi-tenant isolation remain required before a real-data pilot.

## Architecture

- React and Vite provide the browser application.
- Express provides the server-backed prototype API.
- `src/server/db.json` is atomic local persistence for this single-instance prototype. Use `BROKERPRO_DATA_DIR` for a Railway volume.
- `src/server/app.ts` owns security headers, liveness/readiness endpoints, correlation IDs and shared Express construction.
- `src/App.tsx` contains the brokerage workspace, durable URL state, platform control centre and exchange reconciliation workspace.
- `src/server/routes/apiRouter.ts` contains brokerage, platform control-plane and neutral exchange routes.
- `scripts/test-gates.ts` contains isolated HTTP workflow tests.

`GET /api/version` reports Phase 5 and the release commit when `APP_COMMIT_SHA` or `RAILWAY_GIT_COMMIT_SHA` is available.

Phase 5 remains an internal controlled-pilot prototype. No connector is enabled by repository defaults. Do not represent it as production-secure, POPIA-compliant or ready for real broker or policyholder data.
