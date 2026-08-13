export type ViewTab = 
  | 'auth'
  | 'dashboard' 
  | 'actions-required' 
  | 'clients' 
  | 'client-detail'
  | 'policies'
  | 'policy-detail'
  | 'quotes' 
  | 'new-quote' 
  | 'quote-detail'
  | 'claims' 
  | 'fnol-claim' 
  | 'claim-detail'
  | 'documents' 
  | 'communications'
  | 'exchange'
  | 'brokerage-admin'
  | 'brokerage-team'
  | 'team-workload'
  | 'admin-queue'
  | 'platform-control';

export type PlatformWorkspaceLifecycle = 'Draft' | 'Pilot' | 'Active' | 'Suspended';
export type IntegrationMetadataState = 'Unconfigured' | 'Standby' | 'Exception';
export type IntegrationConnectionState = 'Disabled' | 'Enabled';
export type ExchangeOutboxState = 'Blocked' | 'Queued' | 'Awaiting Acknowledgement' | 'Acknowledged' | 'Failed' | 'Reconciliation Required';
export type ExchangeRecordType = 'quote' | 'claim';

export type UserRole = 
  | 'Brokerage Administrator (HRS)'
  | 'Senior Commercial Broker'
  | 'Claims Liaison'
  | 'Brokerage Operations Manager'
  | 'Auditor / Read-Only'
  | 'Primary Broker (Johan Meyer)'
  | 'Claims Specialist (John Smith)'
  | 'Admin Coordinator (Amara Patel)'
  | 'Manager (Sarah van Wyk)';

export interface BookOfBusiness {
  id: string;
  tenantId?: string;
  name: string; // e.g. "Commercial Property & Fleet", "Heavy Transport", "Liability & Cyber"
  clientCount: number;
  totalSumInsured: number;
  assignedBroker: string;
}

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatarUrl?: string;
  assignedBooks: string[]; // Book IDs
  status: 'Active' | 'Invited' | 'Suspended';
  passwordHash?: string;
  credentialVersion?: 1;
  inviteTokenHash?: string;
  inviteExpiresAt?: string;
  quotesCount: number;
  quotesCapacityPct: number;
  claimsCount: number;
  claimsCapacityPct: number;
  dueTodayCount: number;
}

export interface DraftItem {
  id: string;
  type: 'quote' | 'claim';
  title: string;
  clientName: string;
  bookOfBusinessId: string;
  ownerId: string;
  data: any;
  updatedAt: string;
  version: number;
}

export interface Client {
  id: string; // e.g. CL-20394
  name: string;
  primaryContact: string;
  contactRole: string; // Director
  policyCount: number;
  renewalDate: string; // e.g. "2026-03-12"
  isRenewalUrgent?: boolean;
  openQuotesCount: number;
  openClaimsCount: number;
  nextAction: string;
  nextActionType?: 'teal' | 'red' | 'muted';
  type: 'Commercial' | 'Fleet' | 'Property' | 'Professional';
  owner: string;
  bookOfBusinessId?: string;
  email?: string;
  phone?: string;
}

export interface PolicyRecord {
  id: string; // e.g. POL-NDL-9921
  tenantId: string;
  clientId: string;
  clientName: string;
  bookOfBusinessId: string;
  policyNumber: string;
  productLine: string;
  insurerDisplayName: string;
  status: 'Active' | 'Pending Renewal' | 'Lapsed' | 'Cancelled' | 'Integration Not Configured';
  inceptionDate: string;
  renewalDate: string;
  premiumAmount: number;
  premiumFrequency: 'Monthly' | 'Annual';
  relationshipOwnerId: string;
  sourceState: 'Local Record' | 'External Feed' | 'Integration Not Configured';
  sourceUpdatedAt: string;
}

export interface SubmissionLedgerEntry {
  submissionId: string; // e.g. SUB-HRS-2026-00428
  tenantId: string; // hrs-insurance
  submissionType: 'quote' | 'claim';
  submissionState: 'Draft' | 'Submitted' | 'Recorded' | 'Routing' | 'Acknowledged' | 'Exception';
  receivedAt: string; // ISO string
  correlationId: string;
  idempotencyKey: string;
  deliveryState: 'Integration Not Configured' | 'Queued' | 'Awaiting Acknowledgement' | 'Acknowledged' | 'Failed' | 'Reconciliation Required';
  brokerStatus: string; // Confirmed external BrokerPro status
  receiptWording: string;
}

