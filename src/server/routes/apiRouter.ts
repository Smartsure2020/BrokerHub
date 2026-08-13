import { Router, Response } from 'express';
import { db } from '../db.js';
import { AuthenticatedRequest, tenantAndAuthMiddleware, canAccessBook, createSession, destroySession, setSessionCookies, clearSessionCookies, sessionTokenFromRequest } from '../auth.js';
import { NeutralPortAdapter } from '../adapters/neutralPorts.js';
import { Client, Quote, Claim, DocumentItem, ActionRequiredItem, SubmissionLedgerEntry, StaffMember, DraftItem, PolicyRecord, CommunicationDraft, ActivityEvent, NotificationItem, SLAPreferences, BrokerageWorkspaceRecord, PlatformActivityEntry, ProvisioningReceipt, IntegrationMetadataState, IntegrationException, BookOfBusiness, ExchangeOutboxEvent, ExchangeAcknowledgement, ExchangeStatusEvent, EmailIntakeRecord, ExchangeRecordType, ExchangeOverview, NeutralIntegrationPort } from '../../types.js';
import { SignedDocToken } from '../types.js';
import crypto from 'crypto';
import { hashOpaqueToken, hashPassword, passwordPolicyError, secretMatches, verifyOpaqueToken, verifyPassword } from '../security/credentials.js';
import { AttemptLimiter } from '../security/rateLimit.js';

export const apiRouter = Router();

// Apply Tenant & Authentication Middleware to ALL /api routes
apiRouter.use(tenantAndAuthMiddleware);
apiRouter.use((req: AuthenticatedRequest, res: Response, next) => {
  if (req.isPlatformSuperuser && !req.path.startsWith('/platform/') && !req.path.startsWith('/auth/')) {
    res.status(403).json({ error: 'Brokerage Workspace Required', message: 'Platform operators must use the platform control centre and cannot enter brokerage operational routes.', status: 403 });
    return;
  }
  next();
});

// In-memory active signed tokens for document downloads
const activeDocTokens = new Map<string, SignedDocToken>();

// Helper to remove sensitive fields before sending user data
function sanitizeUser(user: StaffMember): Omit<StaffMember, 'passwordHash' | 'inviteTokenHash'> {
  const { passwordHash, inviteTokenHash, inviteExpiresAt, ...rest } = user;
  return rest;
}

function sanitizePlatformUser(user: any) {
  const { password, ...rest } = user;
  return rest;
}

function platformPasswordMatches(password: unknown): boolean {
  return secretMatches(password, process.env.BROKERPRO_PLATFORM_PASSWORD);
}

const loginLimiter = new AttemptLimiter(5, 15 * 60 * 1000);
const inviteLimiter = new AttemptLimiter(5, 15 * 60 * 1000);

function authAttemptKey(req: AuthenticatedRequest, target: string): string {
  return `${req.ip || req.socket.remoteAddress || 'unknown'}:${target.trim().toLowerCase()}`;
}

export function resetAuthLimitersForTest(): void {
  loginLimiter.resetForTest();
  inviteLimiter.resetForTest();
}

function requirePlatform(req: AuthenticatedRequest, res: Response): boolean {
  if (req.isPlatformSuperuser && req.platformUser) return true;
  res.status(403).json({ error: 'Platform Permission Denied', message: 'Only platform superusers can access the brokerage control centre.', status: 403 });
  return false;
}

function addPlatformActivity(req: AuthenticatedRequest, workspaceId: string, action: string, details: string, correlationId = `COR-PLT-${Date.now()}`): PlatformActivityEntry {
  const actor = req.platformUser!;
  const entry: PlatformActivityEntry = {
    id: `PLAT-ACT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actorId: actor.id,
    actorName: actor.name,
    action,
    workspaceId,
    correlationId,
    details,
  };
  db.update((data) => { data.platformActivity = [entry, ...(data.platformActivity || [])]; });
  return entry;
}

function allowedLifecycleTransitions(current: BrokerageWorkspaceRecord['lifecycleState'], next: BrokerageWorkspaceRecord['lifecycleState']) {
  const transitions: Record<BrokerageWorkspaceRecord['lifecycleState'], BrokerageWorkspaceRecord['lifecycleState'][]> = {
    Draft: ['Pilot', 'Suspended'],
    Pilot: ['Draft', 'Active', 'Suspended'],
    Active: ['Suspended'],
    Suspended: ['Pilot', 'Active'],
  };
  return current === next || transitions[current].includes(next);
}

function addActivity(req: AuthenticatedRequest, event: Omit<ActivityEvent, 'id' | 'timestamp' | 'actorDisplayName' | 'source'> & { source?: ActivityEvent['source'] }) {
  const actor = req.user?.name || 'BrokerPro user';
  const fullEvent: ActivityEvent = {
    id: `EVT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actorDisplayName: actor,
    ...event,
    source: event.source || 'BrokerPro',
  };
  db.update((data) => {
    data.activityEvents = [fullEvent, ...(data.activityEvents || [])];
  });
  return fullEvent;
}

function addNotification(req: AuthenticatedRequest, notification: Omit<NotificationItem, 'id' | 'time' | 'unread'>) {
  const fullNotification: NotificationItem = {
    id: `NOTIF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    time: new Date().toISOString(),
    unread: true,
    ...notification,
  };
  db.update((data) => {
    data.notifications = [fullNotification, ...(data.notifications || [])];
  });
  return fullNotification;
}

function resolveLinkedRecord(linkedRef: string): { bookOfBusinessId?: string; clientName?: string } | undefined {
  const client = db.get('clients').find((item) => item.id === linkedRef);
  if (client) return { bookOfBusinessId: client.bookOfBusinessId, clientName: client.name };
  const quote = db.get('quotes').find((item) => item.id === linkedRef);
  if (quote) return { bookOfBusinessId: quote.bookOfBusinessId, clientName: quote.clientName };
  const claim = db.get('claims').find((item) => item.id === linkedRef);
  if (claim) return { bookOfBusinessId: claim.bookOfBusinessId, clientName: claim.clientName };
  const policy = db.get('policies').find((item) => item.id === linkedRef);
  if (policy) return { bookOfBusinessId: policy.bookOfBusinessId, clientName: policy.clientName };
  return undefined;
}

const exchangePortByRecordType: Record<ExchangeRecordType, ExchangeOutboxEvent['portId']> = {
  quote: 'PORT-01',
  claim: 'PORT-02',
};
const phaseFourPortIds = new Set(['PORT-01', 'PORT-02', 'PORT-04', 'PORT-06']);

function stablePayloadHash(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload || {})).digest('hex');
}

function isPortEnabled(portId: string): boolean {
  return Boolean(process.env.BROKERPRO_CONNECTOR_KEY) && db.get('ports').some((port) => port.id === portId && port.connectionState === 'Enabled');
}

function evaluatedPort(port: NeutralIntegrationPort) {
  return {
    id: port.id,
    name: port.name,
    ...NeutralPortAdapter.getPortStatus(port.name, isPortEnabled(port.id)),
    owner: port.owner,
    environment: port.environment || 'Not selected',
    metadataState: port.metadataState || 'Unconfigured',
    lastCheckedAt: port.lastCheckedAt || '',
    supportContact: port.supportContact || '',
    connectionState: isPortEnabled(port.id) ? 'Enabled' as const : 'Disabled' as const,
  };
}

function requireConnector(req: AuthenticatedRequest, res: Response, portIds: string[]): boolean {
  const configuredKey = process.env.BROKERPRO_CONNECTOR_KEY;
  if (!configuredKey || !portIds.some(isPortEnabled)) {
    res.status(503).json({ error: 'Integration Not Configured', message: 'The requested neutral connector endpoint is disabled.', status: 503 });
    return false;
  }
  const authHeader = req.headers.authorization;
  const suppliedKey = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const supplied = Buffer.from(suppliedKey);
  const expected = Buffer.from(configuredKey);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    res.status(401).json({ error: 'Connector Authentication Required', message: 'A valid neutral connector credential is required.', status: 401 });
    return false;
  }
  return true;
}

function canAccessExchangeBook(req: AuthenticatedRequest, bookOfBusinessId?: string): boolean {
  return Boolean(req.user && canAccessBook(req.user, Boolean(req.isBrokerageAdmin), bookOfBusinessId));
}

function addExternalActivity(event: Omit<ActivityEvent, 'id' | 'timestamp' | 'actorDisplayName' | 'source'>) {
  const fullEvent: ActivityEvent = {
    id: `EVT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actorDisplayName: 'Neutral status feed',
    source: 'External integration',
    ...event,
  };
  db.update((data) => { data.activityEvents = [fullEvent, ...data.activityEvents]; });
  return fullEvent;
}

function addExternalNotification(notification: Omit<NotificationItem, 'id' | 'time' | 'unread'>) {
  const fullNotification: NotificationItem = {
    id: `NOTIF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    time: new Date().toISOString(),
    unread: true,
    ...notification,
  };
  db.update((data) => { data.notifications = [fullNotification, ...data.notifications]; });
  return fullNotification;
}

function createOutboxEvent(recordType: ExchangeRecordType, record: Quote | Claim, ledger: SubmissionLedgerEntry, payloadHash: string, nowIso: string): ExchangeOutboxEvent {
  const enabled = isPortEnabled(exchangePortByRecordType[recordType]);
  return {
    id: `OUT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
    tenantId: ledger.tenantId,
    portId: exchangePortByRecordType[recordType],
    recordType,
    recordId: record.id,
    submissionId: ledger.submissionId,
    bookOfBusinessId: record.bookOfBusinessId!,
    correlationId: ledger.correlationId,
    idempotencyKey: ledger.idempotencyKey,
    payloadHash,
    schemaVersion: '1.0',
    payload: {
      recordId: record.id,
      submissionId: ledger.submissionId,
      recordType,
      clientName: record.clientName,
      category: recordType === 'quote' ? (record as Quote).productLine : (record as Claim).incidentType,
      bookOfBusinessId: record.bookOfBusinessId!,
      documentRefs: db.get('documents').filter((document) => document.linkedRef === record.id).map((document) => document.id),
    },
    state: enabled ? 'Queued' : 'Blocked',
    createdAt: nowIso,
    updatedAt: nowIso,
    attemptCount: 0,
    lastError: enabled ? undefined : 'Integration Not Configured',
  };
}

function updateRecordDelivery(event: ExchangeOutboxEvent, deliveryState: SubmissionLedgerEntry['deliveryState'], brokerStatus: string) {
  db.transaction((data) => {
    if (event.recordType === 'quote') {
      data.quotes = data.quotes.map((record) => record.id === event.recordId && record.submissionLedgerRef
        ? { ...record, submissionLedgerRef: { ...record.submissionLedgerRef, deliveryState, brokerStatus, submissionState: deliveryState === 'Acknowledged' ? 'Acknowledged' : record.submissionLedgerRef.submissionState }, lastActivity: new Date().toISOString() }
        : record);
    } else {
      data.claims = data.claims.map((record) => record.id === event.recordId && record.submissionLedgerRef
        ? { ...record, submissionLedgerRef: { ...record.submissionLedgerRef, deliveryState, brokerStatus, submissionState: deliveryState === 'Acknowledged' ? 'Acknowledged' : record.submissionLedgerRef.submissionState } }
        : record);
    }
  });
}

