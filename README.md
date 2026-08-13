# BrokerPro SA

BrokerPro SA is a standalone, white-labelled external broker workspace prototype for South African insurance brokerages. It provides local workflows for clients, policies, quotes, FNOL claims, documents, actions, communication drafts and notifications, plus a separate platform control centre for brokerage workspace onboarding.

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

The test suite covers the Phase 2 workflows and the Phase 3 entry gate, platform-superuser authorization, registry-only onboarding, immutable provisioning receipts, lifecycle audit history, staff invitations, book creation and assignment, neutral connector metadata, and correlation-backed integration exceptions.

## Product boundaries

- BrokerPro is an external brokerage workspace. It does not replace or embed an internal processing platform.
- Fresh runtime operational data is empty. Test fixtures are isolated to the test suite.
- Quote and FNOL receipts confirm local BrokerPro recording only. They do not claim external delivery.
- Policies remain read-only and empty while their neutral status port is not configured.
- Communication drafts can be copied or downloaded. There is no functional send action.
- Document downloads use expiring signed links from the prototype API.
- All seven neutral ports remain `Integration Not Configured` unless a later phase adds a separately acknowledged connector.
- Connector metadata and integration exceptions remain local administrative records. No email, policy, claims, underwriting, document, notification or payment operation is delivered externally.
- Platform onboarding creates a brokerage registry record and an immutable provisioning receipt. It does not create operational dummy data or imply DNS, email, identity or processing activation.

## Credential handling and deferred security

Do not commit real passwords, invitation tokens, customer data, policy data or secrets. Set `BROKERPRO_PLATFORM_PASSWORD` through a local secret manager or Railway environment variable, never in source control. Prototype session tokens currently use browser local storage, and seeded brokerage passwords are intentionally synthetic. Production identity provider, password reset, password hashing, POPIA controls, production-grade multi-tenant isolation and secure session storage remain deferred.

## Architecture

- React and Vite provide the browser application.
- Express provides the server-backed prototype API.
- `src/server/db.json` is local persistence for this prototype.
- `src/App.tsx` contains the brokerage workspace, durable URL state, entry-gate UX and platform control centre.
- `src/server/routes/apiRouter.ts` contains brokerage and platform control-plane routes.
- `scripts/test-gates.ts` contains isolated HTTP workflow tests.

Phase 3 remains an internal functional prototype. Do not represent it as ready for real broker or policyholder data.
