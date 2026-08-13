import { Request, Response, NextFunction } from 'express';
import { db } from './db.js';
import { PlatformUser, StaffMember } from '../types.js';
import crypto from 'crypto';

export interface AuthenticatedRequest extends Request {
  tenantId?: string;
  user?: StaffMember;
  platformUser?: PlatformUser;
  isBrokerageAdmin?: boolean;
  isPlatformSuperuser?: boolean;
}

export interface UserSession {
  token: string;
  userId: string;
  tenantId: string;
  principalType: 'brokerage' | 'platform';
  createdAt: number;
  expiresAt: number;
}

const activeSessions = new Map<string, UserSession>();

export function createSession(userId: string): { token: string; user?: StaffMember; platformUser?: PlatformUser; tenantId: string; expiresAt: number } {
  const staffList = db.get('staff');
  const user = staffList.find((s) => s.id === userId || s.email.toLowerCase() === userId.toLowerCase());
  const platformUser = db.get('platformUsers').find((s) => s.id === userId || s.email.toLowerCase() === userId.toLowerCase());
  if (!user && !platformUser) throw new Error(`User '${userId}' not found.`);
  if (user?.status === 'Suspended' || platformUser?.status === 'Suspended') throw new Error(`Account '${user?.name || platformUser?.name}' is suspended.`);

  const token = `TOKEN-${crypto.randomBytes(24).toString('hex')}`;
  const expiresAt = Date.now() + 24 * 3600 * 1000; // 24 hours

  activeSessions.set(token, {
    token,
    userId: (user || platformUser)!.id,
    tenantId: user ? 'hrs-insurance' : 'platform',
    principalType: user ? 'brokerage' : 'platform',
    createdAt: Date.now(),
    expiresAt,
  });

  return { token, user, platformUser, tenantId: user ? 'hrs-insurance' : 'platform', expiresAt };
}

export function destroySession(token: string): boolean {
  return activeSessions.delete(token);
}

export function getSession(token: string): UserSession | undefined {
  return activeSessions.get(token);
}