// 0. AUTHENTICATION & SESSION ENDPOINTS
apiRouter.post('/auth/login', (req: AuthenticatedRequest, res: Response) => {
  const { email, userId, password } = req.body || {};
  const target = String(email || userId || '').trim();

  if (!target) {
    res.status(400).json({ error: 'Bad Request', message: 'Email or userId is required for login.' });
    return;
  }

  const limiterKey = authAttemptKey(req, target);
  const limiterState = loginLimiter.check(limiterKey);
  if (!limiterState.allowed) {
    res.setHeader('Retry-After', String(limiterState.retryAfterSeconds));
    res.status(429).json({ error: 'Too Many Attempts', message: 'Too many sign-in attempts. Wait before trying again.', status: 429 });
    return;
  }

  const staffList = db.get('staff');
  const user = staffList.find((s) => s.id === target || s.email.toLowerCase() === target.toLowerCase());
  const platformUser = db.get('platformUsers').find((s) => s.id === target || s.email.toLowerCase() === target.toLowerCase());

  let passwordMatches = user ? verifyPassword(password, user.passwordHash) : Boolean(platformUser && platformPasswordMatches(password));
  if (user?.id === 'STF-01' && !user.passwordHash && secretMatches(password, process.env.BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD)) {
    const passwordHash = hashPassword(String(password));
    db.set('staff', staffList.map((member) => member.id === user.id ? { ...member, passwordHash, credentialVersion: 1 as const } : member));
    passwordMatches = true;
  }
  if ((!user && !platformUser) || !passwordMatches) {
    loginLimiter.recordFailure(limiterKey);
    db.logAudit({
      tenantId: 'hrs-insurance',
      actorId: user?.id || platformUser?.id || 'anonymous',
      actorName: user?.name || platformUser?.name || target,
      actorRole: user?.role || platformUser?.role || 'None',
      action: 'USER_LOGIN_FAILED',
      targetEntity: 'SessionToken',
      entityRef: target,
      correlationId: `COR-AUTH-${Date.now()}`,
      details: `Failed authentication attempt for target '${target}'. Invalid credentials.`,
      status: 'DENIED',
    });

    res.status(401).json({ error: 'Authentication Failed', message: 'Invalid credentials provided.' });
    return;
  }

  loginLimiter.clear(limiterKey);

  if ((user || platformUser)!.status === 'Suspended') {
    res.status(403).json({ error: 'Account Suspended', message: `Account '${(user || platformUser)!.name}' is suspended.` });
    return;
  }

  if (user?.status === 'Invited') {
    res.status(403).json({ error: 'Invitation Pending', message: `Account '${user.name}' must accept invitation before signing in.` });
    return;
  }

  try {
    const session = createSession((user || platformUser)!.id);
    setSessionCookies(res, session);
    const principal = user || platformUser!;
    db.logAudit({
      tenantId: session.tenantId,
      actorId: principal.id,
      actorName: principal.name,
      actorRole: principal.role,
      action: 'USER_LOGIN_SUCCESS',
      targetEntity: 'SessionToken',
      entityRef: principal.id,
      correlationId: `COR-AUTH-${Date.now()}`,
      details: `User '${principal.name}' successfully authenticated with password. Session token issued.`,
      status: 'SUCCESS',
    });

    res.json({
      user: session.user ? sanitizeUser(session.user) : undefined,
      platformUser: session.platformUser ? sanitizePlatformUser(session.platformUser) : undefined,
      principalType: session.platformUser ? 'platform' : 'brokerage',
      tenantId: session.tenantId,
      expiresAt: new Date(session.expiresAt).toISOString(),
      tenantBranding: session.user ? db.get('tenantBranding') : null,
    });
  } catch (err: any) {
    res.status(400).json({ error: 'Login Error', message: err.message });
  }
});

apiRouter.get('/auth/me', (req: AuthenticatedRequest, res: Response) => {
  res.json({
    user: req.user ? sanitizeUser(req.user) : undefined,
    platformUser: req.platformUser ? sanitizePlatformUser(req.platformUser) : undefined,
    principalType: req.isPlatformSuperuser ? 'platform' : 'brokerage',
    tenantId: req.tenantId,
    isBrokerageAdmin: req.isBrokerageAdmin,
    tenantBranding: db.get('tenantBranding'),
  });
});

apiRouter.post('/auth/logout', (req: AuthenticatedRequest, res: Response) => {
  const token = sessionTokenFromRequest(req);

  if (token) {
    destroySession(token);
  }
  clearSessionCookies(res);

  const actor = req.user || req.platformUser!;
  db.logAudit({
    tenantId: req.tenantId || 'platform',
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: 'USER_LOGOUT',
    targetEntity: 'SessionToken',
    entityRef: actor.id,
    correlationId: `COR-AUTH-${Date.now()}`,
    details: `User '${actor.name}' logged out. Session invalidated.`,
    status: 'SUCCESS',
  });

  res.json({ success: true, message: 'Successfully logged out.' });
});

