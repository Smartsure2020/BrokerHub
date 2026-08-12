# BrokerPro SA

BrokerPro SA is a standalone, white-labelled broker workspace prototype for South African insurance brokerages. It provides a local operating experience for clients, policies, quotes, FNOL claims, documents, actions, communication drafts and notifications.

This repository is an internal functional prototype. It uses synthetic or empty data only. It does not claim production security, POPIA compliance, or readiness for real broker data.

## Run locally

Prerequisites:

- Node.js 20 or newer

Install dependencies and start the local server:

```text
npm install
npm run dev
```

Open the local URL printed by the server. The prototype uses its existing authentication flow. No Gemini API key or unrelated external API key is required.

## Validate the project

```text
npm run lint
npm test
npm run build
```

The isolated workflow suite covers empty runtime state, draft create/update/resume/delete, save conflicts, client scoping, quote and FNOL receipts, checklist persistence, action reassignment, document failure, communication drafts, neutral integration standby and branding persistence.

## Product boundaries

- Operational records are empty on a fresh runtime database. Test fixtures are isolated to the test suite.
- Quote and FNOL records are saved as local BrokerPro records. They do not claim external delivery.
- Policies are read-only and remain empty while the policy status integration is not configured.
- Communication drafts can be edited, copied and downloaded. There is no functional send action.
- Document downloads use expiring signed links from the existing prototype API.
- Neutral integration ports fail closed as `Integration Not Configured`.
- No live email, policy administration, claims, underwriting or payment system is connected.

## Credential handling

Do not place real passwords, invitation tokens, customer data, policy data or secrets in this repository. The prototype authentication and seeded staff records are for synthetic local acceptance only. Replace the prototype identity and session design before using any real broker data.

The following security work remains intentionally deferred for later remediation:

- password hashing and secret removal from seed data;
- secure session storage instead of browser local storage;
- book and owner scoping for notification and communication routes;
- production-grade tenant, session, concurrency and data protection controls.

## Architecture

- React and Vite provide the browser workspace.
- Express provides the local server-backed prototype API.
- `src/server/db.json` is the local persistence store.
- `src/App.tsx` contains the active 16-screen workspace and shared state boundaries.
- `src/server/routes/apiRouter.ts` contains the prototype API routes.
- `scripts/test-gates.ts` contains isolated HTTP workflow tests.

## Status

Phase 2 is implemented as a functional prototype. Production security remediation, live integrations and real broker-data readiness are deferred by design.
