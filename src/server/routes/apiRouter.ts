import { Router, Response } from 'express';
import { db } from '../db.js';
import { AuthenticatedRequest, tenantAndAuthMiddleware, canAccessBook, createSession, destroySession } from '../auth.js';
import { NeutralPortAdapter } from '../adapters/neutralPorts.js';
import { Client, Quote, Claim, DocumentItem, ActionRequiredItem, SubmissionLedgerEntry, StaffMember, DraftItem, PolicyRecord, CommunicationDraft, ActivityEvent, NotificationItem, SLAPreferences } from '../../types.js';
import { SignedDocToken } from '../types.js';
import crypto from 'crypto';

export const apiRouter = Router();

// Apply Tenant & Authentication Middleware to ALL /api routes
apiRouter.use(tenantAndAuthMiddleware);

// In-memory active signed tokens for document downloads
const activeDocTokens = new Map<string, SignedDocToken>();

// Helper to remove sensitive fields before sending user data
function sanitizeUser(user: StaffMember): Omit<StaffMember, 'password' | 'inviteToken'> {
  const { password, inviteToken, ...rest } = user as any;
  return rest;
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

// 0. AUTHENTICATION & SESSION ENDPOINTS
apiRouter.post('/auth/login', (req: AuthenticatedRequest, res: Response) => {
  const { email, userId, password } = req.body;
  const target = email || userId;

  if (!target) {
    res.status(400).json({ error: 'Bad Request', message: 'Email or userId is required for login.' });
    return;
  }

  const staffList = db.get('staff');
  const user = staffList.find((s) => s.id === target || s.email.toLowerCase() === target.toLowerCase());

  if (!user || !user.password || !password || password !== user.password) {
    db.logAudit({
      tenantId: 'hrs-insurance',
      actorId: user?.id || 'anonymous',
      actorName: user?.name || target,
      actorRole: user?.role || 'None',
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

  if (user.status === 'Suspended') {
    res.status(403).json({ error: 'Account Suspended', message: `Staff account '${user.name}' is suspended.` });
    return;
  }

  if (user.status === 'Invited') {
    res.status(403).json({ error: 'Invitation Pending', message: `Account '${user.name}' must accept invitation before signing in.` });
    return;
  }

  try {
    const session = createSession(user.id);
    db.logAudit({
      tenantId: 'hrs-insurance',
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'USER_LOGIN_SUCCESS',
      targetEntity: 'SessionToken',
      entityRef: user.id,
      correlationId: `COR-AUTH-${Date.now()}`,
      details: `User '${user.name}' successfully authenticated with password. Session token issued.`,
      status: 'SUCCESS',
    });

    res.json({
      token: session.token,
      user: sanitizeUser(session.user),
      expiresAt: new Date(session.expiresAt).toISOString(),
      tenantBranding: db.get('tenantBranding'),
    });
  } catch (err: any) {
    res.status(400).json({ error: 'Login Error', message: err.message });
  }
});

apiRouter.get('/auth/me', (req: AuthenticatedRequest, res: Response) => {
  res.json({
    user: sanitizeUser(req.user!),
    tenantId: req.tenantId,
    isBrokerageAdmin: req.isBrokerageAdmin,
    tenantBranding: db.get('tenantBranding'),
  });
});

apiRouter.post('/auth/logout', (req: AuthenticatedRequest, res: Response) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : (req.headers['x-auth-token'] as string);

  if (token) {
    destroySession(token);
  }

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'USER_LOGOUT',
    targetEntity: 'SessionToken',
    entityRef: req.user!.id,
    correlationId: `COR-AUTH-${Date.now()}`,
    details: `User '${req.user!.name}' logged out. Session invalidated.`,
    status: 'SUCCESS',
  });

  res.json({ success: true, message: 'Successfully logged out.' });
});

apiRouter.post('/auth/accept-invite', (req: AuthenticatedRequest, res: Response) => {
  const { email, inviteToken, password } = req.body;

  if (!email || !inviteToken || !password) {
    res.status(400).json({ error: 'Bad Request', message: 'Email, invitation token, and password are required to accept an invitation.' });
    return;
  }

  if (password.length < 8) {
    res.status(400).json({ error: 'Weak Password', message: 'Password must be at least 8 characters long.' });
    return;
  }

  const staffList = db.get('staff');
  const member = staffList.find((s) => s.email.toLowerCase() === email?.toLowerCase());

  if (!member) {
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
  if (!member.inviteToken || inviteToken !== member.inviteToken) {
    res.status(400).json({ error: 'Invalid Token', message: 'Invalid or expired invitation token.' });
    return;
  }

  db.transaction((data) => {
    const updatedStaff = data.staff.map((s) =>
      s.id === member.id
        ? { ...s, status: 'Active' as const, password, inviteToken: undefined }
        : s
    );
    data.staff = updatedStaff;
  });

  const updatedMember = db.get('staff').find((s) => s.id === member.id)!;
  const session = createSession(updatedMember.id);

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
    token: session.token,
    user: sanitizeUser(updatedMember),
    expiresAt: new Date(session.expiresAt).toISOString(),
  });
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
  const evaluatedPorts = portsList.map((p) => NeutralPortAdapter.getPortStatus(p.name));
  res.json(evaluatedPorts);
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

  const { name, email, role, assignedBooks } = req.body;
  const staffList = db.get('staff');

  if (email && staffList.some((s) => s.email.toLowerCase() === email.toLowerCase())) {
    res.status(400).json({ error: 'Duplicate Email', message: `Staff account with email '${email}' already exists.` });
    return;
  }

  const inviteToken = `INV-TOK-${crypto.randomBytes(16).toString('hex')}`;

  const newStaff: StaffMember = {
    id: `STF-0${staffList.length + 1}`,
    name: name || 'New Team Member',
    email: email || `user${staffList.length + 1}@hrsinsurance.co.za`,
    role: role || 'Senior Commercial Broker',
    assignedBooks: assignedBooks || ['BOK-01'],
    status: 'Invited',
    inviteToken,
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
    details: `Invited new staff member '${newStaff.name}' (${newStaff.email}) as ${newStaff.role}. Status: Invited. Token: ${inviteToken}`,
    status: 'SUCCESS',
  });

  res.status(201).json({ ...sanitizeUser(newStaff), inviteToken });
});