apiRouter.post('/auth/accept-invite', (req: AuthenticatedRequest, res: Response) => {
  const { email, inviteToken, password } = req.body || {};

  if (!email || !inviteToken || !password) {
    res.status(400).json({ error: 'Bad Request', message: 'Email, invitation token, and password are required to accept an invitation.' });
    return;
  }

  const limiterKey = authAttemptKey(req, String(email));
  const limiterState = inviteLimiter.check(limiterKey);
  if (!limiterState.allowed) {
    res.setHeader('Retry-After', String(limiterState.retryAfterSeconds));
    res.status(429).json({ error: 'Too Many Attempts', message: 'Too many invitation attempts. Wait before trying again.', status: 429 });
    return;
  }

  const policyError = passwordPolicyError(password);
  if (policyError) {
    res.status(400).json({ error: 'Weak Password', message: policyError });
    return;
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const staffList = db.get('staff');
  const member = staffList.find((s) => s.email.toLowerCase() === normalizedEmail);

  if (!member) {
    inviteLimiter.recordFailure(limiterKey);
    res.status(404).json({ error: 'Not Found', message: `No invitation record found for email '${email}'.` });
    return;
  }

  // Strict check: account MUST be in 'Invited' state
  if (member.status !== 'Invited') {
    res.status(403).json({
      error: 'Invitation Invalid',
      message: `Account status for '${email}' is '${member.status}', not 'Invited'. Invitation acceptance denied.`,
    });
    return;
  }

  // Strict token check
  if (!member.inviteTokenHash || !verifyOpaqueToken(inviteToken, member.inviteTokenHash) || !member.inviteExpiresAt || Date.parse(member.inviteExpiresAt) <= Date.now()) {
    inviteLimiter.recordFailure(limiterKey);
    res.status(400).json({ error: 'Invalid Token', message: 'Invalid or expired invitation token.' });
    return;
  }

  inviteLimiter.clear(limiterKey);

  db.transaction((data) => {
    const updatedStaff = data.staff.map((s) =>
      s.id === member.id
        ? { ...s, status: 'Active' as const, passwordHash: hashPassword(password), credentialVersion: 1 as const, inviteTokenHash: undefined, inviteExpiresAt: undefined }
        : s
    );
    data.staff = updatedStaff;
  });

  const updatedMember = db.get('staff').find((s) => s.id === member.id)!;
  const session = createSession(updatedMember.id);
  setSessionCookies(res, session);

  db.logAudit({
    tenantId: 'hrs-insurance',
    actorId: updatedMember.id,
    actorName: updatedMember.name,
    actorRole: updatedMember.role,
    action: 'INVITATION_ACCEPTED',
    targetEntity: 'StaffMembership',
    entityRef: updatedMember.id,
    correlationId: `COR-INV-${Date.now()}`,
    details: `Staff member '${updatedMember.name}' accepted invitation. Account state changed to Active.`,
    status: 'SUCCESS',
  });

  res.json({
    user: sanitizeUser(updatedMember),
    expiresAt: new Date(session.expiresAt).toISOString(),
  });
});

// PLATFORM CONTROL CENTRE. This surface is separate from every brokerage workspace.
apiRouter.get('/platform/workspaces', (req: AuthenticatedRequest, res: Response) => {
  if (!requirePlatform(req, res)) return;
  res.json(db.get('brokerageWorkspaces'));
});

apiRouter.get('/platform/activity', (req: AuthenticatedRequest, res: Response) => {
  if (!requirePlatform(req, res)) return;
  res.json(db.get('platformActivity'));
});

apiRouter.post('/platform/workspaces/onboarding', (req: AuthenticatedRequest, res: Response) => {
  if (!requirePlatform(req, res)) return;
  const body = req.body || {};
  const legalName = String(body.legalName || '').trim();
  const tradingName = String(body.tradingName || '').trim();
  const primaryContactName = String(body.primaryContactName || '').trim();
  const primaryContactEmail = String(body.primaryContactEmail || '').trim().toLowerCase();
  const intendedSubdomain = String(body.intendedSubdomain || '').trim().toLowerCase();
  if (!legalName || !tradingName || !primaryContactName || !primaryContactEmail || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(intendedSubdomain)) {
    res.status(400).json({ error: 'Invalid Onboarding Record', message: 'Legal name, trading name, primary contact and a valid intended subdomain are required.' });
    return;
  }
  if (db.get('brokerageWorkspaces').some((item) => item.intendedSubdomain === intendedSubdomain)) {
    res.status(409).json({ error: 'Subdomain Unavailable', message: `The intended subdomain '${intendedSubdomain}' is already recorded.` });
    return;
  }
  const tenantId = `TEN-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const branding = {
    tenantId,
    brokerageName: tradingName,
    logoUrl: String(body.branding?.logoUrl || ''),
    primaryColor: String(body.branding?.primaryColor || '#000d22'),
    accentColor: String(body.branding?.accentColor || '#0F6E56'),
    coBrandingText: String(body.branding?.coBrandingText || 'Brokerage workspace'),
    subdomain: intendedSubdomain,
    status: 'Draft' as const,
    verifiedDomain: '',
  };
  const workspace: BrokerageWorkspaceRecord = {
    tenantId,
    legalName,
    tradingName,
    primaryContactName,
    primaryContactEmail,
    intendedSubdomain,
    branding,
    plannedBooks: Array.isArray(body.plannedBooks) ? body.plannedBooks.map((item: unknown) => String(item).trim()).filter(Boolean) : [],
    initialAdministratorName: String(body.initialAdministratorName || '').trim(),
    initialAdministratorEmail: String(body.initialAdministratorEmail || '').trim().toLowerCase(),
    initialAdministratorRole: String(body.initialAdministratorRole || 'Brokerage Administrator').trim(),
    lifecycleState: 'Draft',
    createdAt: now,
    updatedAt: now,
  };
  const correlationId = `COR-ONB-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const receipt: ProvisioningReceipt = {
    id: `PROV-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
    workspaceId: tenantId,
    issuedAt: now,
    correlationId,
    result: 'Workspace record created',
    message: 'Workspace record created — activation dependencies outstanding until all required ports and identity steps are configured.',
    activationDependencies: ['Identity setup', 'Required neutral ports', 'Domain and email configuration'],
  };
  db.transaction((data) => {
    data.brokerageWorkspaces = [workspace, ...(data.brokerageWorkspaces || [])];
    data.provisioningReceipts = [receipt, ...(data.provisioningReceipts || [])];
  });
  addPlatformActivity(req, tenantId, 'BROKERAGE_WORKSPACE_CREATED', `Created workspace record for '${tradingName}'. Lifecycle state: Draft. Activation dependencies remain outstanding.`, correlationId);
  db.logAudit({ tenantId: 'platform', actorId: req.platformUser!.id, actorName: req.platformUser!.name, actorRole: req.platformUser!.role, action: 'BROKERAGE_WORKSPACE_CREATED', targetEntity: 'BrokerageWorkspace', entityRef: tenantId, correlationId, details: receipt.message, status: 'SUCCESS' });
  res.status(201).json({ workspace, provisioningReceipt: receipt });
});

apiRouter.patch('/platform/workspaces/:tenantId/lifecycle', (req: AuthenticatedRequest, res: Response) => {
  if (!requirePlatform(req, res)) return;
  const nextState = req.body?.lifecycleState as BrokerageWorkspaceRecord['lifecycleState'];
  const workspace = db.get('brokerageWorkspaces').find((item) => item.tenantId === req.params.tenantId);
  if (!workspace) {
    res.status(404).json({ error: 'Not Found', message: `Brokerage workspace '${req.params.tenantId}' was not found.` });
    return;
  }
  if (!['Draft', 'Pilot', 'Active', 'Suspended'].includes(nextState) || !allowedLifecycleTransitions(workspace.lifecycleState, nextState)) {
    res.status(409).json({ error: 'Invalid Lifecycle Transition', message: `Cannot move workspace '${workspace.tradingName}' from ${workspace.lifecycleState} to ${nextState}.` });
    return;
  }
  const now = new Date().toISOString();
  const updated = { ...workspace, lifecycleState: nextState, updatedAt: now };
  const correlationId = `COR-LIFE-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  db.set('brokerageWorkspaces', db.get('brokerageWorkspaces').map((item) => item.tenantId === workspace.tenantId ? updated : item));
  addPlatformActivity(req, workspace.tenantId, 'BROKERAGE_LIFECYCLE_CHANGED', `Changed '${workspace.tradingName}' from ${workspace.lifecycleState} to ${nextState}.`, correlationId);
  db.logAudit({ tenantId: 'platform', actorId: req.platformUser!.id, actorName: req.platformUser!.name, actorRole: req.platformUser!.role, action: 'BROKERAGE_LIFECYCLE_CHANGED', targetEntity: 'BrokerageWorkspace', entityRef: workspace.tenantId, correlationId, details: `Lifecycle state changed from ${workspace.lifecycleState} to ${nextState}.`, status: 'SUCCESS' });
  res.json(updated);
});

// DRAFTS PERSISTENCE ENDPOINTS
apiRouter.get('/drafts', (req: AuthenticatedRequest, res: Response) => {
  const drafts = db.get('drafts') || [];
  const accessible = drafts.filter(
    (d) => canAccessBook(req.user!, req.isBrokerageAdmin!, d.bookOfBusinessId) && (req.isBrokerageAdmin || d.ownerId === req.user!.id)
  );
  res.json(accessible);
});

apiRouter.post('/drafts', (req: AuthenticatedRequest, res: Response) => {
  const { id, type, title, clientName, bookOfBusinessId, data, version } = req.body;

  if (!title || !bookOfBusinessId) {
    res.status(400).json({ error: 'Bad Request', message: 'Title and bookOfBusinessId are required for draft.' });
    return;
  }

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Cannot save draft for unassigned book of business.' });
    return;
  }

  let savedDraft: DraftItem | null = null;
  let conflictError: { status: number; body: any } | null = null;

  db.transaction((dataState) => {
    if (!dataState.drafts) dataState.drafts = [];

    if (id) {
      const existingIndex = dataState.drafts.findIndex((d) => d.id === id);
      if (existingIndex >= 0) {
        const existing = dataState.drafts[existingIndex];

        // 1. Authorize existing draft's book access
        if (!canAccessBook(req.user!, req.isBrokerageAdmin!, existing.bookOfBusinessId)) {
          conflictError = {
            status: 403,
            body: { error: 'Book Permission Denied', message: `Cannot modify existing draft in book ${existing.bookOfBusinessId}.` },
          };
          return;
        }

        // 2. Authorize existing draft's ownership (must be owner or admin)
        if (!req.isBrokerageAdmin && existing.ownerId !== req.user!.id) {
          conflictError = {
            status: 403,
            body: { error: 'Draft Ownership Denied', message: 'Cannot modify draft owned by another user.' },
          };
          return;
        }

        // 3. Optimistic Concurrency Check
        if (version !== undefined && Number(version) <= existing.version) {
          conflictError = {
            status: 409,
            body: {
              error: 'Version Conflict',
              message: `Stale draft update rejected. Provided version (${version}) <= current version (${existing.version}).`,
            },
          };
          return;
        }

        savedDraft = {
          ...existing,
          title,
          clientName: clientName || existing.clientName,
          bookOfBusinessId,
          data,
          updatedAt: new Date().toISOString(),
          version: existing.version + 1,
        };
        dataState.drafts[existingIndex] = savedDraft;
        return;
      }
    }

    const draftId = id || `DRAFT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    savedDraft = {
      id: draftId,
      type: type || 'quote',
      title,
      clientName: clientName || 'Untitled Client',
      bookOfBusinessId,
      ownerId: req.user!.id,
      data,
      updatedAt: new Date().toISOString(),
      version: 1,
    };
    dataState.drafts.push(savedDraft);
  });

  if (conflictError) {
    res.status(conflictError.status).json(conflictError.body);
    return;
  }

  res.json(savedDraft);
});

apiRouter.delete('/drafts/:id', (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const drafts = db.get('drafts') || [];
  const draft = drafts.find((d) => d.id === id);

  if (!draft) {
    res.status(404).json({ error: 'Not Found', message: `Draft ${id} not found.` });
    return;
  }

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, draft.bookOfBusinessId) || (!req.isBrokerageAdmin && draft.ownerId !== req.user!.id)) {
    res.status(403).json({ error: 'Permission Denied', message: 'Cannot delete draft without book and ownership permission.' });
    return;
  }

  db.transaction((dataState) => {
    dataState.drafts = (dataState.drafts || []).filter((d) => d.id !== id);
  });

  res.json({ success: true, message: `Draft ${id} deleted.` });
});

// 1. TENANT BRANDING
apiRouter.get('/tenant/branding', (req: AuthenticatedRequest, res: Response) => {
  res.json(db.get('tenantBranding'));
});

apiRouter.put('/tenant/branding', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    db.logAudit({
      tenantId: req.tenantId!,
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'TENANT_BRANDING_UPDATE_UNAUTHORIZED',
      targetEntity: 'TenantBranding',
      entityRef: req.tenantId!,
      correlationId: `COR-${Date.now()}`,
      details: 'Non-admin user attempted to modify tenant branding.',
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Permission Denied',
      message: 'Only Brokerage Administrators can update tenant branding.',
      status: 403,
    });
    return;
  }

  const { brokerageName, primaryColor, accentColor, coBrandingText, logoUrl } = req.body;
  const current = db.get('tenantBranding');

  const sanitizedBranding = {
    ...current,
    brokerageName: brokerageName || current.brokerageName,
    primaryColor: primaryColor || current.primaryColor,
    accentColor: accentColor || current.accentColor,
    coBrandingText: coBrandingText || current.coBrandingText,
    logoUrl: logoUrl || current.logoUrl,
    tenantId: 'hrs-insurance', // Immutable tenant ID
  };

  db.set('tenantBranding', sanitizedBranding);

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'TENANT_BRANDING_UPDATED',
    targetEntity: 'TenantBranding',
    entityRef: 'hrs-insurance',
    correlationId: (req.headers['x-correlation-id'] as string) || `COR-${Date.now()}`,
    details: `Updated tenant branding for ${sanitizedBranding.brokerageName}.`,
    status: 'SUCCESS',
  });

  res.json({ success: true, branding: sanitizedBranding });
});

// 2. NEUTRAL INTEGRATION PORTS
apiRouter.get('/tenant/ports', (req: AuthenticatedRequest, res: Response) => {
  const portsList = db.get('ports');
  const evaluatedPorts = portsList.map(evaluatedPort);
  res.json(evaluatedPorts);
});

apiRouter.patch('/tenant/ports/:id/metadata', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can update connector metadata.' });
    return;
  }
  const existing = db.get('ports').find((port) => port.id === req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Not Found', message: `Integration port '${req.params.id}' was not found.` });
    return;
  }
  const metadataState = ['Unconfigured', 'Standby', 'Exception'].includes(req.body?.metadataState) ? req.body.metadataState as IntegrationMetadataState : existing.metadataState || 'Unconfigured';
  const updated = { ...existing, owner: String(req.body?.owner || ''), environment: ['Not selected', 'Sandbox', 'Pilot', 'Production'].includes(req.body?.environment) ? req.body.environment : 'Not selected', metadataState, lastCheckedAt: new Date().toISOString(), supportContact: String(req.body?.supportContact || '') };
  db.set('ports', db.get('ports').map((port) => port.id === existing.id ? updated : port));
  db.logAudit({ tenantId: req.tenantId!, actorId: req.user!.id, actorName: req.user!.name, actorRole: req.user!.role, action: 'INTEGRATION_METADATA_UPDATED', targetEntity: 'NeutralIntegrationPort', entityRef: existing.id, correlationId: `COR-PORT-${Date.now()}`, details: `Updated configuration metadata for '${existing.name}'. Connection state remains ${updated.connectionState || 'Disabled'}.`, status: 'SUCCESS' });
  res.json(evaluatedPort(updated));
});

apiRouter.patch('/tenant/ports/:id/connection', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can change connector connection state.' });
    return;
  }
  const existing = db.get('ports').find((port) => port.id === req.params.id);
  if (!existing || !phaseFourPortIds.has(existing.id)) {
    res.status(400).json({ error: 'Unsupported Connector', message: 'This port is not available in the Phase 4 neutral exchange.' });
    return;
  }
  const enabled = req.body?.enabled === true;
  if (enabled) {
    if (!process.env.BROKERPRO_CONNECTOR_KEY) {
      res.status(503).json({ error: 'Connector Credential Missing', message: 'BROKERPRO_CONNECTOR_KEY must be configured before this neutral endpoint can be enabled.' });
      return;
    }
    if (!existing.owner || !existing.supportContact || !existing.environment || existing.environment === 'Not selected' || existing.metadataState !== 'Standby') {
      res.status(409).json({ error: 'Connector Metadata Incomplete', message: 'Owner, support contact, environment and Standby metadata state are required before enabling this endpoint.' });
      return;
    }
  }
  const updated: NeutralIntegrationPort = {
    ...existing,
    connectionState: enabled ? 'Enabled' : 'Disabled',
    status: enabled ? 'Configured' : 'Integration Not Configured',
    lastCheckedAt: new Date().toISOString(),
  };
  db.set('ports', db.get('ports').map((port) => port.id === updated.id ? updated : port));
  db.logAudit({ tenantId: req.tenantId!, actorId: req.user!.id, actorName: req.user!.name, actorRole: req.user!.role, action: enabled ? 'NEUTRAL_CONNECTOR_ENABLED' : 'NEUTRAL_CONNECTOR_DISABLED', targetEntity: 'NeutralIntegrationPort', entityRef: updated.id, correlationId: `COR-PORT-${Date.now()}`, details: `${updated.name} was ${enabled ? 'enabled' : 'disabled'}. Delivery still requires a connector acknowledgement.`, status: 'SUCCESS' });
  res.json(evaluatedPort(updated));
});

apiRouter.get('/tenant/integration-exceptions', (req: AuthenticatedRequest, res: Response) => {
  res.json(db.get('integrationExceptions') || []);
});

apiRouter.post('/tenant/integration-exceptions', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can queue integration exceptions.' });
    return;
  }
  const port = db.get('ports').find((item) => item.id === req.body?.portId);
  if (!port || !req.body?.summary) {
    res.status(400).json({ error: 'Bad Request', message: 'A valid port and exception summary are required.' });
    return;
  }
  const exception: IntegrationException = { id: `INT-EX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`, portId: port.id, correlationId: `COR-INT-${crypto.randomBytes(5).toString('hex').toUpperCase()}`, occurredAt: new Date().toISOString(), summary: String(req.body.summary), state: 'Open' };
  db.set('integrationExceptions', [exception, ...(db.get('integrationExceptions') || [])]);
  db.logAudit({ tenantId: req.tenantId!, actorId: req.user!.id, actorName: req.user!.name, actorRole: req.user!.role, action: 'INTEGRATION_EXCEPTION_QUEUED', targetEntity: 'IntegrationException', entityRef: exception.id, correlationId: exception.correlationId, details: `Queued an exception for '${port.name}'. No message or record was delivered externally.`, status: 'SUCCESS' });
  res.status(201).json(exception);
});

apiRouter.patch('/tenant/integration-exceptions/:id/state', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can update integration exception state.' });
    return;
  }
  if (!['Open', 'Acknowledged', 'Resolved'].includes(req.body?.state)) {
    res.status(400).json({ error: 'Bad Request', message: 'Exception state must be Open, Acknowledged or Resolved.' });
    return;
  }
  const existing = db.get('integrationExceptions').find((item) => item.id === req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Not Found', message: `Integration exception '${req.params.id}' was not found.` });
    return;
  }
  const updated = { ...existing, state: req.body.state };
  db.set('integrationExceptions', db.get('integrationExceptions').map((item) => item.id === existing.id ? updated : item));
  res.json(updated);
});

// 2A. PHASE 4 NEUTRAL SUBMISSION EXCHANGE
apiRouter.get('/exchange/overview', (req: AuthenticatedRequest, res: Response) => {
  const outbox = db.get('exchangeOutbox').filter((event) => canAccessExchangeBook(req, event.bookOfBusinessId));
  const visibleIds = new Set(outbox.map((event) => event.id));
  const acknowledgements = db.get('exchangeAcknowledgements').filter((event) => visibleIds.has(event.outboxEventId));
  const statusEvents = db.get('exchangeStatusEvents').filter((event) => canAccessExchangeBook(req, event.bookOfBusinessId));
  const emailIntake = db.get('emailIntakeRecords').filter((event) => event.bookOfBusinessId ? canAccessExchangeBook(req, event.bookOfBusinessId) : Boolean(req.isBrokerageAdmin));
  const count = (state: ExchangeOutboxEvent['state']) => outbox.filter((event) => event.state === state).length;
  const unmatchedEmail = emailIntake.filter((event) => event.state === 'Unmatched').length;
  const summary: ExchangeOverview['summary'] = {
    total: outbox.length,
    blocked: count('Blocked'),
    queued: count('Queued'),
    awaitingAcknowledgement: count('Awaiting Acknowledgement'),
    acknowledged: count('Acknowledged'),
    failed: count('Failed'),
    reconciliationRequired: count('Reconciliation Required'),
    unmatchedEmail,
    attentionRequired: count('Blocked') + count('Awaiting Acknowledgement') + count('Failed') + count('Reconciliation Required') + unmatchedEmail,
  };
  res.json({ summary, outbox, acknowledgements, statusEvents, emailIntake } satisfies ExchangeOverview);
});

apiRouter.post('/exchange/reconcile', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can run exchange reconciliation.' });
    return;
  }
  const timeoutMinutes = Math.max(1, Number(process.env.BROKERPRO_ACK_TIMEOUT_MINUTES || 15));
  const cutoff = Date.now() - timeoutMinutes * 60 * 1000;
  const changed: string[] = [];
  db.transaction((data) => {
    data.exchangeOutbox = data.exchangeOutbox.map((event) => {
      if (event.state === 'Awaiting Acknowledgement' && new Date(event.lastAttemptAt || event.updatedAt).getTime() < cutoff) {
        changed.push(event.id);
        return { ...event, state: 'Reconciliation Required' as const, updatedAt: new Date().toISOString(), lastError: `No acknowledgement within ${timeoutMinutes} minutes` };
      }
      return event;
    });
  });
  changed.forEach((eventId) => {
    const event = db.get('exchangeOutbox').find((item) => item.id === eventId)!;
    updateRecordDelivery(event, 'Reconciliation Required', 'Reconciliation required');
  });
  db.logAudit({ tenantId: req.tenantId!, actorId: req.user!.id, actorName: req.user!.name, actorRole: req.user!.role, action: 'EXCHANGE_RECONCILIATION_RUN', targetEntity: 'ExchangeOutbox', entityRef: changed.join(',') || 'none', correlationId: `COR-REC-${Date.now()}`, details: `Reconciliation checked acknowledgements and flagged ${changed.length} event(s).`, status: 'SUCCESS' });
  res.json({ checked: db.get('exchangeOutbox').length, flagged: changed.length, eventIds: changed });
});

apiRouter.post('/exchange/outbox/:id/requeue', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can requeue exchange events.' });
    return;
  }
  const event = db.get('exchangeOutbox').find((item) => item.id === req.params.id);
  if (!event) {
    res.status(404).json({ error: 'Not Found', message: `Exchange event '${req.params.id}' was not found.` });
    return;
  }
  if (!canAccessExchangeBook(req, event.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'The exchange event belongs to an inaccessible book.' });
    return;
  }
  if (!isPortEnabled(event.portId)) {
    res.status(503).json({ error: 'Integration Not Configured', message: 'Enable the relevant neutral submission port before requeueing this event.' });
    return;
  }
  if (event.state === 'Acknowledged') {
    res.status(409).json({ error: 'Already Acknowledged', message: 'An acknowledged event cannot be requeued.' });
    return;
  }
  const updated: ExchangeOutboxEvent = { ...event, state: 'Queued', updatedAt: new Date().toISOString(), lastError: undefined };
  db.set('exchangeOutbox', db.get('exchangeOutbox').map((item) => item.id === updated.id ? updated : item));
  updateRecordDelivery(updated, 'Queued', 'Queued for neutral handoff');
  db.logAudit({ tenantId: req.tenantId!, actorId: req.user!.id, actorName: req.user!.name, actorRole: req.user!.role, action: 'EXCHANGE_EVENT_REQUEUED', targetEntity: 'ExchangeOutboxEvent', entityRef: updated.id, correlationId: updated.correlationId, details: `Requeued ${updated.recordType} submission ${updated.submissionId}.`, status: 'SUCCESS' });
  res.json(updated);
});

apiRouter.post('/exchange/connector/outbox/claim', (req: AuthenticatedRequest, res: Response) => {
  const requestedTypes = (Array.isArray(req.body?.recordTypes) ? req.body.recordTypes : ['quote', 'claim']).filter((value: unknown): value is ExchangeRecordType => value === 'quote' || value === 'claim');
  const portIds = requestedTypes.map((type) => exchangePortByRecordType[type]);
  if (!requestedTypes.length || !requireConnector(req, res, portIds)) return;
  const limit = Math.min(50, Math.max(1, Number(req.body?.limit || 10)));
  const claimedIds = db.get('exchangeOutbox').filter((event) => requestedTypes.includes(event.recordType) && event.state === 'Queued' && isPortEnabled(event.portId)).slice(0, limit).map((event) => event.id);
  const claimedIdSet = new Set(claimedIds);
  const now = new Date().toISOString();
  db.transaction((data) => {
    data.exchangeOutbox = data.exchangeOutbox.map((event) => claimedIdSet.has(event.id) ? { ...event, state: 'Awaiting Acknowledgement', attemptCount: event.attemptCount + 1, lastAttemptAt: now, updatedAt: now, lastError: undefined } : event);
  });
  const claimed = db.get('exchangeOutbox').filter((event) => claimedIdSet.has(event.id));
  claimed.forEach((event) => updateRecordDelivery(event, 'Awaiting Acknowledgement', 'Awaiting processing acknowledgement'));
  res.json({ events: claimed, claimedAt: now });
});

apiRouter.post('/exchange/connector/acknowledgements', (req: AuthenticatedRequest, res: Response) => {
  const event = db.get('exchangeOutbox').find((item) => item.id === req.body?.outboxEventId);
  const portId = event?.portId || 'PORT-01';
  if (!requireConnector(req, res, [portId])) return;
  const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
  const externalReference = String(req.body?.externalReference || '').trim();
  if (!event || !idempotencyKey || !externalReference) {
    res.status(400).json({ error: 'Invalid Acknowledgement', message: 'A valid outbox event, idempotency key and external reference are required.' });
    return;
  }
  const acknowledgedAt = String(req.body?.acknowledgedAt || new Date().toISOString());
  const payloadHash = stablePayloadHash({ outboxEventId: event.id, externalReference, acknowledgedAt });
  const existing = db.get('exchangeAcknowledgements').find((item) => item.idempotencyKey === idempotencyKey);
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      res.status(409).json({ error: 'Idempotency Conflict', message: 'The acknowledgement idempotency key was reused with a different payload.' });
      return;
    }
    res.json({ duplicate: true, acknowledgement: existing });
    return;
  }
  if (!['Awaiting Acknowledgement', 'Reconciliation Required'].includes(event.state)) {
    res.status(409).json({ error: 'Event Not Claimed', message: 'The outbox event must be claimed before an acknowledgement can be recorded.' });
    return;
  }
  const acknowledgement: ExchangeAcknowledgement = {
    id: `ACK-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
    tenantId: event.tenantId,
    outboxEventId: event.id,
    recordId: event.recordId,
    bookOfBusinessId: event.bookOfBusinessId,
    correlationId: event.correlationId,
    idempotencyKey,
    payloadHash,
    externalReference,
    acknowledgedAt,
    receivedAt: new Date().toISOString(),
  };
  db.transaction((data) => {
    data.exchangeAcknowledgements = [acknowledgement, ...data.exchangeAcknowledgements];
    data.exchangeOutbox = data.exchangeOutbox.map((item) => item.id === event.id ? { ...item, state: 'Acknowledged', acknowledgedAt, externalReference, updatedAt: acknowledgement.receivedAt, lastError: undefined } : item);
  });
  updateRecordDelivery(event, 'Acknowledged', 'Processing acknowledgement received');
  addExternalActivity({ eventType: 'Processing acknowledgement received', description: `Acknowledgement ${acknowledgement.id} was recorded for ${event.recordId}.`, linkedRef: event.recordId, correlationRef: event.correlationId, bookOfBusinessId: event.bookOfBusinessId });
  addExternalNotification({ title: 'Processing acknowledgement received', description: `${event.recordId} has acknowledgement reference ${externalReference}.`, type: 'success', linkedRef: event.recordId, linkedType: event.recordType, bookOfBusinessId: event.bookOfBusinessId });
  db.logAudit({ tenantId: event.tenantId, actorId: 'neutral-connector', actorName: 'Neutral connector', actorRole: 'Connector', action: 'EXCHANGE_ACKNOWLEDGEMENT_RECORDED', targetEntity: 'ExchangeOutboxEvent', entityRef: event.id, correlationId: event.correlationId, details: `Recorded processing acknowledgement '${externalReference}'.`, status: 'SUCCESS' });
  res.status(201).json({ duplicate: false, acknowledgement });
});

apiRouter.post('/exchange/connector/status-events', (req: AuthenticatedRequest, res: Response) => {
  if (!requireConnector(req, res, ['PORT-04'])) return;
  const recordType = req.body?.recordType as ExchangeRecordType;
  const recordId = String(req.body?.recordId || '');
  const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
  const sequence = Number(req.body?.sequence);
  const status = String(req.body?.status || '');
  const allowedQuoteStatuses: Quote['status'][] = ['Awaiting broker information', 'Ready for internal review', 'Under review', 'Terms received', 'Client review', 'Accepted', 'Declined', 'Closed'];
  const allowedClaimStatuses: Claim['status'][] = ['Awaiting evidence', 'Ready for internal review', 'Under review', 'Update available', 'In assessment', 'Closed'];
  const record = recordType === 'quote' ? db.get('quotes').find((item) => item.id === recordId) : recordType === 'claim' ? db.get('claims').find((item) => item.id === recordId) : undefined;
  if (!record || !idempotencyKey || !Number.isInteger(sequence) || sequence < 1 || (recordType === 'quote' ? !allowedQuoteStatuses.includes(status as Quote['status']) : !allowedClaimStatuses.includes(status as Claim['status']))) {
    res.status(400).json({ error: 'Invalid Status Event', message: 'Record type, record, positive sequence, idempotency key and broker-safe status are required.' });
    return;
  }
  const outbox = db.get('exchangeOutbox').find((event) => event.recordId === recordId);
  if (!outbox || outbox.state !== 'Acknowledged') {
    res.status(409).json({ error: 'Acknowledgement Required', message: 'A processing acknowledgement must be recorded before status updates are accepted.' });
    return;
  }
  const occurredAt = String(req.body?.occurredAt || new Date().toISOString());
  const externalReference = req.body?.externalReference ? String(req.body.externalReference) : undefined;
  const payloadHash = stablePayloadHash({ recordType, recordId, sequence, status, occurredAt, externalReference });
  const existing = db.get('exchangeStatusEvents').find((event) => event.idempotencyKey === idempotencyKey);
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      res.status(409).json({ error: 'Idempotency Conflict', message: 'The status-event idempotency key was reused with a different payload.' });
      return;
    }
    res.json({ duplicate: true, event: existing });
    return;
  }
  const previousSequence = Math.max(0, ...db.get('exchangeStatusEvents').filter((event) => event.recordId === recordId && event.disposition === 'Applied').map((event) => event.sequence));
  const disposition: ExchangeStatusEvent['disposition'] = sequence <= previousSequence ? 'Stale' : 'Applied';
  const statusEvent: ExchangeStatusEvent = {
    id: `STS-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
    tenantId: outbox.tenantId,
    recordType,
    recordId,
    bookOfBusinessId: outbox.bookOfBusinessId,
    correlationId: outbox.correlationId,
    idempotencyKey,
    payloadHash,
    externalReference,
    sequence,
    status,
    occurredAt,
    receivedAt: new Date().toISOString(),
    disposition,
  };
  db.transaction((data) => {
    data.exchangeStatusEvents = [statusEvent, ...data.exchangeStatusEvents];
    if (disposition === 'Applied' && recordType === 'quote') data.quotes = data.quotes.map((item) => item.id === recordId ? { ...item, status: status as Quote['status'], lastActivity: statusEvent.receivedAt } : item);
    if (disposition === 'Applied' && recordType === 'claim') data.claims = data.claims.map((item) => item.id === recordId ? { ...item, status: status as Claim['status'] } : item);
  });
  if (disposition === 'Applied') {
    addExternalActivity({ eventType: 'Status update received', description: `${recordId} changed to '${status}'.`, linkedRef: recordId, correlationRef: outbox.correlationId, bookOfBusinessId: outbox.bookOfBusinessId });
    addExternalNotification({ title: 'Status update received', description: `${recordId} is now ${status}.`, type: 'info', linkedRef: recordId, linkedType: recordType, bookOfBusinessId: outbox.bookOfBusinessId });
  }
  db.logAudit({ tenantId: outbox.tenantId, actorId: 'neutral-status-feed', actorName: 'Neutral status feed', actorRole: 'Connector', action: disposition === 'Applied' ? 'STATUS_EVENT_APPLIED' : 'STALE_STATUS_EVENT_RECORDED', targetEntity: recordType === 'quote' ? 'Quote' : 'Claim', entityRef: recordId, correlationId: outbox.correlationId, details: `Status event sequence ${sequence} was ${disposition.toLowerCase()}.`, status: disposition === 'Applied' ? 'SUCCESS' : 'DENIED' });
  res.status(disposition === 'Applied' ? 201 : 202).json({ duplicate: false, event: statusEvent });
});

apiRouter.post('/exchange/connector/email-intake', (req: AuthenticatedRequest, res: Response) => {
  if (!requireConnector(req, res, ['PORT-06'])) return;
  if (req.body?.body || req.body?.bodyText || req.body?.html) {
    res.status(400).json({ error: 'Email Body Rejected', message: 'Phase 4 accepts reconciliation metadata only; email message bodies are not accepted.' });
    return;
  }
  const messageId = String(req.body?.messageId || '').trim();
  const idempotencyKey = String(req.body?.idempotencyKey || messageId).trim();
  const subject = String(req.body?.subject || '').trim();
  const senderDisplay = String(req.body?.senderDisplay || '').trim();
  const receivedAt = String(req.body?.receivedAt || new Date().toISOString());
  if (!messageId || !idempotencyKey || !subject) {
    res.status(400).json({ error: 'Invalid Email Intake', message: 'Message ID, idempotency key and subject metadata are required. Email bodies are not accepted.' });
    return;
  }
  const payloadHash = stablePayloadHash({ messageId, subject, senderDisplay, receivedAt, linkedRecordId: req.body?.linkedRecordId || '' });
  const existing = db.get('emailIntakeRecords').find((event) => event.idempotencyKey === idempotencyKey || event.messageId === messageId);
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      res.status(409).json({ error: 'Idempotency Conflict', message: 'The email-intake identifier was reused with different metadata.' });
      return;
    }
    res.json({ duplicate: true, emailIntake: existing });
    return;
  }
  const explicitReference = String(req.body?.linkedRecordId || '').trim();
  const detectedReference = explicitReference || subject.match(/(?:SUB-HRS-(?:CLM-)?\d{4}-[A-Z0-9]+|(?:QT|CLM)-\d{4}-[A-Z0-9]+)/i)?.[0]?.toUpperCase() || '';
  const quote = db.get('quotes').find((item) => item.id === detectedReference || item.submissionLedgerRef?.submissionId === detectedReference);
  const claim = db.get('claims').find((item) => item.id === detectedReference || item.submissionLedgerRef?.submissionId === detectedReference);
  const policy = db.get('policies').find((item) => item.id === detectedReference || item.policyNumber === detectedReference);
  const client = db.get('clients').find((item) => item.id === detectedReference);
  const linked = quote || claim || policy || client;
  const linkedRecordType: EmailIntakeRecord['linkedRecordType'] | undefined = quote ? 'quote' : claim ? 'claim' : policy ? 'policy' : client ? 'client' : undefined;
  const correlationId = quote?.submissionLedgerRef?.correlationId || claim?.submissionLedgerRef?.correlationId || `COR-EML-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const emailIntake: EmailIntakeRecord = {
    id: `EML-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
    tenantId: 'hrs-insurance',
    messageId,
    idempotencyKey,
    payloadHash,
    correlationId,
    subject,
    senderDisplay,
    receivedAt,
    recordedAt: new Date().toISOString(),
    linkedRecordId: linked?.id,
    linkedRecordType,
    bookOfBusinessId: linked?.bookOfBusinessId,
    state: linked ? 'Matched' : 'Unmatched',
  };
  db.transaction((data) => {
    data.emailIntakeRecords = [emailIntake, ...data.emailIntakeRecords];
    if (!linked) data.integrationExceptions = [{ id: `INT-EX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`, portId: 'PORT-06', correlationId, occurredAt: emailIntake.recordedAt, summary: `Unmatched email intake metadata: ${subject}`, state: 'Open' }, ...data.integrationExceptions];
  });
  if (linked && linkedRecordType) {
    addExternalActivity({ eventType: 'Email intake matched', description: `Email metadata '${subject}' was matched to ${linked.id}.`, linkedRef: linked.id, correlationRef: correlationId, bookOfBusinessId: linked.bookOfBusinessId });
    addExternalNotification({ title: 'Email intake matched', description: `New email metadata was matched to ${linked.id}.`, type: 'info', linkedRef: linked.id, linkedType: linkedRecordType, bookOfBusinessId: linked.bookOfBusinessId });
  }
  db.logAudit({ tenantId: 'hrs-insurance', actorId: 'neutral-email-intake', actorName: 'Neutral email intake', actorRole: 'Connector', action: linked ? 'EMAIL_INTAKE_MATCHED' : 'EMAIL_INTAKE_UNMATCHED', targetEntity: 'EmailIntakeRecord', entityRef: emailIntake.id, correlationId, details: linked ? `Matched message metadata to ${linked.id}.` : 'Recorded unmatched message metadata for reconciliation.', status: linked ? 'SUCCESS' : 'DENIED' });
  res.status(201).json({ duplicate: false, emailIntake });
});

// 3. STAFF & MEMBERSHIP MANAGEMENT
apiRouter.get('/staff', (req: AuthenticatedRequest, res: Response) => {
  res.json(db.get('staff').map(sanitizeUser));
});

apiRouter.post('/staff/invite', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    db.logAudit({
      tenantId: req.tenantId!,
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'INVITE_STAFF_UNAUTHORIZED',
      targetEntity: 'StaffMember',
      entityRef: req.body.email || 'unknown',
      correlationId: `COR-${Date.now()}`,
      details: 'Non-admin user attempted to invite staff.',
      status: 'DENIED',
    });
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can invite staff members.' });
    return;
  }

  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const role = req.body?.role as StaffMember['role'];
  const assignedBooks = Array.isArray(req.body?.assignedBooks) ? req.body.assignedBooks.map(String) : [];
  const staffList = db.get('staff');

  const permittedRoles = new Set<StaffMember['role']>(['Senior Commercial Broker', 'Claims Liaison', 'Brokerage Administrator (HRS)', 'Brokerage Operations Manager', 'Auditor / Read-Only']);
  const knownBookIds = new Set(db.get('books').map((book) => book.id));
  if (!name || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !permittedRoles.has(role) || assignedBooks.length === 0 || assignedBooks.some((bookId) => !knownBookIds.has(bookId))) {
    res.status(400).json({ error: 'Invalid Invitation', message: 'Name, valid email, permitted role and at least one confirmed book are required.' });
    return;
  }

  if (staffList.some((s) => s.email.toLowerCase() === email)) {
    res.status(400).json({ error: 'Duplicate Email', message: `Staff account with email '${email}' already exists.` });
    return;
  }

  const inviteToken = `INV-TOK-${crypto.randomBytes(16).toString('hex')}`;
  const inviteExpiresAt = new Date(Date.now() + 72 * 3600 * 1000).toISOString();

  const newStaff: StaffMember = {
    id: `STF-0${staffList.length + 1}`,
    name,
    email,
    role,
    assignedBooks,
    status: 'Invited',
    inviteTokenHash: hashOpaqueToken(inviteToken),
    inviteExpiresAt,
    quotesCount: 0,
    quotesCapacityPct: 0,
    claimsCount: 0,
    claimsCapacityPct: 0,
    dueTodayCount: 0,
  };

  db.set('staff', [newStaff, ...staffList]);

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'STAFF_INVITED',
    targetEntity: 'StaffMember',
    entityRef: newStaff.id,
    correlationId: `COR-${Date.now()}`,
    details: `Invited new staff member '${newStaff.name}' (${newStaff.email}) as ${newStaff.role}. Status: Invited. Invitation secret was revealed once and expires at ${inviteExpiresAt}.`,
    status: 'SUCCESS',
  });

  res.status(201).json({ ...sanitizeUser(newStaff), inviteToken, inviteExpiresAt });
});

apiRouter.patch('/staff/:id/status', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can update staff membership status.' });
    return;
  }

  const { id } = req.params;
  const status = req.body?.status as StaffMember['status'];

  if (status !== 'Active' && status !== 'Suspended') {
    res.status(400).json({ error: 'Invalid Status', message: 'Membership controls can activate credentialed accounts or suspend access. Invitations are created through the invitation workflow.' });
    return;
  }

  const staffList = db.get('staff');
  const existingMember = staffList.find((member) => member.id === id);
  if (!existingMember) {
    res.status(404).json({ error: 'Not Found', message: `Staff member ${id} not found.` });
    return;
  }
  if (existingMember.id === req.user!.id && status === 'Suspended') {
    res.status(409).json({ error: 'Self Suspension Denied', message: 'Administrators cannot suspend their own active session.' });
    return;
  }
  if (status === 'Active' && !existingMember.passwordHash) {
    res.status(409).json({ error: 'Credential Required', message: 'The account must accept a valid invitation and establish a credential before activation.' });
    return;
  }
  let updatedMember: StaffMember | null = null;

  const nextStaff = staffList.map((s) => {
    if (s.id === id) {
      updatedMember = { ...s, status };
      return updatedMember;
    }
    return s;
  });

  db.set('staff', nextStaff);

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'STAFF_STATUS_UPDATED',
    targetEntity: 'StaffMember',
    entityRef: id,
    correlationId: `COR-${Date.now()}`,
    details: `Changed staff member status for '${(updatedMember as StaffMember).name}' to '${status}'.`,
    status: 'SUCCESS',
  });

  res.json(sanitizeUser(updatedMember));
});

// 4. BOOKS OF BUSINESS
apiRouter.get('/books', (req: AuthenticatedRequest, res: Response) => {
  const books = db.get('books');
  const accessibleBooks = books.filter((b) => (b.tenantId || 'hrs-insurance') === req.tenantId && canAccessBook(req.user!, req.isBrokerageAdmin!, b.id));
  res.json(accessibleBooks);
});

apiRouter.post('/books', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can create books of business.' });
    return;
  }
  const name = String(req.body?.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Bad Request', message: 'A book name is required.' });
    return;
  }
  if (db.get('books').some((book) => (book.tenantId || 'hrs-insurance') === req.tenantId && book.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: 'Duplicate Book', message: `A book named '${name}' already exists in this brokerage.` });
    return;
  }
  const book: BookOfBusiness = { id: `BOK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, tenantId: req.tenantId, name, clientCount: 0, totalSumInsured: 0, assignedBroker: '' };
  db.set('books', [book, ...db.get('books')]);
  db.logAudit({ tenantId: req.tenantId!, actorId: req.user!.id, actorName: req.user!.name, actorRole: req.user!.role, action: 'BOOK_CREATED', targetEntity: 'BookOfBusiness', entityRef: book.id, correlationId: `COR-BOOK-${Date.now()}`, details: `Created book of business '${book.name}'.`, status: 'SUCCESS' });
  res.status(201).json(book);
});

apiRouter.patch('/books/:id/assign', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can assign books of business.' });
    return;
  }
  const book = db.get('books').find((item) => item.id === req.params.id && (item.tenantId || 'hrs-insurance') === req.tenantId);
  const staff = db.get('staff').find((item) => item.id === req.body?.staffId && item.status !== 'Suspended');
  if (!book || !staff) {
    res.status(404).json({ error: 'Not Found', message: 'The requested book or active staff member was not found.' });
    return;
  }
  const updatedStaff = { ...staff, assignedBooks: Array.from(new Set([...staff.assignedBooks, book.id])) };
  const updatedBook = { ...book, assignedBroker: staff.name };
  db.transaction((data) => {
    data.staff = data.staff.map((item) => item.id === staff.id ? updatedStaff : item);
    data.books = data.books.map((item) => item.id === book.id ? updatedBook : item);
  });
  db.logAudit({ tenantId: req.tenantId!, actorId: req.user!.id, actorName: req.user!.name, actorRole: req.user!.role, action: 'BOOK_ASSIGNED', targetEntity: 'BookOfBusiness', entityRef: book.id, correlationId: `COR-BOOK-${Date.now()}`, details: `Assigned book '${book.name}' to '${staff.name}'.`, status: 'SUCCESS' });
  res.json({ book: updatedBook, staff: sanitizeUser(updatedStaff) });
});

