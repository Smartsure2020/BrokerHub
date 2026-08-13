import {
  BookOfBusiness,
  BrokerageWorkspaceRecord,
  PlatformUser,
  NeutralIntegrationPort,
  StaffMember,
  TenantBranding,
  UserRole,
} from '../types';

/** Baseline tenant configuration only. Operational records are intentionally empty at runtime. */
export const DEFAULT_TENANT_BRANDING: TenantBranding = {
  tenantId: 'hrs-insurance',
  brokerageName: 'HRS Insurance Brokers (Pty) Ltd',
  logoUrl: '',
  primaryColor: '#000d22',
  accentColor: '#0F6E56',
  coBrandingText: 'Brokerage workspace',
  subdomain: 'hrs.brokerpro.local',
  status: 'Published',
  verifiedDomain: '',
};

export const INITIAL_PLATFORM_USERS: PlatformUser[] = [
  {
    id: 'PLT-01',
    name: 'BrokerPro Platform Operator',
    email: 'platform@brokerpro.local',
    role: 'Platform Superuser',
    status: 'Active',
  },
];

export const INITIAL_BROKERAGE_WORKSPACES: BrokerageWorkspaceRecord[] = [
  {
    tenantId: 'hrs-insurance',
    legalName: 'HRS Insurance Brokers (Pty) Ltd',
    tradingName: 'HRS Insurance Brokers',
    primaryContactName: 'Johan Meyer',
    primaryContactEmail: 'johan.m@hrsinsurance.co.za',
    intendedSubdomain: 'hrs',
    branding: { ...DEFAULT_TENANT_BRANDING },
    lifecycleState: 'Active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export const INITIAL_BOOKS_OF_BUSINESS: BookOfBusiness[] = [
  { id: 'BOK-01', tenantId: 'hrs-insurance', name: 'Commercial Property & Multi-Peril', clientCount: 0, totalSumInsured: 0, assignedBroker: '' },
  { id: 'BOK-02', tenantId: 'hrs-insurance', name: 'Heavy Transport & Logistics Fleet', clientCount: 0, totalSumInsured: 0, assignedBroker: '' },
  { id: 'BOK-03', tenantId: 'hrs-insurance', name: 'Corporate Liability & Cyber', clientCount: 0, totalSumInsured: 0, assignedBroker: '' },
  { id: 'BOK-04', tenantId: 'hrs-insurance', name: 'Engineering & Plant All-Risks', clientCount: 0, totalSumInsured: 0, assignedBroker: '' },
];

export const INITIAL_STAFF_MEMBERS: StaffMember[] = [
  {
    id: 'STF-01', name: 'Johan Meyer', email: 'johan.m@hrsinsurance.co.za', role: 'Brokerage Administrator (HRS)' as UserRole,
    assignedBooks: ['BOK-01', 'BOK-02'], status: 'Active', password: 'BrokerPro2026!', quotesCount: 0, quotesCapacityPct: 0, claimsCount: 0, claimsCapacityPct: 0, dueTodayCount: 0,
  },
  {
    id: 'STF-02', name: 'John Smith', email: 'john.s@hrsinsurance.co.za', role: 'Senior Commercial Broker',
    assignedBooks: ['BOK-03'], status: 'Active', password: 'BrokerPro2026!', quotesCount: 0, quotesCapacityPct: 0, claimsCount: 0, claimsCapacityPct: 0, dueTodayCount: 0,
  },
  {
    id: 'STF-03', name: 'Amara Patel', email: 'amara.p@hrsinsurance.co.za', role: 'Claims Liaison',
    assignedBooks: ['BOK-04'], status: 'Active', password: 'BrokerPro2026!', quotesCount: 0, quotesCapacityPct: 0, claimsCount: 0, claimsCapacityPct: 0, dueTodayCount: 0,
  },
  {
    id: 'STF-04', name: 'Sarah van Wyk', email: 'sarah.vw@hrsinsurance.co.za', role: 'Brokerage Operations Manager',
    assignedBooks: ['BOK-01', 'BOK-02', 'BOK-03', 'BOK-04'], status: 'Active', password: 'BrokerPro2026!', quotesCount: 0, quotesCapacityPct: 0, claimsCount: 0, claimsCapacityPct: 0, dueTodayCount: 0,
  },
];

export const INITIAL_NEUTRAL_PORTS: NeutralIntegrationPort[] = [
  { id: 'PORT-01', name: 'Quote Submission Port', responsibility: 'Records quote submissions for later processing handoff', status: 'Integration Not Configured', lastHealthCheck: '', environment: 'Not selected', metadataState: 'Unconfigured', connectionState: 'Disabled' },
  { id: 'PORT-02', name: 'Claim Submission Port', responsibility: 'Records FNOL and evidence intake for later processing handoff', status: 'Integration Not Configured', lastHealthCheck: '', environment: 'Not selected', metadataState: 'Unconfigured', connectionState: 'Disabled' },
  { id: 'PORT-03', name: 'Policy Status Feed Port', responsibility: 'Receives read-only policy status updates', status: 'Integration Not Configured', lastHealthCheck: '', environment: 'Not selected', metadataState: 'Unconfigured', connectionState: 'Disabled' },
  { id: 'PORT-04', name: 'Status Update Feed Port', responsibility: 'Receives broker-safe record status updates', status: 'Integration Not Configured', lastHealthCheck: '', environment: 'Not selected', metadataState: 'Unconfigured', connectionState: 'Disabled' },
  { id: 'PORT-05', name: 'Document Handoff Port', responsibility: 'Provides neutral document handoff metadata', status: 'Integration Not Configured', lastHealthCheck: '', environment: 'Not selected', metadataState: 'Unconfigured', connectionState: 'Disabled' },
  { id: 'PORT-06', name: 'Email Intake Port', responsibility: 'Receives email intake metadata', status: 'Integration Not Configured', lastHealthCheck: '', environment: 'Not selected', metadataState: 'Unconfigured', connectionState: 'Disabled' },
  { id: 'PORT-07', name: 'Notification Delivery Port', responsibility: 'Delivers notifications outside BrokerPro', status: 'Integration Not Configured', lastHealthCheck: '', environment: 'Not selected', metadataState: 'Unconfigured', connectionState: 'Disabled' },
];
