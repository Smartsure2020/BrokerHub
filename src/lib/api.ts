import { 
  Client, 
  Quote, 
  Claim, 
  DocumentItem, 
  ActionRequiredItem, 
  StaffMember, 
  BookOfBusiness, 
  TenantBranding, 
  NeutralIntegrationPort,
  DraftItem,
  NotificationItem,
  CommunicationDraft
  , PlatformUser, BrokerageWorkspaceRecord, PlatformActivityEntry, ProvisioningReceipt, IntegrationException, ExchangeOverview
} from '../types';

let activeUserId = localStorage.getItem('brokerpro_user_id') || '';
let activeAuthToken = localStorage.getItem('brokerpro_token') || '';
let activeTenantId = 'hrs-insurance';

export function setActiveUserId(userId: string) {
  activeUserId = userId;
  localStorage.setItem('brokerpro_user_id', userId);
}

export function setAuthToken(token: string) {
  activeAuthToken = token;
  localStorage.setItem('brokerpro_token', token);
}

export function clearSession() {
  activeUserId = '';
  activeAuthToken = '';
  localStorage.removeItem('brokerpro_user_id');
  localStorage.removeItem('brokerpro_token');
}

export function getActiveUserId(): string {
  return activeUserId;
}

export function getAuthToken(): string {
  return activeAuthToken;
}

export function setActiveTenantId(tenantId: string) {
  activeTenantId = tenantId;
}