// 5. CLIENTS
apiRouter.get('/clients', (req: AuthenticatedRequest, res: Response) => {
  const clients = db.get('clients');
  const accessibleClients = clients.filter((c) => canAccessBook(req.user!, req.isBrokerageAdmin!, c.bookOfBusinessId));
  res.json(accessibleClients);
});

apiRouter.post('/clients', (req: AuthenticatedRequest, res: Response) => {
  const targetBookId = req.body.bookOfBusinessId || 'BOK-01';

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, targetBookId)) {
    db.logAudit({
      tenantId: req.tenantId!,
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'CLIENT_CREATE_UNAUTHORIZED_BOOK',
      targetEntity: 'Client',
      entityRef: targetBookId,
      correlationId: `COR-${Date.now()}`,
      details: `User attempted to create client in unassigned book of business '${targetBookId}'.`,
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Book Permission Denied',
      message: `Cannot create client in book of business '${targetBookId}' without assignment.`,
      status: 403,
    });
    return;
  }

  const clients = db.get('clients');
  const newClient: Client = {
    id: `CL-${Math.floor(10000 + Math.random() * 89999)}`,
    ...req.body,
    bookOfBusinessId: targetBookId,
    owner: req.user!.name,
  };

  db.set('clients', [newClient, ...clients]);

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'CLIENT_CREATED',
    targetEntity: 'Client',
    entityRef: newClient.id,
    correlationId: `COR-${Date.now()}`,
    details: `Created new client entity '${newClient.name}' in book '${targetBookId}'.`,
    status: 'SUCCESS',
  });

  res.status(201).json(newClient);
});