export interface Quote {
  id: string; // e.g. QT-2026-00428
  clientName: string;
  productLine: string; // Commercial Motor, Comm. Multi-Peril
  premium: number; // e.g. 18450
  premiumInterval: 'mo' | 'yr';
  status: 'Draft' | 'Recorded in BrokerPro' | 'Recorded (BrokerPro)' | 'Awaiting broker information' | 'Ready for internal review' | 'Under review' | 'Terms received' | 'Client review' | 'Accepted' | 'Declined' | 'Closed' | 'Integration not configured' | 'Integration Not Configured';
  riskProfile: 'Standard' | 'High' | 'Low';
  validUntil: string;
  underwritingNotes: string[];
  includedDocs: string[];
  lastActivity: string; // ISO string or relative time
  annualTurnover?: number;
  sumInsured?: number;
  excess?: number;
  bookOfBusinessId?: string;
  submissionLedgerRef?: SubmissionLedgerEntry;
}

export interface Claim {
  id: string; // CLM-2026-00184
  clientName: string;
  incidentType: string; // Auto Incident, Property Claim
  status: 'Draft FNOL' | 'Draft' | 'Recorded in BrokerPro' | 'Recorded (BrokerPro)' | 'Awaiting evidence' | 'Awaiting docs' | 'Ready for internal review' | 'Under review' | 'Update available' | 'In assessment' | 'Integration not configured' | 'Integration Not Configured' | 'Closed';
  valueZAR: number; // 86400
  incidentSummary: string;
  checklist: {
    name: string;
    status: 'uploaded' | 'missing';
    uploadedDate?: string;
  }[];
  dateOfIncident: string;
  policyRefProvided?: string;
  assignedAssessor?: string;
  bookOfBusinessId?: string;
  submissionLedgerRef?: SubmissionLedgerEntry;
}

export interface DocumentItem {
  id: string;
  name: string;
  fileSize: string;
  fileType: 'XLSX' | 'PDF' | 'Archive' | 'JPG' | 'DOCX';
  linkedRef: string; // QT-2026-00428, CLM-2026-00184, POL-NDL-9921, CL-20394
  linkedType: 'quote' | 'claim' | 'policy' | 'client';
  visibilityStatus: 'Broker Visible' | 'Client Ready' | 'Private Tenant Document' | 'Needs Review';
  dateUpdated: string;
  version?: string;
  fileCount?: number;
  bookOfBusinessId?: string;
}

export interface ActionRequiredItem {
  id: string;
  recordId: string; // CLM-2026-00184 or QT-2026-00428
  recordType: string; // Property Claim, New Business Quote, Renewal
  priority: 'Urgent' | 'Today' | '+2 Days';
  clientEntity: string;
  owner: string;
  bottleneck: string; // "Awaiting evidence upload"
  nextActionText: string; // "Next: Request evidence"
  hasWarning?: boolean;
  exceptionCategory?: 'Integration Not Configured' | 'Broker Action Needed' | 'Document Pending';
  bookOfBusinessId?: string;
  dueDate?: string;
  createdDate?: string;
}

export interface CommunicationDraft {
  id: string;
  linkedRef: string;
  clientName: string;
  channel: 'Email draft' | 'Phone note' | 'BrokerPro note';
  recipientDisplay: string;
  subject: string;
  body: string;
  owner: string;
  status: 'Draft' | 'Ready to copy' | 'Delivery integration not configured';
  createdAt: string;
  updatedAt: string;
  bookOfBusinessId?: string;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  actorDisplayName: string;
  eventType: string;
  description: string;
  source: 'BrokerPro' | 'External integration';
  linkedRef: string;
  correlationRef?: string;
  bookOfBusinessId?: string;
}

export interface SLAPreferences {
  urgentThresholdHours: number;
  overdueThresholdHours: number;
  renewalWarningDays: number;
  dashboardPriorityOrdering: 'urgent-first' | 'date-first';
}

/** @deprecated Kept as a compatibility alias for older prototype components. */
export type SLAPpreferences = SLAPreferences;

export interface TenantBranding {
  tenantId: string;
  brokerageName: string;
  logoUrl: string;
  primaryColor: string;
  accentColor: string;
  coBrandingText: string;
  subdomain: string;
  status: 'Published' | 'Draft';
  verifiedDomain: string;
}

export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  role: 'Platform Superuser';
  status: 'Active' | 'Suspended';
}