async function fetchApi<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(activeAuthToken ? { 'Authorization': `Bearer ${activeAuthToken}` } : {}),
    'x-tenant-id': activeTenantId,
    ...(options.headers || {}),
  };

  const response = await fetch(`/api${endpoint}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ message: response.statusText }));
    const error = new Error(errorData.message || `API Error (${response.status})`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }

  return response.json();
}

export const api = {
  // Auth & Session
  login: (emailOrUserId: string, password?: string) => fetchApi<{ token: string; user?: StaffMember; platformUser?: PlatformUser; principalType: 'brokerage' | 'platform'; tenantId: string; expiresAt: string; tenantBranding: TenantBranding | null }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ userId: emailOrUserId, password }),
  }),
  logout: () => fetchApi<{ success: boolean }>('/auth/logout', { method: 'POST' }),
  acceptInvite: (email: string, inviteToken?: string, password?: string) => fetchApi<{ token: string; user: StaffMember; expiresAt: string }>('/auth/accept-invite', {
    method: 'POST',
    body: JSON.stringify({ email, inviteToken, password }),
  }),
  getMe: () => fetchApi<{ user?: StaffMember; platformUser?: PlatformUser; principalType: 'brokerage' | 'platform'; tenantId: string; isBrokerageAdmin: boolean; isPlatformSuperuser: boolean; tenantBranding: TenantBranding | null }>('/auth/me'),

  // Platform control centre
  getPlatformWorkspaces: () => fetchApi<BrokerageWorkspaceRecord[]>('/platform/workspaces'),
  getPlatformActivity: () => fetchApi<PlatformActivityEntry[]>('/platform/activity'),
  createBrokerageWorkspace: (data: any) => fetchApi<{ workspace: BrokerageWorkspaceRecord; provisioningReceipt: ProvisioningReceipt }>('/platform/workspaces/onboarding', { method: 'POST', body: JSON.stringify(data) }),
  updateBrokerageLifecycle: (tenantId: string, lifecycleState: BrokerageWorkspaceRecord['lifecycleState']) => fetchApi<BrokerageWorkspaceRecord>(`/platform/workspaces/${tenantId}/lifecycle`, { method: 'PATCH', body: JSON.stringify({ lifecycleState }) }),

  // Drafts
  getDrafts: () => fetchApi<DraftItem[]>('/drafts'),
  saveDraft: (draftData: Partial<DraftItem>, signal?: AbortSignal) => fetchApi<DraftItem>('/drafts', {
    method: 'POST',
    signal,
    body: JSON.stringify(draftData),
  }),
  deleteDraft: (id: string) => fetchApi<{ success: boolean; message: string }>(`/drafts/${id}`, {
    method: 'DELETE',
  }),

  // Portfolio, activity and operational state
  getPolicies: () => fetchApi<any[]>('/policies'),
  getActivities: () => fetchApi<any[]>('/activity'),
  getNotifications: () => fetchApi<NotificationItem[]>('/notifications'),
  markNotificationRead: (id: string) => fetchApi<NotificationItem>(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () => fetchApi<{ success: boolean }>('/notifications/read-all', { method: 'PATCH' }),
  getCommunications: () => fetchApi<CommunicationDraft[]>('/communications'),
  createCommunication: (data: Partial<CommunicationDraft>) => fetchApi<CommunicationDraft>('/communications', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  updateCommunication: (id: string, data: Partial<CommunicationDraft>) => fetchApi<CommunicationDraft>(`/communications/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
  getSlaPreferences: () => fetchApi<any>('/tenant/sla-preferences'),
  updateSlaPreferences: (data: any) => fetchApi<any>('/tenant/sla-preferences', { method: 'PUT', body: JSON.stringify(data) }),

  // Tenant & Branding
  getBranding: () => fetchApi<TenantBranding>('/tenant/branding'),
  updateBranding: (branding: TenantBranding) => 
    fetchApi<{ success: boolean; branding: TenantBranding }>('/tenant/branding', {
      method: 'PUT',
      body: JSON.stringify(branding),
    }),

  // Neutral Ports
  getPorts: () => fetchApi<NeutralIntegrationPort[]>('/tenant/ports'),
  updatePortMetadata: (id: string, data: Partial<NeutralIntegrationPort>) => fetchApi<NeutralIntegrationPort>(`/tenant/ports/${id}/metadata`, { method: 'PATCH', body: JSON.stringify(data) }),
  updatePortConnection: (id: string, enabled: boolean) => fetchApi<NeutralIntegrationPort>(`/tenant/ports/${id}/connection`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
  getIntegrationExceptions: () => fetchApi<IntegrationException[]>('/tenant/integration-exceptions'),
  createIntegrationException: (data: Partial<IntegrationException>) => fetchApi<IntegrationException>('/tenant/integration-exceptions', { method: 'POST', body: JSON.stringify(data) }),
  updateIntegrationExceptionState: (id: string, state: IntegrationException['state']) => fetchApi<IntegrationException>(`/tenant/integration-exceptions/${id}/state`, { method: 'PATCH', body: JSON.stringify({ state }) }),

  // Neutral submission exchange and reconciliation
  getExchangeOverview: () => fetchApi<ExchangeOverview>('/exchange/overview'),
  runExchangeReconciliation: () => fetchApi<{ checked: number; flagged: number; eventIds: string[] }>('/exchange/reconcile', { method: 'POST' }),
  requeueExchangeEvent: (id: string) => fetchApi<any>(`/exchange/outbox/${id}/requeue`, { method: 'POST' }),

  // Staff & Membership
  getStaff: () => fetchApi<StaffMember[]>('/staff'),
  inviteStaff: (data: Partial<StaffMember>) => 
    fetchApi<StaffMember>('/staff/invite', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateStaffStatus: (id: string, status: 'Active' | 'Invited' | 'Suspended') => 
    fetchApi<StaffMember>(`/staff/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // Books of Business
  getBooks: () => fetchApi<BookOfBusiness[]>('/books'),
  createBook: (name: string) => fetchApi<BookOfBusiness>('/books', { method: 'POST', body: JSON.stringify({ name }) }),
  assignBook: (id: string, staffId: string) => fetchApi<{ book: BookOfBusiness; staff: StaffMember }>(`/books/${id}/assign`, { method: 'PATCH', body: JSON.stringify({ staffId }) }),

  // Clients
  getClients: () => fetchApi<Client[]>('/clients'),
  createClient: (clientData: Partial<Client>) => 
    fetchApi<Client>('/clients', {
      method: 'POST',
      body: JSON.stringify(clientData),
    }),

  // Quotes
  getQuotes: () => fetchApi<Quote[]>('/quotes'),
  getQuoteById: (id: string) => fetchApi<Quote>(`/quotes/${id}`),
  submitQuote: (quoteData: Partial<Quote>, idempotencyKey?: string) => 
    fetchApi<{ duplicate: boolean; quote: Quote }>('/quotes', {
      method: 'POST',
      body: JSON.stringify({ quoteData, idempotencyKey }),
    }),
  updateQuoteStatus: (id: string, status: string) => 
    fetchApi<Quote>(`/quotes/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // Claims
  getClaims: () => fetchApi<Claim[]>('/claims'),
  getClaimById: (id: string) => fetchApi<Claim>(`/claims/${id}`),
  submitClaim: (claimData: Partial<Claim>, idempotencyKey?: string) => 
    fetchApi<{ duplicate: boolean; claim: Claim }>('/claims', {
      method: 'POST',
      body: JSON.stringify({ claimData, idempotencyKey }),
  }),
  updateClaimChecklist: (id: string, checkName: string, status: 'uploaded' | 'missing') =>
    fetchApi<Claim>(`/claims/${id}/checklist`, {
      method: 'PATCH',
      body: JSON.stringify({ checkName, status }),
    }),

  // Documents & Expiring Signed URLs
  getDocuments: () => fetchApi<DocumentItem[]>('/documents'),
  uploadDocument: (docData: Partial<DocumentItem>, bufferBase64?: string) => 
    fetchApi<DocumentItem>('/documents/upload', {
      method: 'POST',
      body: JSON.stringify({ ...docData, bufferBase64 }),
    }),
  generateSignedUrl: (id: string) => 
    fetchApi<{ documentId: string; signedUrl: string; expiresAt: string; validitySeconds: number }>(
      `/documents/${id}/sign-url`,
      { method: 'POST' }
    ),

  // Actions Required Queue
  getActions: () => fetchApi<ActionRequiredItem[]>('/actions'),
  reassignAction: (id: string, owner: string) => 
    fetchApi<ActionRequiredItem>(`/actions/${id}/reassign`, {
      method: 'PATCH',
      body: JSON.stringify({ owner }),
    }),

  // Audit Trail Logs
  getAuditLogs: () => fetchApi<any[]>('/audit-logs'),

  // Submission Ledger Receipt
  getLedgerReceipt: (submissionId: string) => fetchApi<any>(`/ledger/receipts/${submissionId}`),
};