// 6. QUOTES & LEDGER SUBMISSIONS
apiRouter.get('/quotes', (req: AuthenticatedRequest, res: Response) => {
  const quotes = db.get('quotes');
  const accessibleQuotes = quotes.filter((q) => canAccessBook(req.user!, req.isBrokerageAdmin!, q.bookOfBusinessId));
  res.json(accessibleQuotes);
});

apiRouter.get('/quotes/:id', (req: AuthenticatedRequest, res: Response) => {
  const quotes = db.get('quotes');
  const found = quotes.find((q) => q.id === req.params.id);

  if (!found) {
    res.status(404).json({ error: 'Not Found', message: `Quote ${req.params.id} not found.` });
    return;
  }

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, found.bookOfBusinessId)) {
    db.logAudit({
      tenantId: req.tenantId!,
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'QUOTE_VIEW_UNAUTHORIZED_BOOK',
      targetEntity: 'Quote',
      entityRef: found.id,
      correlationId: `COR-${Date.now()}`,
      details: `Attempted to view quote '${found.id}' in unassigned book '${found.bookOfBusinessId}'.`,
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Book Permission Denied',
      message: `Access to quote ${found.id} in unassigned book '${found.bookOfBusinessId}' is denied.`,
      status: 403,
    });
    return;
  }

  res.json(found);
});

