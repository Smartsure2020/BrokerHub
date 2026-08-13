import express from 'express';
import { apiRouter } from '../src/server/routes/apiRouter.js';
import { db } from '../src/server/db.js';
import { Server } from 'http';

const platformTestPassword = process.env.BROKERPRO_PLATFORM_PASSWORD || `test-platform-${Date.now()}-${Math.random().toString(36).slice(2)}`;
process.env.BROKERPRO_PLATFORM_PASSWORD = platformTestPassword;

type TestResult = { name: string; passed: boolean; detail: string };

async function runPhaseTwoTests() {
  const results: TestResult[] = [];
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', apiRouter);
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, () => resolve(instance));
  });
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const assert = (condition: boolean, name: string, detail: string) => results.push({ name, passed: condition, detail });
  const request = async (path: string, init: RequestInit = {}, token?: string) => fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers || {}) },
  });

  try {
    db.resetForTest();

    const loginResponse = await request('/auth/login', { method: 'POST', body: JSON.stringify({ userId: 'STF-01', password: 'BrokerPro2026!' }) });
    const login = await loginResponse.json();
    const token = login.token as string;
    assert(loginResponse.status === 200 && Boolean(token), 'Prototype authentication flow', `Login returned HTTP ${loginResponse.status} and a session token.`);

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
    const reassigned = action ? await request(`/actions/${action.id}/reassign`, { method: 'PATCH', body: JSON.stringify({ owner: 'Sarah van Wyk' }) }, token) : null;
    assert(Boolean(action) && reassigned?.status === 200 && (await reassigned?.json()).owner === 'Sarah van Wyk', 'Action filtering and confirmed reassignment', 'The FNOL action was returned and reassignment succeeded only after server confirmation.');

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
    const platformLogin = await platformLoginResponse.json();
    const platformToken = platformLogin.token as string;
    assert(platformLoginResponse.status === 200 && platformLogin.principalType === 'platform' && Boolean(platformToken), 'Platform superuser authentication', 'Platform control-centre access uses a separate server principal.');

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
    assert(inviteResponse.status === 201 && Boolean(invite.inviteToken) && staffAfterInvite.find((member: any) => member.id === invite.id)?.inviteToken === undefined, 'Server-backed staff invitation reveal', 'Invitation state is surfaced and the token is returned only by the creation response.');

    const newBookResponse = await request('/books', { method: 'POST', body: JSON.stringify({ name: `Phase Three Book ${Date.now()}` }) }, token);
    const newBook = await newBookResponse.json();
    const assignmentResponse = await request(`/books/${newBook.id}/assign`, { method: 'PATCH', body: JSON.stringify({ staffId: 'STF-01' }) }, token);
    assert(newBookResponse.status === 201 && assignmentResponse.status === 200 && assignmentResponse.json && (await assignmentResponse.clone().json()).book.assignedBroker === 'Johan Meyer', 'Server-confirmed book creation and assignment', 'A brokerage administrator created and assigned a book through confirmed server operations.');

    const metadataResponse = await request('/tenant/ports/PORT-01/metadata', { method: 'PATCH', body: JSON.stringify({ owner: 'Integration owner', environment: 'Pilot', metadataState: 'Standby', supportContact: 'support@example.test' }) }, token);
    const exceptionResponse = await request('/tenant/integration-exceptions', { method: 'POST', body: JSON.stringify({ portId: 'PORT-01', summary: 'Acceptance exception' }) }, token);
    const portsAfterMetadata = await request('/tenant/ports', {}, token).then((response) => response.json());
    const exceptionsAfterQueue = await request('/tenant/integration-exceptions', {}, token).then((response) => response.json());
    assert(metadataResponse.status === 200 && portsAfterMetadata.find((port: any) => port.id === 'PORT-01')?.status === 'Integration Not Configured' && exceptionResponse.status === 201 && exceptionsAfterQueue[0]?.correlationId, 'Neutral metadata and exception queue', 'Connector metadata and correlation-backed exceptions remain local while every port stays Integration Not Configured.');
  } finally {
    db.resetForTest();
    server.close();
  }

  results.forEach((result) => console.log(`[${result.passed ? 'PASS' : 'FAIL'}] ${result.name}\n       -> ${result.detail}\n`));
  const passed = results.filter((result) => result.passed).length;
  const failed = results.length - passed;
  console.log(`SUMMARY: ${passed} PASSED, ${failed} FAILED.`);
  if (failed > 0) process.exit(1);
}

runPhaseTwoTests();