export function tenantAndAuthMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  // Allow public auth endpoints and document download (which verifies its own signed token)
  const isPublicRoute =
    req.path === '/auth/login' ||
    req.path === '/auth/accept-invite' ||
    req.path.startsWith('/exchange/connector/') ||
    (req.path.startsWith('/documents/') && req.path.endsWith('/download'));

  if (isPublicRoute) {
    req.tenantId = 'hrs-insurance';
    return next();
  }

  // 1. Check Authorization Bearer Header or x-auth-token
  const authHeader = req.headers['authorization'];
  let token = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : (req.headers['x-auth-token'] as string);

  if (!token) {
    db.logAudit({
      tenantId: 'hrs-insurance',
      actorId: 'anonymous',
      actorName: 'Unauthenticated Caller',
      actorRole: 'None',
      action: 'UNAUTHENTICATED_ACCESS_BLOCKED',
      targetEntity: 'ApiBoundary',
      entityRef: req.path,
      correlationId: (req.headers['x-correlation-id'] as string) || `COR-${Date.now()}`,
      details: `Request to ${req.path} rejected due to missing Authorization Bearer token.`,
      status: 'DENIED',
    });

    res.status(401).json({
      error: 'Authentication Required',
      message: 'Access denied: Valid Authorization Bearer token is required.',
      status: 401,
    });
    return;
  }

  // 2. Validate Session Token
  const session = activeSessions.get(token);

  if (!session || Date.now() > session.expiresAt) {
    if (session) activeSessions.delete(token);

    db.logAudit({
      tenantId: 'hrs-insurance',
      actorId: 'anonymous',
      actorName: 'Expired Token Caller',
      actorRole: 'None',
      action: 'INVALID_SESSION_TOKEN',
      targetEntity: 'SessionToken',
      entityRef: token.substring(0, 12),
      correlationId: (req.headers['x-correlation-id'] as string) || `COR-${Date.now()}`,
      details: `Invalid or expired session token presented for path ${req.path}.`,
      status: 'DENIED',
    });

    res.status(401).json({
      error: 'Invalid or Expired Session',
      message: 'Your session token is invalid or expired. Please sign in again.',
      status: 401,
    });
    return;
  }

  // 3. Resolve the fresh principal record from DB
  const staffList = db.get('staff');
  const freshUser = staffList.find((s) => s.id === session.userId);

  if (session.principalType === 'platform') {
    const platformUser = db.get('platformUsers').find((s) => s.id === session.userId);
    if (!platformUser) {
      res.status(401).json({ error: 'Platform Account Not Found', message: 'The platform operator associated with this session no longer exists.', status: 401 });
      return;
    }
    if (platformUser.status === 'Suspended') {
      res.status(403).json({ error: 'Account Suspended', message: 'The platform operator account is suspended.', status: 403 });
      return;
    }
    req.platformUser = platformUser;
    req.isPlatformSuperuser = true;
    req.tenantId = 'platform';
    next();
    return;
  }

  if (!freshUser) {
    res.status(401).json({
      error: 'User Account Not Found',
      message: `User associated with session '${session.userId}' no longer exists.`,
      status: 401,
    });
    return;
  }

  // 4. Enforce Account Status Restrictions
  if (freshUser.status === 'Suspended') {
    db.logAudit({
      tenantId: 'hrs-insurance',
      actorId: freshUser.id,
      actorName: freshUser.name,
      actorRole: freshUser.role,
      action: 'SUSPENDED_USER_ACCESS_BLOCKED',
      targetEntity: 'StaffMembership',
      entityRef: freshUser.id,
      correlationId: (req.headers['x-correlation-id'] as string) || `COR-${Date.now()}`,
      details: `Suspended user '${freshUser.name}' attempted API call. Access blocked.`,
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Account Suspended',
      message: `Staff account '${freshUser.name}' is currently suspended. Operational access revoked.`,
      status: 403,
    });
    return;
  }

  if (freshUser.status === 'Invited') {
    db.logAudit({
      tenantId: 'hrs-insurance',
      actorId: freshUser.id,
      actorName: freshUser.name,
      actorRole: freshUser.role,
      action: 'UNACCEPTED_INVITE_ACCESS_BLOCKED',
      targetEntity: 'StaffMembership',
      entityRef: freshUser.id,
      correlationId: (req.headers['x-correlation-id'] as string) || `COR-${Date.now()}`,
      details: `Invited user '${freshUser.name}' attempted API invocation before accepting invitation. Access blocked.`,
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Invitation Pending Acceptance',
      message: `Staff account '${freshUser.name}' is invited. You must accept the invitation and set a password before accessing workspace features.`,
      status: 403,
    });
    return;
  }

  // 5. Enforce Tenant Boundary Protection
  const headerTenant = req.headers['x-tenant-id'] as string;
  if (headerTenant && headerTenant !== 'hrs-insurance') {
    db.logAudit({
      tenantId: headerTenant,
      actorId: freshUser.id,
      actorName: freshUser.name,
      actorRole: freshUser.role,
      action: 'CROSS_TENANT_ACCESS_ATTEMPT',
      targetEntity: 'TenantBoundary',
      entityRef: headerTenant,
      correlationId: (req.headers['x-correlation-id'] as string) || `COR-${Date.now()}`,
      details: `User '${freshUser.name}' attempted access to unassigned tenant '${headerTenant}'. Access blocked.`,
      status: 'DENIED',
    });

    res.status(403).json({
      error: 'Tenant Access Denied',
      message: `Tenant '${headerTenant}' is isolated and inaccessible from this workspace boundary.`,
      status: 403,
    });
    return;
  }

  req.tenantId = 'hrs-insurance';
  req.user = freshUser;
  req.isBrokerageAdmin =
    freshUser.role.includes('Administrator') || freshUser.role.includes('Operations Manager');

  next();
}

/**
 * Helper to check if user has access to a specific book of business ID
 */
export function canAccessBook(user: StaffMember, isAdmin: boolean, bookId?: string): boolean {
  if (isAdmin) return true;
  if (!bookId) return false;
  return user.assignedBooks.includes(bookId);
}