apiRouter.post('/quotes', (req: AuthenticatedRequest, res: Response) => {
  const { idempotencyKey, quoteData } = req.body;
  const quotes = db.get('quotes');

  // Resolve target book of business
  let targetBookId = quoteData?.bookOfBusinessId;
  if (!targetBookId && quoteData?.clientName) {
    const clients = db.get('clients');
    const matchedClient = clients.find((c) => c.name.toLowerCase() === quoteData.clientName.toLowerCase());
    if (matchedClient) targetBookId = matchedClient.bookOfBusinessId;
  }
  if (!targetBookId) targetBookId = 'BOK-01';

  // Check write authorization for target book
  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, targetBookId)) {
    res.status(403).json({
      error: 'Book Permission Denied',
      message: `Cannot create quote in unassigned book of business '${targetBookId}'.`,
      status: 403,
    });
    return;
  }

  // Idempotency & Payload Fingerprint Hash Check
  const payloadString = JSON.stringify(quoteData || {});
  const payloadHash = crypto.createHash('sha256').update(payloadString).digest('hex');

  if (idempotencyKey) {
    const existing = quotes.find((q) => q.submissionLedgerRef?.idempotencyKey === idempotencyKey);
    if (existing) {
      const existingHash = (existing as any)._payloadHash;
      if (existingHash && existingHash !== payloadHash) {
        db.logAudit({
          tenantId: req.tenantId!,
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: req.user!.role,
          action: 'IDEMPOTENCY_CONFLICT_MUTATED_PAYLOAD',
          targetEntity: 'QuoteSubmission',
          entityRef: existing.id,
          correlationId: existing.submissionLedgerRef?.correlationId || `COR-${Date.now()}`,
          details: `Idempotency key '${idempotencyKey}' re-used with mutated request payload.`,
          status: 'DENIED',
        });

        res.status(409).json({
          error: 'Idempotency Conflict',
          message: `Idempotency key '${idempotencyKey}' was previously used with a different request payload.`,
          status: 409,
        });
        return;
      }

      db.logAudit({
        tenantId: req.tenantId!,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'QUOTE_SUBMISSION_IDEMPOTENT_REPLAY',
        targetEntity: 'QuoteSubmission',
        entityRef: existing.id,
        correlationId: existing.submissionLedgerRef?.correlationId || `COR-${Date.now()}`,
        details: `Replayed idempotent quote submission request key '${idempotencyKey}'. Returned existing record.`,
        status: 'SUCCESS',
      });
      res.json({ duplicate: true, quote: existing });
      return;
    }
  }

  const uuid = crypto.randomUUID().slice(0, 8).toUpperCase();
  const quoteId = `QT-2026-${uuid}`;
  const subId = `SUB-HRS-2026-${uuid}`;
  const correlationId = `COR-${Math.floor(100000 + Math.random() * 899999)}-QT`;
  const idempotency = idempotencyKey || `IDEMP-QT-${uuid}`;
  const nowIso = new Date().toISOString();
  const submissionPortEnabled = isPortEnabled('PORT-01');

  const ledgerEntry: SubmissionLedgerEntry = {
    submissionId: subId,
    tenantId: req.tenantId!,
    submissionType: 'quote',
    submissionState: 'Recorded',
    receivedAt: nowIso,
    correlationId,
    idempotencyKey: idempotency,
    deliveryState: submissionPortEnabled ? 'Queued' : 'Integration Not Configured',
    brokerStatus: submissionPortEnabled ? 'Queued for neutral handoff' : 'Recorded (BrokerPro)',
    receiptWording: submissionPortEnabled
      ? `Your submission has been recorded in BrokerPro (Ref: ${subId}) and queued for neutral processing handoff. This does not confirm receipt by a processing service.`
      : `Your submission has been recorded in BrokerPro (Ref: ${subId}). Processing integration is not configured.`,
  };

  const newQuote: Quote & { _payloadHash?: string } = {
    id: quoteId,
    clientName: quoteData?.clientName || '',
    productLine: quoteData?.productLine || '',
    premium: Number(quoteData?.premium || 0),
    premiumInterval: quoteData?.premiumInterval || 'mo',
    status: 'Recorded (BrokerPro)',
    riskProfile: quoteData?.riskProfile || 'Standard',
    validUntil: quoteData?.validUntil || '',
    underwritingNotes: quoteData?.underwritingNotes || [],
    includedDocs: quoteData?.includedDocs || [],
    lastActivity: nowIso,
    annualTurnover: quoteData?.annualTurnover ? Number(quoteData.annualTurnover) : undefined,
    sumInsured: quoteData?.sumInsured ? Number(quoteData.sumInsured) : undefined,
    excess: quoteData?.excess ? Number(quoteData.excess) : undefined,
    bookOfBusinessId: targetBookId,
    submissionLedgerRef: ledgerEntry,
    _payloadHash: payloadHash,
  };
  const outboxEvent = createOutboxEvent('quote', newQuote, ledgerEntry, payloadHash, nowIso);

  db.transaction((data) => {
    data.quotes = [newQuote, ...data.quotes];
    data.exchangeOutbox = [outboxEvent, ...data.exchangeOutbox];
  });

  addActivity(req, { eventType: 'Quote recorded', description: `Quote ${quoteId} was recorded in BrokerPro.`, linkedRef: quoteId, correlationRef: correlationId, bookOfBusinessId: targetBookId });
  addNotification(req, { title: 'Quote recorded', description: `${quoteId} is recorded in BrokerPro.`, type: 'info', linkedRef: quoteId, linkedType: 'quote', bookOfBusinessId: targetBookId });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'QUOTE_SUBMITTED_TO_LEDGER',
    targetEntity: 'Quote',
    entityRef: quoteId,
    correlationId,
    details: `Recorded quote submission in BrokerPro ledger (SubId: ${subId}). Neutral exchange state: ${outboxEvent.state}.`,
    status: 'SUCCESS',
  });

  res.status(201).json({ duplicate: false, quote: newQuote });
});

apiRouter.patch('/quotes/:id/status', (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { status } = req.body;
  const quotes = db.get('quotes');
  const found = quotes.find((q) => q.id === id);

  if (!found) {
    res.status(404).json({ error: 'Not Found', message: `Quote ${id} not found.` });
    return;
  }

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, found.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: `Cannot modify quote in unassigned book.` });
    return;
  }

  let updated: Quote | null = null;
  db.transaction((data) => {
    data.quotes = data.quotes.map((q) => {
      if (q.id === id) {
        updated = { ...q, status, lastActivity: 'Just now' };
        return updated;
      }
      return q;
    });
  });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'QUOTE_STATUS_CHANGED',
    targetEntity: 'Quote',
    entityRef: id,
    correlationId: `COR-${Date.now()}`,
    details: `Updated quote ${id} status to '${status}'.`,
    status: 'SUCCESS',
  });

  res.json(updated);
});

// 7. CLAIMS & FNOL SUBMISSIONS
apiRouter.get('/claims', (req: AuthenticatedRequest, res: Response) => {
  const claims = db.get('claims');
  const accessibleClaims = claims.filter((c) => canAccessBook(req.user!, req.isBrokerageAdmin!, c.bookOfBusinessId));
  res.json(accessibleClaims);
});

apiRouter.get('/claims/:id', (req: AuthenticatedRequest, res: Response) => {
  const claims = db.get('claims');
  const found = claims.find((c) => c.id === req.params.id);

  if (!found) {
    res.status(404).json({ error: 'Not Found', message: `Claim ${req.params.id} not found.` });
    return;
  }

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, found.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: `Access to claim ${found.id} in unassigned book is denied.` });
    return;
  }

  res.json(found);
});