apiRouter.patch('/staff/:id/status', (req: AuthenticatedRequest, res: Response) => {
  if (!req.isBrokerageAdmin) {
    res.status(403).json({ error: 'Permission Denied', message: 'Only Brokerage Administrators can update staff membership status.' });
    return;
  }

  const { id } = req.params;
  const { status } = req.body; // 'Active' | 'Invited' | 'Suspended'

  const staffList = db.get('staff');
  let updatedMember: StaffMember | null = null;

  const nextStaff = staffList.map((s) => {
    if (s.id === id) {
      updatedMember = { ...s, status };
      return updatedMember;
    }
    return s;
  });

  if (!updatedMember) {
    res.status(404).json({ error: 'Not Found', message: `Staff member ${id} not found.` });
    return;
  }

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
  const accessibleBooks = books.filter((b) => canAccessBook(req.user!, req.isBrokerageAdmin!, b.id));
  res.json(accessibleBooks);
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

  const ledgerEntry: SubmissionLedgerEntry = {
    submissionId: subId,
    tenantId: req.tenantId!,
    submissionType: 'quote',
    submissionState: 'Recorded',
    receivedAt: nowIso,
    correlationId,
    idempotencyKey: idempotency,
    deliveryState: 'Integration Not Configured',
    brokerStatus: 'Recorded (BrokerPro)',
    receiptWording: `Your submission has been recorded in BrokerPro (Ref: ${subId}). Internal processing integration is not yet active for this pilot.`,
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

  db.transaction((data) => {
    data.quotes = [newQuote, ...data.quotes];
  });

  addActivity(req, { eventType: 'Quote recorded', description: `Quote ${quoteId} was recorded in BrokerPro.`, linkedRef: quoteId, correlationRef: correlationId, bookOfBusinessId: targetBookId });
  addNotification(req, { title: 'Quote recorded', description: `${quoteId} is recorded in BrokerPro.`, type: 'info', linkedRef: quoteId, linkedType: 'quote' });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'QUOTE_SUBMITTED_TO_LEDGER',
    targetEntity: 'Quote',
    entityRef: quoteId,
    correlationId,
    details: `Recorded quote submission in BrokerPro ledger (SubId: ${subId}). Provider delivery state: Integration Not Configured.`,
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

  const ledgerEntry: SubmissionLedgerEntry = {
    submissionId: subId,
    tenantId: req.tenantId!,
    submissionType: 'claim',
    submissionState: 'Recorded',
    receivedAt: nowIso,
    correlationId,
    idempotencyKey: idempotency,
    deliveryState: 'Integration Not Configured',
    brokerStatus: 'Recorded (BrokerPro)',
    receiptWording: `Your claim submission has been recorded in BrokerPro (Ref: ${subId}). Internal processing integration is not yet active for this pilot.`,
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

  db.transaction((data) => {
    data.claims = [newClaim, ...data.claims];
    data.actions = [actionItem, ...data.actions];
  });

  addActivity(req, { eventType: 'FNOL recorded', description: `FNOL ${claimId} was recorded in BrokerPro.`, linkedRef: claimId, correlationRef: correlationId, bookOfBusinessId: targetBookId });
  addNotification(req, { title: 'FNOL recorded', description: `${claimId} is recorded in BrokerPro.`, type: 'info', linkedRef: claimId, linkedType: 'claim' });

  db.logAudit({
    tenantId: req.tenantId!,
    actorId: req.user!.id,
    actorName: req.user!.name,
    actorRole: req.user!.role,
    action: 'CLAIM_SUBMITTED_TO_LEDGER',
    targetEntity: 'Claim',
    entityRef: claimId,
    correlationId,
    details: `Recorded FNOL claim submission in BrokerPro ledger (SubId: ${subId}). Provider delivery state: Integration Not Configured.`,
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
  addNotification(req, { title: 'Document upload completed', description: `${newDoc.name} is available in BrokerPro.`, type: 'success', linkedRef: newDoc.linkedRef, linkedType: newDoc.linkedType });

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
  res.json(db.get('notifications') || []);
});

apiRouter.patch('/notifications/:id/read', (req: AuthenticatedRequest, res: Response) => {
  const found = (db.get('notifications') || []).find((item) => item.id === req.params.id);
  if (!found) {
    res.status(404).json({ error: 'Not Found', message: `Notification ${req.params.id} not found.` });
    return;
  }
  const updated = { ...found, unread: false };
  db.set('notifications', db.get('notifications').map((item) => item.id === found.id ? updated : item));
  res.json(updated);
});

apiRouter.patch('/notifications/read-all', (req: AuthenticatedRequest, res: Response) => {
  db.set('notifications', (db.get('notifications') || []).map((item) => ({ ...item, unread: false })));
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
  const now = new Date().toISOString();
  const draft: CommunicationDraft = {
    id: `COM-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    linkedRef: body.linkedRef,
    clientName: body.clientName || '',
    channel: body.channel,
    recipientDisplay: body.recipientDisplay || '',
    subject: body.subject || '',
    body: body.body,
    owner: req.user!.name,
    status: body.channel === 'Email draft' ? 'Ready to copy' : 'Draft',
    createdAt: now,
    updatedAt: now,
    bookOfBusinessId: body.bookOfBusinessId,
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
  const updated: CommunicationDraft = { ...existing, ...req.body, updatedAt: new Date().toISOString() };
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
