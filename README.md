# BrokerPro SA

BrokerPro SA is a standalone, white-labelled external broker workspace prototype for South African insurance brokerages. It provides local workflows for clients, policies, quotes, FNOL claims, documents, actions, communication drafts and notifications, a separate platform control centre, and a neutral submission exchange with reconciliation controls.

This is an internal functional prototype. It uses synthetic or empty data only. It is not production-ready, POPIA-certified, or suitable for real broker or policyholder data.

## Run locally

Prerequisites: Node.js 20 or newer.

```text
npm install
npm run dev
```

Open the local URL printed by the server. No external API key is required.

Prototype accounts:

- Brokerage administrator: `STF-01` / `BrokerPro2026!`
- Platform operator: `platform@brokerpro.local` / the value configured in `BROKERPRO_PLATFORM_PASSWORD`

Set `BROKERPRO_PLATFORM_PASSWORD` in the local environment or Railway service variables before using the platform control centre. There is no platform-password fallback. If the variable is absent, platform-superuser sign-in is denied.

## Validate the project

```text
npm run lint
npm test
npm run build
```

The 29-gate test suite covers the Phase 2 workflows, Phase 3 control plane and Phase 4 durable outbox, fail-closed activation, connector authentication, immutable receipts, idempotent acknowledgements, sequenced status updates, email-intake reconciliation, book scoping and overdue handoff recovery.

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

## Credential handling and deferred security

Do not commit real passwords, invitation tokens, connector keys, customer data, policy data or secrets. Set `BROKERPRO_PLATFORM_PASSWORD` and, only when a connector is ready, `BROKERPRO_CONNECTOR_KEY` through a secret manager or Railway environment variables. Prototype session tokens currently use browser local storage, and seeded brokerage passwords are intentionally synthetic. Production identity provider, password reset, password hashing, POPIA controls, production-grade multi-tenant isolation, key rotation, rate limiting and secure session storage remain deferred.

## Architecture

- React and Vite provide the browser application.
- Express provides the server-backed prototype API.
- `src/server/db.json` is local persistence for this prototype.
- `src/App.tsx` contains the brokerage workspace, durable URL state, platform control centre and exchange reconciliation workspace.
- `src/server/routes/apiRouter.ts` contains brokerage, platform control-plane and neutral exchange routes.
- `scripts/test-gates.ts` contains isolated HTTP workflow tests.

`GET /api/version` reports Phase 4 and the release commit when `APP_COMMIT_SHA` or `RAILWAY_GIT_COMMIT_SHA` is available.

Phase 4 remains an internal functional prototype. No connector is enabled by repository defaults. Do not represent it as production-secure, POPIA-compliant or ready for real broker or policyholder data.