apiRouter.post('/claims', (req: AuthenticatedRequest, res: Response) => {
  const { idempotencyKey, claimData } = req.body;
  const claims = db.get('claims');

  let targetBookId = claimData?.bookOfBusinessId;
  if (!targetBookId && claimData?.clientName) {
    const clients = db.get('clients');
    const matchedClient = clients.find((c) => c.name.toLowerCase() === claimData.clientName.toLowerCase());
    if (matchedClient) targetBookId = matchedClient.bookOfBusinessId;
  }
  if (!targetBookId) targetBookId = 'BOK-01';

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, targetBookId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: `Cannot submit claim in unassigned book '${targetBookId}'.` });
    return;
  }

  const payloadString = JSON.stringify(claimData || {});
  const payloadHash = crypto.createHash('sha256').update(payloadString).digest('hex');

  if (idempotencyKey) {
    const existing = claims.find((c) => c.submissionLedgerRef?.idempotencyKey === idempotencyKey);
    if (existing) {
      const existingHash = (existing as any)._payloadHash;
      if (existingHash && existingHash !== payloadHash) {
        res.status(409).json({
          error: 'Idempotency Conflict',
          message: `Idempotency key '${idempotencyKey}' was previously used with a different request payload.`,
          status: 409,
        });
        return;
      }

      db.logAudit({
        tenantId: req.tenantId!,
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'CLAIM_SUBMISSION_IDEMPOTENT_REPLAY',
        targetEntity: 'ClaimSubmission',
        entityRef: existing.id,
        correlationId: existing.submissionLedgerRef?.correlationId || `COR-${Date.now()}`,
        details: `Replayed idempotent claim submission key '${idempotencyKey}'. Returned existing record.`,
        status: 'SUCCESS',
      });
      res.json({ duplicate: true, claim: existing });
      return;
    }
  }

  const uuid = crypto.randomUUID().slice(0, 8).toUpperCase();
  const claimId = `CLM-2026-${uuid}`;
  const subId = `SUB-HRS-CLM-2026-${uuid}`;
  const correlationId = `COR-${Math.floor(100000 + Math.random() * 899999)}-CLM`;
  const idempotency = idempotencyKey || `IDEMP-CLM-${uuid}`;
  const nowIso = new Date().toISOString();
  const submissionPortEnabled = isPortEnabled('PORT-02');

  const ledgerEntry: SubmissionLedgerEntry = {
    submissionId: subId,
    tenantId: req.tenantId!,
    submissionType: 'claim',
    submissionState: 'Recorded',
    receivedAt: nowIso,
    correlationId,
    idempotencyKey: idempotency,
    deliveryState: submissionPortEnabled ? 'Queued' : 'Integration Not Configured',
    brokerStatus: submissionPortEnabled ? 'Queued for neutral handoff' : 'Recorded (BrokerPro)',
    receiptWording: submissionPortEnabled
      ? `Your claim submission has been recorded in BrokerPro (Ref: ${subId}) and queued for neutral processing handoff. This does not confirm receipt by a processing service.`
      : `Your claim submission has been recorded in BrokerPro (Ref: ${subId}). Processing integration is not configured.`,
  };

  const newClaim: Claim & { _payloadHash?: string } = {
    id: claimId,
    clientName: claimData?.clientName || '',
    incidentType: claimData?.incidentType || '',
    status: 'Recorded (BrokerPro)',
    valueZAR: Number(claimData?.valueZAR || 0),
    incidentSummary: claimData?.incidentSummary || '',
    checklist: claimData?.checklist || [],
    dateOfIncident: claimData?.dateOfIncident || '',
    bookOfBusinessId: targetBookId,
    submissionLedgerRef: ledgerEntry,
    _payloadHash: payloadHash,
  };

  const actionItem: ActionRequiredItem = {
    id: `ACT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    recordId: claimId,
    recordType: 'Commercial Claim FNOL',
    priority: 'Urgent',
    clientEntity: newClaim.clientName,
    owner: req.user!.name,
    bottleneck: 'Awaiting evidence upload (Pre-repair photos)',
    nextActionText: 'Request evidence schedule',
    hasWarning: true,
    exceptionCategory: 'Document Pending',
    bookOfBusinessId: targetBookId,
  };
  const outboxEvent = createOutboxEvent('claim', newClaim, ledgerEntry, payloadHash, nowIso);

  db.transaction((data) => {
    data.claims = [newClaim, ...data.claims];
    data.actions = [actionItem, ...data.actions];
    data.exchangeOutbox = [outboxEvent, ...data.exchangeOutbox];
  });

  addActivity(req, { eventType: 'FNOL recorded', description: `FNOL ${claimId} was recorded in BrokerPro.`, linkedRef: claimId, correlationRef: correlationId, bookOfBusinessId: targetBookId });
  addNotification(req, { title: 'FNOL recorded', description: `${claimId} is recorded in BrokerPro.`, type: 'info', linkedRef: claimId, linkedType: 'claim', bookOfBusinessId: targetBookId });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'CLAIM_SUBMITTED_TO_LEDGER',
    targetEntity: 'Claim',
    entityRef: claimId,
    correlationId,
    details: `Recorded FNOL claim submission in BrokerPro ledger (SubId: ${subId}). Neutral exchange state: ${outboxEvent.state}.`,
    status: 'SUCCESS',
  });

  res.status(201).json({ duplicate: false, claim: newClaim });
});

// Real Claim Checklist Status Endpoint
apiRouter.patch('/claims/:id/checklist', (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { checkName, status } = req.body;

  const claims = db.get('claims');
  const claim = claims.find((c) => c.id === id);

  if (!claim) {
    res.status(404).json({ error: 'Not Found', message: `Claim ${id} not found.` });
    return;
  }

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, claim.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Access denied.' });
    return;
  }

  let updated: Claim | null = null;
  db.transaction((data) => {
    data.claims = data.claims.map((c) => {
      if (c.id === id) {
        const nextChecklist = c.checklist.map((item) => {
          if (item.name === checkName) {
            return { ...item, status, uploadedDate: status === 'uploaded' ? 'Today' : undefined };
          }
          return item;
        });
        updated = { ...c, checklist: nextChecklist };
        return updated;
      }
      return c;
    });
  });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'CLAIM_CHECKLIST_UPDATED',
    targetEntity: 'Claim',
    entityRef: id,
    correlationId: `COR-${Date.now()}`,
    details: `Updated claim ${id} checklist item '${checkName}' to '${status}'.`,
    status: 'SUCCESS',
  });

  addActivity(req, { eventType: 'Claim checklist updated', description: `Evidence checklist item '${checkName}' was updated.`, linkedRef: id, bookOfBusinessId: claim.bookOfBusinessId });

  res.json(updated);
});

// 8. DOCUMENTS & EXPIRING SIGNED URLS
apiRouter.get('/documents', (req: AuthenticatedRequest, res: Response) => {
  const docs = db.get('documents');
  const accessibleDocs = docs.filter((d) => canAccessBook(req.user!, req.isBrokerageAdmin!, d.bookOfBusinessId));
  res.json(accessibleDocs);
});

apiRouter.post('/documents/upload', (req: AuthenticatedRequest, res: Response) => {
  const { name, linkedRef, linkedType, visibilityStatus, bufferBase64, mimeType, bookOfBusinessId } = req.body;
  
  // Extension & Content Type Safety
  if (!name || !linkedRef || !linkedType) {
    res.status(400).json({ error: 'Bad Request', message: 'A confirmed filename and linked record are required.' });
    return;
  }
  const fileName = name;
  const ext = fileName.split('.').pop()?.toLowerCase();
  const allowedExts = ['pdf', 'png', 'jpg', 'jpeg', 'xlsx', 'docx', 'csv', 'zip'];
  if (ext && !allowedExts.includes(ext)) {
    res.status(400).json({ error: 'Unsupported File Format', message: `File extension '.${ext}' is not permitted.` });
    return;
  }

  let targetBookId = bookOfBusinessId;
  if (!targetBookId) {
    const linkedClient = db.get('clients').find((client) => client.id === linkedRef);
    const linkedQuote = db.get('quotes').find((quote) => quote.id === linkedRef);
    const linkedClaim = db.get('claims').find((claim) => claim.id === linkedRef);
    targetBookId = linkedClient?.bookOfBusinessId || linkedQuote?.bookOfBusinessId || linkedClaim?.bookOfBusinessId;
  }
  if (!targetBookId) {
    res.status(400).json({ error: 'Bad Request', message: 'A book of business is required for the linked record.' });
    return;
  }
  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, targetBookId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Cannot upload document into unassigned book.' });
    return;
  }

  const docId = `DOC-${Math.floor(1000 + Math.random() * 8999)}`;
  const newDoc: DocumentItem = {
    id: docId,
    name: fileName,
    fileSize: '1.2 MB',
    fileType: fileName.endsWith('.pdf') ? 'PDF' : fileName.endsWith('.xlsx') ? 'XLSX' : 'PDF',
    linkedRef,
    linkedType,
    visibilityStatus: visibilityStatus || 'Private Tenant Document',
    dateUpdated: new Date().toISOString(),
    version: 'v1',
    bookOfBusinessId: targetBookId,
  };

  db.transaction((data) => {
    data.documents = [newDoc, ...data.documents];
    if (bufferBase64) {
      data.documentFiles[docId] = { bufferBase64, mimeType: mimeType || 'application/pdf', name: newDoc.name };
    }
  });

  addActivity(req, { eventType: 'Document upload completed', description: `Document ${newDoc.name} was added to ${newDoc.linkedRef}.`, linkedRef: newDoc.linkedRef, bookOfBusinessId: targetBookId });
  addNotification(req, { title: 'Document upload completed', description: `${newDoc.name} is available in BrokerPro.`, type: 'success', linkedRef: newDoc.linkedRef, linkedType: newDoc.linkedType, bookOfBusinessId: newDoc.bookOfBusinessId });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'DOCUMENT_UPLOADED_TO_PRIVATE_REPOSITORY',
    targetEntity: 'Document',
    entityRef: docId,
    correlationId: `COR-${Date.now()}`,
    details: `Uploaded private document '${newDoc.name}' to tenant repository path 'tenant/hrs-insurance/docs/${docId}'.`,
    status: 'SUCCESS',
  });

  res.status(201).json(newDoc);
});

// Generate Short-lived Signed Access URL Token with Strict Document ID Binding
apiRouter.post('/documents/:id/sign-url', (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const docs = db.get('documents');
  const found = docs.find((d) => d.id === id);

  if (!found) {
    res.status(404).json({ error: 'Not Found', message: `Document ${id} not found.` });
    return;
  }

  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, found.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Access to document in unassigned book is denied.' });
    return;
  }

  const tokenString = `TOKEN-DOC-${crypto.randomBytes(24).toString('hex')}`;
  const expiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes validity

  const signedToken: SignedDocToken = {
    documentId: id,
    tenantId: req.tenantId!,
    bookOfBusinessId: found.bookOfBusinessId,
    token: tokenString,
    expiresAt,
    createdBy: req.user!.id,
  };

  activeDocTokens.set(tokenString, signedToken);

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'SIGNED_DOCUMENT_URL_GENERATED',
    targetEntity: 'Document',
    entityRef: id,
    correlationId: `COR-${Date.now()}`,
    details: `Generated 5-minute expiring signed URL for document '${found.name}' (bound strictly to ${id}).`,
    status: 'SUCCESS',
  });

  res.json({
    documentId: id,
    signedUrl: `/api/documents/${id}/download?token=${tokenString}`,
    expiresAt: new Date(expiresAt).toISOString(),
    validitySeconds: 300,
  });
});

// Download Endpoint with Document ID Binding & Tenant Isolation Verification
apiRouter.get('/documents/:id/download', (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const token = req.query.token as string;

  if (!token || !activeDocTokens.has(token)) {
    db.logAudit({
      tenantId: req.tenantId || 'hrs-insurance',
      actorId: 'anonymous',
      actorName: 'Unauthenticated Requestor',
      actorRole: 'None',
      action: 'DOCUMENT_DOWNLOAD_REJECTED',
      targetEntity: 'Document',
      entityRef: id,
      correlationId: `COR-${Date.now()}`,
      details: `Attempted document download with invalid or missing signed token. Access denied.`,
      status: 'DENIED',
    });

    res.status(401).json({
      error: 'Unauthorized Signed URL',
      message: 'Signed document download URL is invalid or missing token.',
      status: 401,
    });
    return;
  }

  const signedData = activeDocTokens.get(token)!;

  // 1. Expiration check
  if (Date.now() > signedData.expiresAt) {
    activeDocTokens.delete(token);

    db.logAudit({
      tenantId: signedData.tenantId,
      actorId: signedData.createdBy,
      actorName: 'Token Holder',
      actorRole: 'None',
      action: 'DOCUMENT_DOWNLOAD_EXPIRED',
      targetEntity: 'Document',
      entityRef: id,
      correlationId: `COR-${Date.now()}`,
      details: `Attempted document download with expired signed URL token.`,
      status: 'DENIED',
    });

    res.status(401).json({
      error: 'Signed URL Expired',
      message: 'This signed document URL has expired. Please request a fresh access token.',
      status: 401,
    });
    return;
  }

  // 2. Strict Document ID Substitution Check
  if (signedData.documentId !== id) {
    db.logAudit({
      tenantId: signedData.tenantId,
      actorId: signedData.createdBy,
      actorName: 'Substituted Token Attacker',
      actorRole: 'None',
      action: 'DOCUMENT_SUBSTITUTION_ATTEMPT_BLOCKED',
      targetEntity: 'Document',
      entityRef: id,
      correlationId: `COR-${Date.now()}`,
      details: `Token issued for document '${signedData.documentId}' was presented to download document '${id}'. Object substitution attack blocked.`,
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Document Token Substitution Detected',
      message: `Token was issued strictly for document '${signedData.documentId}' and cannot be substituted to download '${id}'.`,
      status: 403,
    });
    return;
  }

  // 3. Tenant Boundary Verification
  if (signedData.tenantId !== (req.tenantId || 'hrs-insurance')) {
    res.status(403).json({ error: 'Tenant Access Denied', message: 'Mismatched tenant boundary for signed document.' });
    return;
  }

  // 4. Book Access Verification
  if (req.user && !canAccessBook(req.user, req.isBrokerageAdmin!, signedData.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Access Denied', message: 'User lacks access to book of business for this document.' });
    return;
  }

  const docs = db.get('documents');
  const doc = docs.find((d) => d.id === id);

  db.logAudit({
    tenantId: 'hrs-insurance',
    actorId: signedData.createdBy,
    actorName: 'Validated Token Holder',
    actorRole: 'Broker User',
    action: 'DOCUMENT_DOWNLOADED',
    targetEntity: 'Document',
    entityRef: id,
    correlationId: `COR-${Date.now()}`,
    details: `Downloaded private document '${doc?.name || id}' via validated signed token.`,
    status: 'SUCCESS',
  });

  const files = db.get('documentFiles');
  if (files[id]) {
    const fileObj = files[id];
    const buf = Buffer.from(fileObj.bufferBase64, 'base64');
    res.setHeader('Content-Type', fileObj.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${fileObj.name}"`);
    res.send(buf);
  } else {
    res.setHeader('Content-Type', 'text/plain');
    res.setHeader('Content-Disposition', `inline; filename="${doc?.name || 'Document.txt'}"`);
    res.send(`BrokerPro Private Tenant Document\nReference: ${id}\nTenant: hrs-insurance\nDownloaded by: ${signedData.createdBy}\nTimestamp: ${new Date().toISOString()}`);
  }
});

