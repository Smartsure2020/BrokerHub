# Phase 5 — Controlled Pilot Readiness Acceptance

Phase 5 is accepted only after every automated gate passes and the deployed Railway branch is checked in a real browser. It is a risk-reduction phase, not approval for real broker or policyholder data.

## Deployment prerequisites

1. Keep `BROKERPRO_CONNECTOR_KEY` unset unless a real neutral connector is ready.
2. Configure `BROKERPRO_PLATFORM_PASSWORD` as a unique Railway secret.
3. Configure `BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD` before deploying to a fresh database. Existing databases migrate legacy plaintext credentials to scrypt hashes during first load.
4. Mount a persistent Railway volume and set `BROKERPRO_DATA_DIR` to that mount path.
5. Verify `/api/readiness` returns HTTP 200 and `/api/version` reports Phase 5 plus the deployed commit.

## Live acceptance

- Sign in as STF-01; refresh the page and confirm the session remains active without browser local-storage tokens.
- Confirm the session cookie is Secure, HttpOnly and SameSite=Strict in the production browser.
- Confirm sign-out invalidates the session and returns to authentication.
- Confirm a missing or invalid CSRF proof is rejected by HTTP tests while ordinary UI mutations still succeed.
- Invite a temporary staff account, accept it once with a policy-compliant password, and verify replay is denied.
- Verify a book-scoped user cannot see another book's notifications or edit its communication drafts.
- Verify throttled login responses do not expose whether an account exists.
- Run desktop and 320px navigation/modal regression checks and confirm no console errors.
- Confirm all neutral ports remain `Integration Not Configured` unless explicitly configured.
- Confirm a deliberately invalid database file fails startup in a disposable test directory and is not overwritten.

## Explicit exclusions

Phase 5 does not introduce banking, payments, policy binding, assessor allocation, automatic email sends, named internal-system coupling or real operational seed data. Managed database/identity migration, POPIA governance, malware scanning and backup/restore certification remain later production gates.
