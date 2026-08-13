import { Server } from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const testDataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'brokerpro-test-data-'));
process.env.BROKERPRO_DATA_DIR = testDataDirectory;
const platformTestPassword = process.env.BROKERPRO_PLATFORM_PASSWORD || `test-platform-${Date.now()}-${Math.random().toString(36).slice(2)}`;
process.env.BROKERPRO_PLATFORM_PASSWORD = platformTestPassword;
const brokerageTestPassword = 'Phase5Bootstrap2026!';
const legacyPrototypePassword = 'BrokerPro2026!';
process.env.BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD = brokerageTestPassword;
const connectorTestKey = `test-connector-${Date.now()}-${Math.random().toString(36).slice(2)}`;
process.env.BROKERPRO_CONNECTOR_KEY = connectorTestKey;

const { db, migrateLegacyCredentials } = await import('../src/server/db.js');
const { getMobileNavigationA11yState } = await import('../src/lib/mobileNavigationA11y.js');
const { createBrokerProApp } = await import('../src/server/app.js');
const { hashPassword } = await import('../src/server/security/credentials.js');
const { resetAuthLimitersForTest } = await import('../src/server/routes/apiRouter.js');

type TestResult = { name: string; passed: boolean; detail: string };
type TestSession = { cookie: string; csrfToken: string };

function sessionFrom(response: Response): TestSession {
  const setCookies: string[] = (response.headers as any).getSetCookie?.() || [response.headers.get('set-cookie') || ''];
  const cookiePairs = setCookies.flatMap((value) => value.split(/,(?=\s*brokerpro_)/)).map((value) => value.trim().split(';')[0]).filter(Boolean);
  const csrfPair = cookiePairs.find((value) => value.startsWith('brokerpro_csrf=')) || '';
  return { cookie: cookiePairs.join('; '), csrfToken: decodeURIComponent(csrfPair.slice('brokerpro_csrf='.length)) };
}