// 9. ACTIONS REQUIRED QUEUE
apiRouter.get('/actions', (req: AuthenticatedRequest, res: Response) => {
  const actions = db.get('actions');
  const accessibleActions = actions.filter(
    (a) => canAccessBook(req.user!, req.isBrokerageAdmin!, a.bookOfBusinessId)
  );
  res.json(accessibleActions);
});

apiRouter.patch('/actions/:id/reassign', (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { owner } = req.body;

  const actions = db.get('actions');
  const found = actions.find((a) => a.id === id);

  if (!found) {
    res.status(404).json({ error: 'Not Found', message: `Action item ${id} not found.` });
    return;
  }

  // 1. Verify caller has book access to the action
  if (!canAccessBook(req.user!, req.isBrokerageAdmin!, found.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Cannot reassign action item in unassigned book.' });
    return;
  }

  // 2. Validate target assignee staff member
  const staffList = db.get('staff');
  const targetStaff = staffList.find((s) => s.name === owner || s.id === owner || s.email.toLowerCase() === owner?.toLowerCase());

  if (!targetStaff) {
    res.status(400).json({ error: 'Bad Request', message: `Target assignee '${owner}' was not found in staff directory.` });
    return;
  }

  if (targetStaff.status !== 'Active') {
    res.status(400).json({ error: 'Bad Request', message: `Target assignee '${targetStaff.name}' is not an active staff member (status: ${targetStaff.status}).` });
    return;
  }

  const targetIsAdmin = targetStaff.role.includes('Administrator') || targetStaff.role.includes('Operations Manager');
  if (!canAccessBook(targetStaff, targetIsAdmin, found.bookOfBusinessId)) {
    res.status(403).json({
      error: 'Assignee Book Permission Denied',
      message: `Target assignee '${targetStaff.name}' does not have access to book ${found.bookOfBusinessId}.`,
    });
    return;
  }

  let updated: ActionRequiredItem | null = null;
  db.transaction((data) => {
    data.actions = data.actions.map((a) => {
      if (a.id === id) {
        updated = { ...a, owner: targetStaff.name };
        return updated;
      }
      return a;
    });
  });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'ACTION_ITEM_REASSIGNED',
    targetEntity: 'ActionRequiredItem',
    entityRef: id,
    correlationId: `COR-${Date.now()}`,
    details: `Reassigned action item ${id} owner to '${targetStaff.name}'.`,
    status: 'SUCCESS',
  });

  res.json(updated);
});

// 10. AUDIT TRAIL LOGS (ADMINISTRATOR PRIVILEGE REQUIRED)
apiRouter.get('/audit-logs', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    db.logAudit({
      tenantId: req.tenantId!,
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'AUDIT_LOG_READ_UNAUTHORIZED',
      targetEntity: 'AuditRepository',
      entityRef: 'hrs-insurance',
      correlationId: `COR-${Date.now()}`,
      details: `Non-administrator '${req.user!.name}' attempted to access audit logs. Access denied.`,
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Permission Denied',
      message: 'Audit log access is restricted to Brokerage Administrators.',
      status: 403,
    });
    return;
  }

  const logs = db.get('auditLogs');
  res.json(logs);
});

// 11. READ-ONLY PORTFOLIO, ACTIVITY, NOTIFICATIONS AND COMMUNICATIONS
apiRouter.get('/policies', (req: AuthenticatedRequest, res: Response) => {
  const policies = (db.get('policies') || []).filter((policy) => canAccessBook(req.user!, req.isBrokerageAdmin!, policy.bookOfBusinessId));
  res.json(policies);
});

apiRouter.get('/activity', (req: AuthenticatedRequest, res: Response) => {
  const events = (db.get('activityEvents') || []).filter((event) => !event.bookOfBusinessId || canAccessBook(req.user!, req.isBrokerageAdmin!, event.bookOfBusinessId));
  res.json(events);
});

apiRouter.get('/notifications', (req: AuthenticatedRequest, res: Response) => {
  const notifications = (db.get('notifications') || []).filter((item) =>
    item.bookOfBusinessId ? canAccessBook(req.user!, req.isBrokerageAdmin!, item.bookOfBusinessId) : Boolean(req.isBrokerageAdmin)
  );
  res.json(notifications);
});

apiRouter.patch('/notifications/:id/read', (req: AuthenticatedRequest, res: Response) => {
  const found = (db.get('notifications') || []).find((item) => item.id === req.params.id);
  if (!found) {
    res.status(404).json({ error: 'Not Found', message: `Notification ${req.params.id} not found.` });
    return;
  }
  if (!found.bookOfBusinessId || !canAccessBook(req.user!, req.isBrokerageAdmin!, found.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Cannot update a notification outside your assigned books.' });
    return;
  }
  const updated = { ...found, unread: false };
  db.set('notifications', db.get('notifications').map((item) => item.id === found.id ? updated : item));
  res.json(updated);
});

apiRouter.patch('/notifications/read-all', (req: AuthenticatedRequest, res: Response) => {
  db.set('notifications', (db.get('notifications') || []).map((item) =>
    item.bookOfBusinessId && canAccessBook(req.user!, req.isBrokerageAdmin!, item.bookOfBusinessId)
      ? { ...item, unread: false }
      : item
  ));
  res.json({ success: true });
});

apiRouter.get('/communications', (req: AuthenticatedRequest, res: Response) => {
  const communications = (db.get('communications') || []).filter((item) => !item.bookOfBusinessId || canAccessBook(req.user!, req.isBrokerageAdmin!, item.bookOfBusinessId));
  res.json(communications);
});

apiRouter.post('/communications', (req: AuthenticatedRequest, res: Response) => {
  const body = req.body || {};
  if (!body.linkedRef || !body.channel || !body.body) {
    res.status(400).json({ error: 'Bad Request', message: 'Linked record, channel and body are required.' });
    return;
  }
  const linkedRecord = resolveLinkedRecord(String(body.linkedRef));
  if (!linkedRecord?.bookOfBusinessId) {
    res.status(400).json({ error: 'Linked Record Required', message: 'The communication must reference a server-confirmed record with a book of business.' });
    return;
  }
  const now = new Date().toISOString();
  const draft: CommunicationDraft = {
    id: `COM-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    linkedRef: body.linkedRef,
    clientName: linkedRecord.clientName || '',
    channel: body.channel,
    recipientDisplay: body.recipientDisplay || '',
    subject: body.subject || '',
    body: body.body,
    owner: req.user!.name,
    status: body.channel === 'Email draft' ? 'Ready to copy' : 'Draft',
    createdAt: now,
    updatedAt: now,
    bookOfBusinessId: linkedRecord.bookOfBusinessId,
  };
  if (draft.bookOfBusinessId && !canAccessBook(req.user!, req.isBrokerageAdmin!, draft.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Cannot create a communication draft for an unassigned book.' });
    return;
  }
  db.update((data) => {
    data.communications = [draft, ...(data.communications || [])];
  });
  addActivity(req, { eventType: 'Communication draft created', description: `A ${draft.channel.toLowerCase()} was prepared for ${draft.linkedRef}.`, linkedRef: draft.linkedRef, bookOfBusinessId: draft.bookOfBusinessId });
  res.status(201).json(draft);
});

apiRouter.patch('/communications/:id', (req: AuthenticatedRequest, res: Response) => {
  const existing = (db.get('communications') || []).find((item) => item.id === req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Not Found', message: `Communication draft ${req.params.id} not found.` });
    return;
  }
  if (!existing.bookOfBusinessId || !canAccessBook(req.user!, req.isBrokerageAdmin!, existing.bookOfBusinessId)) {
    res.status(403).json({ error: 'Book Permission Denied', message: 'Cannot update a communication draft outside your assigned books.' });
    return;
  }
  const updated: CommunicationDraft = {
    ...existing,
    recipientDisplay: req.body.recipientDisplay ?? existing.recipientDisplay,
    subject: req.body.subject ?? existing.subject,
    body: req.body.body ?? existing.body,
    status: req.body.status ?? existing.status,
    updatedAt: new Date().toISOString(),
  };
  db.set('communications', db.get('communications').map((item) => item.id === existing.id ? updated : item));
  res.json(updated);
});

apiRouter.get('/tenant/sla-preferences', (req: AuthenticatedRequest, res: Response) => {
  res.json(db.get('slaPreferences'));
});

apiRouter.put('/tenant/sla-preferences', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can update SLA preferences.' });
    return;
  }
  const current = db.get('slaPreferences');
  const next: SLAPreferences = {
    urgentThresholdHours: Number(req.body.urgentThresholdHours ?? current.urgentThresholdHours),
    overdueThresholdHours: Number(req.body.overdueThresholdHours ?? current.overdueThresholdHours),
    renewalWarningDays: Number(req.body.renewalWarningDays ?? current.renewalWarningDays),
    dashboardPriorityOrdering: req.body.dashboardPriorityOrdering === 'date-first' ? 'date-first' : 'urgent-first',
  };
  db.set('slaPreferences', next);
  res.json(next);
});

// 12. LEDGER RECEIPT LOOKUP
apiRouter.get('/ledger/receipts/:submissionId', (req: AuthenticatedRequest, res: Response) => {
  const { submissionId } = req.params;
  const quotes = db.get('quotes');
  const claims = db.get('claims');

  const qFound = quotes.find((q) => q.submissionLedgerRef?.submissionId === submissionId);
  if (qFound) {
    if (!canAccessBook(req.user!, req.isBrokerageAdmin!, qFound.bookOfBusinessId)) {
      res.status(403).json({ error: 'Book Permission Denied', message: 'Access denied to ledger receipt in unassigned book.' });
      return;
    }
    res.json(qFound.submissionLedgerRef);
    return;
  }

  const cFound = claims.find((c) => c.submissionLedgerRef?.submissionId === submissionId);
  if (cFound) {
    if (!canAccessBook(req.user!, req.isBrokerageAdmin!, cFound.bookOfBusinessId)) {
      res.status(403).json({ error: 'Book Permission Denied', message: 'Access denied to ledger receipt in unassigned book.' });
      return;
    }
    res.json(cFound.submissionLedgerRef);
    return;
  }

  res.status(404).json({ error: 'Not Found', message: `Ledger submission receipt ${submissionId} not found.` });
});