export interface BrokerageWorkspaceRecord {
  tenantId: string;
  legalName: string;
  tradingName: string;
  primaryContactName: string;
  primaryContactEmail: string;
  intendedSubdomain: string;
  branding: TenantBranding;
  plannedBooks?: string[];
  initialAdministratorName?: string;
  initialAdministratorEmail?: string;
  initialAdministratorRole?: string;
  lifecycleState: PlatformWorkspaceLifecycle;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformActivityEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  action: string;
  workspaceId: string;
  correlationId: string;
  details: string;
}

export interface ProvisioningReceipt {
  id: string;
  workspaceId: string;
  issuedAt: string;
  correlationId: string;
  result: 'Workspace record created';
  message: string;
  activationDependencies: string[];
}

export interface NeutralIntegrationPort {
  id: string;
  name: string;
  responsibility: string;
  status: 'Integration Not Configured' | 'Configured';
  lastHealthCheck: string;
  detail?: string;
  owner?: string;
  environment?: 'Not selected' | 'Sandbox' | 'Pilot' | 'Production';
  metadataState?: IntegrationMetadataState;
  lastCheckedAt?: string;
  supportContact?: string;
  connectionState?: IntegrationConnectionState;
}

export interface IntegrationException {
  id: string;
  portId: string;
  correlationId: string;
  occurredAt: string;
  summary: string;
  state: 'Open' | 'Acknowledged' | 'Resolved';
}

export interface ExchangeOutboxEvent {
  id: string;
  tenantId: string;
  portId: 'PORT-01' | 'PORT-02';
  recordType: ExchangeRecordType;
  recordId: string;
  submissionId: string;
  bookOfBusinessId: string;
  correlationId: string;
  idempotencyKey: string;
  payloadHash: string;
  schemaVersion: '1.0';
  payload: {
    recordId: string;
    submissionId: string;
    recordType: ExchangeRecordType;
    clientName: string;
    category: string;
    bookOfBusinessId: string;
    documentRefs: string[];
  };
  state: ExchangeOutboxState;
  createdAt: string;
  updatedAt: string;
  attemptCount: number;
  lastAttemptAt?: string;
  acknowledgedAt?: string;
  externalReference?: string;
  lastError?: string;
}

export interface ExchangeAcknowledgement {
  id: string;
  tenantId: string;
  outboxEventId: string;
  recordId: string;
  bookOfBusinessId: string;
  correlationId: string;
  idempotencyKey: string;
  payloadHash: string;
  externalReference: string;
  acknowledgedAt: string;
  receivedAt: string;
}

export interface ExchangeStatusEvent {
  id: string;
  tenantId: string;
  recordType: ExchangeRecordType;
  recordId: string;
  bookOfBusinessId: string;
  correlationId: string;
  idempotencyKey: string;
  payloadHash: string;
  externalReference?: string;
  sequence: number;
  status: string;
  occurredAt: string;
  receivedAt: string;
  disposition: 'Applied' | 'Duplicate' | 'Stale';
}

export interface EmailIntakeRecord {
  id: string;
  tenantId: string;
  messageId: string;
  idempotencyKey: string;
  payloadHash: string;
  correlationId: string;
  subject: string;
  senderDisplay: string;
  receivedAt: string;
  recordedAt: string;
  linkedRecordId?: string;
  linkedRecordType?: ExchangeRecordType | 'policy' | 'client';
  bookOfBusinessId?: string;
  state: 'Matched' | 'Unmatched';
}

export interface ExchangeOverview {
  summary: {
    total: number;
    blocked: number;
    queued: number;
    awaitingAcknowledgement: number;
    acknowledged: number;
    failed: number;
    reconciliationRequired: number;
    unmatchedEmail: number;
    attentionRequired: number;
  };
  outbox: ExchangeOutboxEvent[];
  acknowledgements: ExchangeAcknowledgement[];
  statusEvents: ExchangeStatusEvent[];
  emailIntake: EmailIntakeRecord[];
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  time: string;
  type: 'urgent' | 'info' | 'success';
  unread: boolean;
  linkedRef?: string;
  linkedType?: 'quote' | 'claim' | 'policy' | 'client' | 'document' | 'action';
  bookOfBusinessId?: string;
}

export interface TeamMemberWorkload {
  id: string;
  name: string;
  role: string;
  statusBadge: string;
  statusType: 'teal' | 'amber' | 'blue' | 'red';
  quotesCount: number;
  quotesCapacityPct: number;
  claimsCount: number;
  claimsCapacityPct: number;
  adminItemsCount?: number;
  dueTodayCount: number;
  dueTodayLabel: string;
  actionText: string;
}