async function runPhaseTwoTests() {
  const results: TestResult[] = [];
  const app = await createBrokerProApp();
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, () => resolve(instance));
  });
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const assert = (condition: boolean, name: string, detail: string) => results.push({ name, passed: condition, detail });
  const request = async (path: string, init: RequestInit = {}, auth?: TestSession | string) => fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(typeof auth === 'string' ? { Authorization: `Bearer ${auth}` } : {}),
      ...(typeof auth === 'object' ? { Cookie: auth.cookie, ...(!['GET', 'HEAD', 'OPTIONS'].includes((init.method || 'GET').toUpperCase()) ? { 'x-csrf-token': auth.csrfToken } : {}) } : {}),
      ...(init.headers || {}),
    },
  });

  try {
    db.resetForTest();
    resetAuthLimitersForTest();

    db.update((data) => {
      data.staff = data.staff.map((member) => member.id === 'STF-01'
        ? { ...member, passwordHash: hashPassword(legacyPrototypePassword) }
        : { ...member, password: legacyPrototypePassword });
      migrateLegacyCredentials(data);
    });

    // Regression: QA-001 — closed mobile navigation remained exposed to assistive technology.
    // Found by /qa on 2026-08-13
    // Report: .gstack/qa-reports/qa-report-brokerhub-production-up-railway-app-2026-08-13.md
    const closedMobileNavigation = getMobileNavigationA11yState(true, false);
    const openMobileNavigation = getMobileNavigationA11yState(true, true);
    const closedDesktopNavigation = getMobileNavigationA11yState(false, false);
    assert(closedMobileNavigation['aria-hidden'] === 'true' && closedMobileNavigation.inert === true && openMobileNavigation.role === 'dialog' && openMobileNavigation['aria-modal'] === 'true' && closedDesktopNavigation['aria-hidden'] === undefined && closedDesktopNavigation.inert === undefined, 'Closed mobile navigation accessibility', 'Closed mobile navigation is inert and hidden from assistive technology while desktop navigation remains accessible.');

    const legacyPasswordResponse = await request('/auth/login', { method: 'POST', body: JSON.stringify({ userId: 'STF-01', password: legacyPrototypePassword }) });
    const loginResponse = await request('/auth/login', { method: 'POST', body: JSON.stringify({ userId: 'STF-01', password: brokerageTestPassword }) });
    const token = sessionFrom(loginResponse);
    const login = await loginResponse.json();
    const loginCookies = (loginResponse.headers as any).getSetCookie?.() || [loginResponse.headers.get('set-cookie') || ''];
    const migratedStaff = db.get('staff');
    assert(loginResponse.status === 200 && legacyPasswordResponse.status === 401 && !login.token && Boolean(token.cookie) && Boolean(token.csrfToken) && loginCookies.some((value: string) => value.includes('brokerpro_session=') && value.includes('HttpOnly') && value.includes('SameSite=Strict')) && migratedStaff.find((member) => member.id === 'STF-01')?.credentialVersion === 1 && migratedStaff.find((member) => member.id === 'STF-01')?.status === 'Active' && migratedStaff.filter((member) => member.id !== 'STF-01').every((member) => member.status === 'Suspended' && !member.passwordHash), 'HttpOnly session and rotated bootstrap credential', 'STF-01 authenticated with the configured bootstrap password, the former prototype password failed, legacy demo accounts were suspended and the session was issued only through cookie state.');

    const rejectedCsrf = await request('/tenant/sla-preferences', { method: 'PUT', headers: { 'x-csrf-token': '' }, body: JSON.stringify({ urgentThresholdHours: 12 }) }, token);
    assert(rejectedCsrf.status === 403, 'CSRF protection for cookie sessions', 'A state-changing cookie-authenticated request without its CSRF proof was rejected.');

    const [clients, quotes, claims, documents, actions, policies, notifications] = await Promise.all([
      request('/clients', {}, token).then((response) => response.json()),
      request('/quotes', {}, token).then((response) => response.json()),
      request('/claims', {}, token).then((response) => response.json()),
      request('/documents', {}, token).then((response) => response.json()),
      request('/actions', {}, token).then((response) => response.json()),
      request('/policies', {}, token).then((response) => response.json()),
      request('/notifications', {}, token).then((response) => response.json()),
    ]);
    assert([clients, quotes, claims, documents, actions, policies, notifications].every((items) => Array.isArray(items) && items.length === 0), 'Empty runtime database', 'Clients, policies, quotes, claims, documents, actions and notifications all start empty.');

    const draftCreate = await request('/drafts', { method: 'POST', body: JSON.stringify({ type: 'quote', title: 'Quote draft', clientName: 'Test client', bookOfBusinessId: 'BOK-01', data: { clientName: 'Test client', productLine: 'Commercial property' } }) }, token);
    const draft = await draftCreate.json();
    const draftUpdate = await request('/drafts', { method: 'POST', body: JSON.stringify({ id: draft.id, type: 'quote', title: 'Quote draft', clientName: 'Test client', bookOfBusinessId: 'BOK-01', data: { clientName: 'Test client', productLine: 'Commercial property', sumInsured: 1000 }, version: draft.version + 1 }) }, token);
    const updatedDraft = await draftUpdate.json();
    const draftsAfterUpdate = await request('/drafts', {}, token).then((response) => response.json());
    const conflict = await request('/drafts', { method: 'POST', body: JSON.stringify({ id: draft.id, type: 'quote', title: 'Stale draft', clientName: 'Test client', bookOfBusinessId: 'BOK-01', data: {}, version: updatedDraft.version }) }, token);
    const deleteDraft = await request(`/drafts/${draft.id}`, { method: 'DELETE' }, token);
    assert(draftCreate.status === 200 && draftUpdate.status === 200 && draftsAfterUpdate.length === 1 && conflict.status === 409 && deleteDraft.status === 200, 'Quote draft create, update, resume, conflict and delete', 'Draft ID and server versions persisted; stale updates returned HTTP 409; deletion was confirmed by the server.');

    const clientResponse = await request('/clients', { method: 'POST', body: JSON.stringify({ name: 'Isolated Test Client', primaryContact: 'Test Contact', type: 'Commercial', bookOfBusinessId: 'BOK-01', openQuotesCount: 0, openClaimsCount: 0, nextAction: '' }) }, token);
    const client = await clientResponse.json();
    const clientRows = await request('/clients', {}, token).then((response) => response.json());
    assert(clientResponse.status === 201 && clientRows.some((item: any) => item.id === client.id), 'Client creation and scoped portfolio list', 'A server-created client was returned only through the permitted client list.');

    const quoteResponse = await request('/quotes', { method: 'POST', body: JSON.stringify({ idempotencyKey: `TEST-Q-${Date.now()}`, quoteData: { clientName: client.name, bookOfBusinessId: 'BOK-01', productLine: 'Commercial property', riskProfile: 'Standard', checklist: [] } }) }, token);
    const quoteResult = await quoteResponse.json();
    const quote = quoteResult.quote;
    assert(quoteResponse.status === 201 && quote.submissionLedgerRef?.deliveryState === 'Integration Not Configured' && /recorded in BrokerPro/i.test(quote.submissionLedgerRef?.receiptWording), 'Quote submission receipt display state', 'Quote recording produced a local BrokerPro receipt without external delivery.');

    const claimResponse = await request('/claims', { method: 'POST', body: JSON.stringify({ idempotencyKey: `TEST-C-${Date.now()}`, claimData: { clientName: client.name, bookOfBusinessId: 'BOK-01', incidentType: 'Test incident', dateOfIncident: '2026-08-12', incidentSummary: 'Isolated test incident', checklist: [{ name: 'Incident photos', status: 'missing' }] } }) }, token);
    const claimResult = await claimResponse.json();
    const claim = claimResult.claim;
    const checklistResponse = await request(`/claims/${claim.id}/checklist`, { method: 'PATCH', body: JSON.stringify({ checkName: 'Incident photos', status: 'uploaded' }) }, token);
    const checklistClaim = await checklistResponse.json();
    assert(claimResponse.status === 201 && checklistResponse.status === 200 && checklistClaim.checklist[0].status === 'uploaded', 'FNOL receipt and server-backed checklist update', 'FNOL recording produced a local receipt and the checklist update was confirmed by the server.');

    const actionRows = await request('/actions', {}, token).then((response) => response.json());
    const action = actionRows.find((item: any) => item.recordId === claim.id);
    const reassigned = action ? await request(`/actions/${action.id}/reassign`, { method: 'PATCH', body: JSON.stringify({ owner: 'Johan Meyer' }) }, token) : null;
    assert(Boolean(action) && reassigned?.status === 200 && (await reassigned?.json()).owner === 'Johan Meyer', 'Action filtering and confirmed reassignment', 'The FNOL action was returned and reassignment succeeded only after server confirmation.');

    const uploadFailure = await request('/documents/upload', { method: 'POST', body: JSON.stringify({ name: 'unsupported.exe', linkedRef: quote.id, linkedType: 'quote', bookOfBusinessId: 'BOK-01' }) }, token);
    assert(uploadFailure.status === 400, 'Document upload failure state', 'Unsupported files are rejected and are not added to the document list.');

    const communicationResponse = await request('/communications', { method: 'POST', body: JSON.stringify({ linkedRef: claim.id, clientName: client.name, channel: 'Email draft', subject: 'Evidence request', body: 'Please provide the outstanding evidence.', bookOfBusinessId: 'BOK-01' }) }, token);
    const communication = await communicationResponse.json();
    assert(communicationResponse.status === 201 && communication.status === 'Ready to copy', 'Communication draft without send behaviour', 'A local communication draft was created with copy-ready status and no send endpoint.');

    const ports = await request('/tenant/ports', {}, token).then((response) => response.json());
    assert(ports.length === 7 && ports.every((port: any) => port.status === 'Integration Not Configured'), 'Neutral integration standby states', 'All seven neutral ports reported fail-closed standby state from the server.');

    const brandingBefore = await request('/tenant/branding', {}, token).then((response) => response.json());
    const brandingResponse = await request('/tenant/branding', { method: 'PUT', body: JSON.stringify({ ...brandingBefore, brokerageName: 'Isolated Test Brokerage' }) }, token);
    const brandingAfter = await request('/tenant/branding', {}, token).then((response) => response.json());
    assert(brandingResponse.status === 200 && brandingAfter.brokerageName === 'Isolated Test Brokerage', 'Branding save and reload', 'Branding changes persisted through the server endpoint.');

    delete process.env.BROKERPRO_PLATFORM_PASSWORD;
    const missingPlatformPasswordResponse = await request('/auth/login', { method: 'POST', body: JSON.stringify({ userId: 'platform@brokerpro.local', password: platformTestPassword }) });
    process.env.BROKERPRO_PLATFORM_PASSWORD = platformTestPassword;
    assert(missingPlatformPasswordResponse.status === 401, 'Platform password fails closed', 'Platform-superuser authentication is denied when BROKERPRO_PLATFORM_PASSWORD is absent.');

    const platformLoginResponse = await request('/auth/login', { method: 'POST', body: JSON.stringify({ userId: 'platform@brokerpro.local', password: platformTestPassword }) });
    const platformToken = sessionFrom(platformLoginResponse);
    const platformLogin = await platformLoginResponse.json();
    assert(platformLoginResponse.status === 200 && platformLogin.principalType === 'platform' && Boolean(platformToken.cookie), 'Platform superuser authentication', 'Platform control-centre access uses a separate server principal and server-managed session.');

    const initialPlatformWorkspaces = await request('/platform/workspaces', {}, platformToken).then((response) => response.json());
    const operationalCountsBeforeOnboarding = { clients: db.get('clients').length, quotes: db.get('quotes').length, claims: db.get('claims').length, documents: db.get('documents').length };
    const onboardingResponse = await request('/platform/workspaces/onboarding', { method: 'POST', body: JSON.stringify({ legalName: 'Phase Three Brokerage (Pty) Ltd', tradingName: 'Phase Three Brokerage', primaryContactName: 'Nandi Test', primaryContactEmail: 'nandi@example.test', intendedSubdomain: `phase-three-${Date.now()}`, branding: { primaryColor: '#12243d', accentColor: '#0F6E56', coBrandingText: 'Brokerage workspace' }, plannedBooks: ['Commercial property'], initialAdministratorName: 'Nandi Test', initialAdministratorEmail: 'nandi@example.test', initialAdministratorRole: 'Brokerage Administrator' }) }, platformToken);
    const onboarding = await onboardingResponse.json();
    assert(onboardingResponse.status === 201 && onboarding.workspace.lifecycleState === 'Draft' && onboarding.provisioningReceipt.result === 'Workspace record created' && onboarding.provisioningReceipt.activationDependencies.length > 0 && db.get('clients').length === operationalCountsBeforeOnboarding.clients && db.get('quotes').length === operationalCountsBeforeOnboarding.quotes && db.get('claims').length === operationalCountsBeforeOnboarding.claims && db.get('documents').length === operationalCountsBeforeOnboarding.documents, 'Platform onboarding creates registry only', 'A platform operator created a durable workspace record and immutable receipt without creating operational dummy data.');

    const pilotResponse = await request(`/platform/workspaces/${onboarding.workspace.tenantId}/lifecycle`, { method: 'PATCH', body: JSON.stringify({ lifecycleState: 'Pilot' }) }, platformToken);
    const activeResponse = await request(`/platform/workspaces/${onboarding.workspace.tenantId}/lifecycle`, { method: 'PATCH', body: JSON.stringify({ lifecycleState: 'Active' }) }, platformToken);
    const invalidTransition = await request(`/platform/workspaces/${onboarding.workspace.tenantId}/lifecycle`, { method: 'PATCH', body: JSON.stringify({ lifecycleState: 'Draft' }) }, platformToken);
    const platformActivity = await request('/platform/activity', {}, platformToken).then((response) => response.json());
    assert(pilotResponse.status === 200 && activeResponse.status === 200 && invalidTransition.status === 409 && platformActivity.some((entry: any) => entry.action === 'BROKERAGE_WORKSPACE_CREATED') && platformActivity.filter((entry: any) => entry.workspaceId === onboarding.workspace.tenantId).length >= 3, 'Server-validated brokerage lifecycle ledger', 'Lifecycle transitions were validated by the server and recorded in the append-only platform activity ledger.');

    const platformOperationalAccess = await request('/clients', {}, platformToken);
    const brokerageControlAccess = await request('/platform/workspaces', {}, token);
    assert(platformOperationalAccess.status === 403 && brokerageControlAccess.status === 403, 'Control-centre authorization boundary', 'Platform operators cannot enter brokerage operations and brokerage users cannot enter the platform control centre.');

    const inviteResponse = await request('/staff/invite', { method: 'POST', body: JSON.stringify({ name: 'Invited Phase Three User', email: `invite-${Date.now()}@example.test`, role: 'Senior Commercial Broker', assignedBooks: ['BOK-01'] }) }, token);
    const invite = await inviteResponse.json();
    const staffAfterInvite = await request('/staff', {}, token).then((response) => response.json());
    const invitedAtRest = db.get('staff').find((member) => member.id === invite.id);
    const acceptedInviteResponse = await request('/auth/accept-invite', { method: 'POST', body: JSON.stringify({ email: invite.email, inviteToken: invite.inviteToken, password: 'FreshPilot2026!' }) });
    const acceptedInviteSession = sessionFrom(acceptedInviteResponse);
    const acceptedInvite = await acceptedInviteResponse.json();
    const inviteReplay = await request('/auth/accept-invite', { method: 'POST', body: JSON.stringify({ email: invite.email, inviteToken: invite.inviteToken, password: 'FreshPilot2026!' }) });
    assert(inviteResponse.status === 201 && Boolean(invite.inviteToken) && Boolean(invite.inviteExpiresAt) && Boolean(invitedAtRest?.inviteTokenHash) && staffAfterInvite.find((member: any) => member.id === invite.id)?.inviteTokenHash === undefined && acceptedInviteResponse.status === 200 && Boolean(acceptedInviteSession.cookie) && Boolean(acceptedInvite.user) && inviteReplay.status === 403 && Boolean(db.get('staff').find((member) => member.id === invite.id)?.passwordHash), 'One-time expiring invitation credentials', 'The raw invitation secret was revealed once, only its hash and expiry were stored, acceptance set a password hash and token replay was denied.');

    const suspendAcceptedMember = await request(`/staff/${invite.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'Suspended' }) }, token);
    const suspendedSessionAccess = await request('/clients', {}, acceptedInviteSession);
    const selfSuspension = await request('/staff/STF-01/status', { method: 'PATCH', body: JSON.stringify({ status: 'Suspended' }) }, token);
    const uncredentialedActivation = await request('/staff/STF-03/status', { method: 'PATCH', body: JSON.stringify({ status: 'Active' }) }, token);
    assert(suspendAcceptedMember.status === 200 && suspendedSessionAccess.status === 403 && selfSuspension.status === 409 && uncredentialedActivation.status === 409, 'Safe membership lifecycle controls', 'Suspension revoked an existing session immediately, self-suspension was blocked and an account without a credential could not be activated.');

    const newBookResponse = await request('/books', { method: 'POST', body: JSON.stringify({ name: `Phase Three Book ${Date.now()}` }) }, token);
    const newBook = await newBookResponse.json();
    const assignmentResponse = await request(`/books/${newBook.id}/assign`, { method: 'PATCH', body: JSON.stringify({ staffId: 'STF-01' }) }, token);
    assert(newBookResponse.status === 201 && assignmentResponse.status === 200 && assignmentResponse.json && (await assignmentResponse.clone().json()).book.assignedBroker === 'Johan Meyer', 'Server-confirmed book creation and assignment', 'A brokerage administrator created and assigned a book through confirmed server operations.');

    const metadataResponse = await request('/tenant/ports/PORT-01/metadata', { method: 'PATCH', body: JSON.stringify({ owner: 'Integration owner', environment: 'Pilot', metadataState: 'Standby', supportContact: 'support@example.test' }) }, token);
    const exceptionResponse = await request('/tenant/integration-exceptions', { method: 'POST', body: JSON.stringify({ portId: 'PORT-01', summary: 'Acceptance exception' }) }, token);
    const portsAfterMetadata = await request('/tenant/ports', {}, token).then((response) => response.json());
    const exceptionsAfterQueue = await request('/tenant/integration-exceptions', {}, token).then((response) => response.json());
    assert(metadataResponse.status === 200 && portsAfterMetadata.find((port: any) => port.id === 'PORT-01')?.status === 'Integration Not Configured' && exceptionResponse.status === 201 && exceptionsAfterQueue[0]?.correlationId, 'Neutral metadata and exception queue', 'Connector metadata and correlation-backed exceptions remain local while every port stays Integration Not Configured.');

    const blockedOverview = await request('/exchange/overview', {}, token).then((response) => response.json());
    const initialReceiptWording = quote.submissionLedgerRef.receiptWording;
    assert(blockedOverview.outbox.length === 2 && blockedOverview.outbox.every((event: any) => event.state === 'Blocked') && blockedOverview.summary.blocked === 2, 'Durable fail-closed submission outbox', 'Quote and FNOL recording created durable outbox events while disabled connectors remained blocked without false delivery.');

    const disabledConnectorClaim = await request('/exchange/connector/outbox/claim', { method: 'POST', body: JSON.stringify({ limit: 10 }) }, connectorTestKey);
    const incompleteActivation = await request('/tenant/ports/PORT-02/connection', { method: 'PATCH', body: JSON.stringify({ enabled: true }) }, token);
    assert(disabledConnectorClaim.status === 503 && incompleteActivation.status === 409, 'Connector activation fails closed', 'Connector claims returned 503 while disabled and activation was rejected until required metadata was complete.');

    for (const portId of ['PORT-01', 'PORT-02', 'PORT-04', 'PORT-06']) {
      await request(`/tenant/ports/${portId}/metadata`, { method: 'PATCH', body: JSON.stringify({ owner: 'Neutral integration owner', environment: 'Pilot', metadataState: 'Standby', supportContact: 'integration-support@example.test' }) }, token);
    }
    const activationResponses = await Promise.all(['PORT-01', 'PORT-02', 'PORT-04', 'PORT-06'].map((portId) => request(`/tenant/ports/${portId}/connection`, { method: 'PATCH', body: JSON.stringify({ enabled: true }) }, token)));
    const configuredPorts = await request('/tenant/ports', {}, token).then((response) => response.json());
    assert(activationResponses.every((response) => response.status === 200) && configuredPorts.filter((port: any) => ['PORT-01', 'PORT-02', 'PORT-04', 'PORT-06'].includes(port.id)).every((port: any) => port.status === 'Configured' && port.connectionState === 'Enabled') && configuredPorts.filter((port: any) => !['PORT-01', 'PORT-02', 'PORT-04', 'PORT-06'].includes(port.id)).every((port: any) => port.status === 'Integration Not Configured' && port.connectionState === 'Disabled'), 'Explicit neutral connector activation', 'Only metadata-complete Phase 4 ports were explicitly enabled while all unsupported ports stayed disabled.');

    const blockedEvents = blockedOverview.outbox as any[];
    const requeueResponses = await Promise.all(blockedEvents.map((event) => request(`/exchange/outbox/${event.id}/requeue`, { method: 'POST' }, token)));
    const unclaimedAcknowledgement = await request('/exchange/connector/acknowledgements', { method: 'POST', body: JSON.stringify({ outboxEventId: blockedEvents[0].id, idempotencyKey: 'ACK-BEFORE-CLAIM', externalReference: 'INVALID-EARLY-ACK', acknowledgedAt: '2026-08-13T07:59:00.000Z' }) }, connectorTestKey);
    const unauthorizedClaim = await request('/exchange/connector/outbox/claim', { method: 'POST', body: JSON.stringify({ limit: 10 }) }, 'wrong-connector-key');
    const claimedResponse = await request('/exchange/connector/outbox/claim', { method: 'POST', body: JSON.stringify({ limit: 10 }) }, connectorTestKey);
    const claimed = await claimedResponse.json();
    assert(requeueResponses.every((response) => response.status === 200) && unclaimedAcknowledgement.status === 409 && unauthorizedClaim.status === 401 && claimedResponse.status === 200 && claimed.events.length === 2 && claimed.events.every((event: any) => event.state === 'Awaiting Acknowledgement'), 'Authenticated outbox claim', 'Early acknowledgement was rejected; requeued events were claimed once by the authenticated neutral connector and moved only to Awaiting Acknowledgement.');

    const acknowledgementBodies = claimed.events.map((event: any, index: number) => ({ outboxEventId: event.id, idempotencyKey: `ACK-IDEMP-${index}`, externalReference: `PROC-REF-${index}`, acknowledgedAt: '2026-08-13T08:00:00.000Z' }));
    const acknowledgementResponses = await Promise.all(acknowledgementBodies.map((body: any) => request('/exchange/connector/acknowledgements', { method: 'POST', body: JSON.stringify(body) }, connectorTestKey)));
    const acknowledgementReplay = await request('/exchange/connector/acknowledgements', { method: 'POST', body: JSON.stringify(acknowledgementBodies[0]) }, connectorTestKey);
    const acknowledgementConflict = await request('/exchange/connector/acknowledgements', { method: 'POST', body: JSON.stringify({ ...acknowledgementBodies[0], externalReference: 'MUTATED-REF' }) }, connectorTestKey);
    const acknowledgedQuote = await request(`/quotes/${quote.id}`, {}, token).then((response) => response.json());
    assert(acknowledgementResponses.every((response) => response.status === 201) && acknowledgementReplay.status === 200 && (await acknowledgementReplay.json()).duplicate === true && acknowledgementConflict.status === 409 && acknowledgedQuote.submissionLedgerRef.deliveryState === 'Acknowledged' && acknowledgedQuote.submissionLedgerRef.receiptWording === initialReceiptWording, 'Idempotent acknowledgement and immutable receipt', 'Acknowledgements were replay-safe, mutated keys conflicted, delivery state advanced only on acknowledgement and initial receipt wording remained immutable.');

    const quoteStatusBody = { recordType: 'quote', recordId: quote.id, idempotencyKey: 'STATUS-IDEMP-2', sequence: 2, status: 'Under review', occurredAt: '2026-08-13T08:05:00.000Z', externalReference: 'PROC-REF-0' };
    const appliedStatus = await request('/exchange/connector/status-events', { method: 'POST', body: JSON.stringify(quoteStatusBody) }, connectorTestKey);
    const duplicateStatus = await request('/exchange/connector/status-events', { method: 'POST', body: JSON.stringify(quoteStatusBody) }, connectorTestKey);
    const staleStatus = await request('/exchange/connector/status-events', { method: 'POST', body: JSON.stringify({ ...quoteStatusBody, idempotencyKey: 'STATUS-IDEMP-1', sequence: 1, status: 'Ready for internal review' }) }, connectorTestKey);
    const statusConflict = await request('/exchange/connector/status-events', { method: 'POST', body: JSON.stringify({ ...quoteStatusBody, status: 'Terms received' }) }, connectorTestKey);
    const statusUpdatedQuote = await request(`/quotes/${quote.id}`, {}, token).then((response) => response.json());
    assert(appliedStatus.status === 201 && duplicateStatus.status === 200 && (await duplicateStatus.json()).duplicate === true && staleStatus.status === 202 && (await staleStatus.json()).event.disposition === 'Stale' && statusConflict.status === 409 && statusUpdatedQuote.status === 'Under review', 'Sequenced idempotent status feed', 'A newer broker-safe status applied, exact replay was harmless, stale sequence was recorded without regression and mutated idempotency conflicted.');

    const matchedEmailBody = { messageId: 'MSG-PHASE4-001', idempotencyKey: 'EMAIL-IDEMP-001', subject: `Update for ${quote.id}`, senderDisplay: 'Processing mailbox', receivedAt: '2026-08-13T08:10:00.000Z' };
    const matchedEmail = await request('/exchange/connector/email-intake', { method: 'POST', body: JSON.stringify(matchedEmailBody) }, connectorTestKey);
    const duplicateEmail = await request('/exchange/connector/email-intake', { method: 'POST', body: JSON.stringify(matchedEmailBody) }, connectorTestKey);
    const emailConflict = await request('/exchange/connector/email-intake', { method: 'POST', body: JSON.stringify({ ...matchedEmailBody, subject: 'Mutated subject' }) }, connectorTestKey);
    const unmatchedEmail = await request('/exchange/connector/email-intake', { method: 'POST', body: JSON.stringify({ messageId: 'MSG-PHASE4-002', idempotencyKey: 'EMAIL-IDEMP-002', subject: 'No matching reference', senderDisplay: 'Processing mailbox', receivedAt: '2026-08-13T08:11:00.000Z' }) }, connectorTestKey);
    const rejectedEmailBody = await request('/exchange/connector/email-intake', { method: 'POST', body: JSON.stringify({ messageId: 'MSG-PHASE4-003', idempotencyKey: 'EMAIL-IDEMP-003', subject: `Body rejection ${quote.id}`, bodyText: 'This message body must not be stored.' }) }, connectorTestKey);
    assert(matchedEmail.status === 201 && (await matchedEmail.json()).emailIntake.state === 'Matched' && duplicateEmail.status === 200 && (await duplicateEmail.json()).duplicate === true && emailConflict.status === 409 && unmatchedEmail.status === 201 && (await unmatchedEmail.json()).emailIntake.state === 'Unmatched' && rejectedEmailBody.status === 400, 'Email intake reconciliation and deduplication', 'Email metadata matched deterministically, replay was harmless, mutation conflicted, unmatched metadata entered reconciliation and message bodies were rejected.');

    const scopedInviteResponse = await request('/staff/invite', { method: 'POST', body: JSON.stringify({ name: 'Scoped Pilot Broker', email: `scoped-${Date.now()}@example.test`, role: 'Senior Commercial Broker', assignedBooks: ['BOK-03'] }) }, token);
    const scopedInvite = await scopedInviteResponse.json();
    const scopedLoginResponse = await request('/auth/accept-invite', { method: 'POST', body: JSON.stringify({ email: scopedInvite.email, inviteToken: scopedInvite.inviteToken, password: 'ScopedPilot2026!' }) });
    const scopedToken = sessionFrom(scopedLoginResponse);
    await scopedLoginResponse.json();
    const scopedOverview = await request('/exchange/overview', {}, scopedToken).then((response) => response.json());
    assert(scopedLoginResponse.status === 200 && scopedOverview.outbox.length === 0 && scopedOverview.emailIntake.length === 0, 'Book-scoped exchange visibility', 'A non-admin broker could not see outbox, acknowledgement, status or unmatched email records outside assigned books.');

    const scopedNotifications = await request('/notifications', {}, scopedToken).then((response) => response.json());
    const scopedCommunicationMutation = await request(`/communications/${communication.id}`, { method: 'PATCH', body: JSON.stringify({ body: 'Unauthorized mutation' }) }, scopedToken);
    assert(scopedNotifications.length === 0 && scopedCommunicationMutation.status === 403, 'Notification and communication book scoping', 'A non-admin broker could not read notifications or mutate a communication draft outside assigned books.');

    const laterQuoteResponse = await request('/quotes', { method: 'POST', body: JSON.stringify({ idempotencyKey: 'PHASE4-LATER-QUOTE', quoteData: { clientName: client.name, bookOfBusinessId: 'BOK-01', productLine: 'Commercial property', riskProfile: 'Standard' } }) }, token);
    const laterQuote = (await laterQuoteResponse.json()).quote;
    const laterClaimResponse = await request('/exchange/connector/outbox/claim', { method: 'POST', body: JSON.stringify({ recordTypes: ['quote'], limit: 1 }) }, connectorTestKey);
    const laterClaimed = (await laterClaimResponse.json()).events[0];
    db.update((data) => { data.exchangeOutbox = data.exchangeOutbox.map((event) => event.id === laterClaimed.id ? { ...event, lastAttemptAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } : event); });
    const reconciliationResponse = await request('/exchange/reconcile', { method: 'POST' }, token);
    const reconciliationResult = await reconciliationResponse.json();
    const overviewAfterReconciliation = await request('/exchange/overview', {}, token).then((response) => response.json());
    const requeueAfterReconciliation = await request(`/exchange/outbox/${laterClaimed.id}/requeue`, { method: 'POST' }, token);
    assert(laterQuoteResponse.status === 201 && laterQuote.submissionLedgerRef.deliveryState === 'Queued' && reconciliationResponse.status === 200 && reconciliationResult.flagged === 1 && overviewAfterReconciliation.outbox.find((event: any) => event.id === laterClaimed.id)?.state === 'Reconciliation Required' && requeueAfterReconciliation.status === 200, 'No-submission-missed reconciliation control', 'An overdue unacknowledged handoff was flagged deterministically and could be explicitly requeued by an administrator.');

    const disableQuotePort = await request('/tenant/ports/PORT-01/connection', { method: 'PATCH', body: JSON.stringify({ enabled: false }) }, token);
    const failClosedQuoteResponse = await request('/quotes', { method: 'POST', body: JSON.stringify({ idempotencyKey: 'PHASE4-DISABLED-QUOTE', quoteData: { clientName: client.name, bookOfBusinessId: 'BOK-01', productLine: 'Commercial property', riskProfile: 'Standard' } }) }, token);
    const failClosedQuote = (await failClosedQuoteResponse.json()).quote;
    const finalOverview = await request('/exchange/overview', {}, token).then((response) => response.json());
    assert(disableQuotePort.status === 200 && failClosedQuoteResponse.status === 201 && failClosedQuote.submissionLedgerRef.deliveryState === 'Integration Not Configured' && finalOverview.outbox.find((event: any) => event.recordId === failClosedQuote.id)?.state === 'Blocked', 'Runtime connector disable returns to fail-closed state', 'Disabling the quote port immediately returned new submissions to truthful blocked state without losing their durable outbox record.');

    const healthResponse = await request('/health');
    const readinessResponse = await request('/readiness');
    const readiness = await readinessResponse.json();
    assert(healthResponse.status === 200 && healthResponse.headers.get('x-content-type-options') === 'nosniff' && healthResponse.headers.get('x-frame-options') === 'DENY' && Boolean(healthResponse.headers.get('x-correlation-id')) && readinessResponse.status === 200 && readiness.status === 'ready', 'Security headers, correlation and readiness', 'Every response carries baseline security and correlation headers, while readiness verifies storage and required operator credentials.');

    const throttledTarget = `blocked-${Date.now()}@example.test`;
    const failedLogins: Response[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      failedLogins.push(await request('/auth/login', { method: 'POST', body: JSON.stringify({ userId: throttledTarget, password: 'WrongPassword2026!' }) }));
    }
    assert(failedLogins.slice(0, 5).every((response) => response.status === 401) && failedLogins[5].status === 429 && Boolean(failedLogins[5].headers.get('retry-after')), 'Authentication attempt throttling', 'Repeated failed sign-in attempts were bounded and returned a retry window without disabling legitimate sessions.');

    const corruptDataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'brokerpro-corrupt-'));
    const corruptDatabasePath = path.join(corruptDataDirectory, 'db.json');
    const corruptContents = '{ deliberately invalid json';
    fs.writeFileSync(corruptDatabasePath, corruptContents, 'utf8');
    const corruptStartup = spawnSync(process.execPath, ['--import', 'tsx', '--eval', "import('./src/server/db.ts')"], {
      cwd: process.cwd(),
      env: { ...process.env, BROKERPRO_DATA_DIR: corruptDataDirectory },
      encoding: 'utf8',
    });
    const corruptFilePreserved = fs.readFileSync(corruptDatabasePath, 'utf8') === corruptContents;
    fs.rmSync(corruptDataDirectory, { recursive: true, force: true });
    assert(corruptStartup.status !== 0 && corruptFilePreserved, 'Corrupt repository fails closed', 'An unreadable persisted repository aborted startup and its bytes were not silently replaced with defaults.');
  } finally {
    db.resetForTest();
    server.close();
  }

  results.forEach((result) => console.log(`[${result.passed ? 'PASS' : 'FAIL'}] ${result.name}\n       -> ${result.detail}\n`));
  const passed = results.filter((result) => result.passed).length;
  const failed = results.length - passed;
  console.log(`SUMMARY: ${passed} PASSED, ${failed} FAILED.`);
  fs.rmSync(testDataDirectory, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

runPhaseTwoTests();
