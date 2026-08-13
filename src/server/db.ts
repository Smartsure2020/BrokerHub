import fs from 'fs';
import path from 'path';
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
  NotificationItem, 
  TeamMemberWorkload,
  DraftItem,
  PolicyRecord,
  CommunicationDraft,
  ActivityEvent,
  SLAPreferences
  , BrokerageWorkspaceRecord, PlatformActivityEntry, PlatformUser, ProvisioningReceipt, IntegrationException, ExchangeOutboxEvent, ExchangeAcknowledgement, ExchangeStatusEvent, EmailIntakeRecord
} from '../types.js';
import { AuditLogEntry } from './types.js';
import { hashOpaqueToken, hashPassword } from './security/credentials.js';
import { 
  DEFAULT_TENANT_BRANDING, 
  INITIAL_BOOKS_OF_BUSINESS,
  INITIAL_STAFF_MEMBERS,
  INITIAL_NEUTRAL_PORTS,
  INITIAL_BROKERAGE_WORKSPACES,
  INITIAL_PLATFORM_USERS,
} from '../data/mockData.js';

export interface DatabaseSchema {
  tenantBranding: TenantBranding;
  books: BookOfBusiness[];
  staff: StaffMember[];
  ports: NeutralIntegrationPort[];
  clients: Client[];
  quotes: Quote[];
  claims: Claim[];
  documents: DocumentItem[];
  actions: ActionRequiredItem[];
  notifications: NotificationItem[];
  teamWorkload: TeamMemberWorkload[];
  auditLogs: AuditLogEntry[];
  drafts: DraftItem[];
  policies: PolicyRecord[];
  communications: CommunicationDraft[];
  activityEvents: ActivityEvent[];
  slaPreferences: SLAPreferences;
  documentFiles: Record<string, { bufferBase64: string; mimeType: string; name: string }>;
  platformUsers: PlatformUser[];
  brokerageWorkspaces: BrokerageWorkspaceRecord[];
  platformActivity: PlatformActivityEntry[];
  provisioningReceipts: ProvisioningReceipt[];
  integrationExceptions: IntegrationException[];
  exchangeOutbox: ExchangeOutboxEvent[];
  exchangeAcknowledgements: ExchangeAcknowledgement[];
  exchangeStatusEvents: ExchangeStatusEvent[];
  emailIntakeRecords: EmailIntakeRecord[];
}

const DATA_DIR =
  process.env.BROKERPRO_DATA_DIR ||
  path.join(process.cwd(), 'src', 'server');

const DB_FILE_PATH = path.join(DATA_DIR, 'db.json');

export function migrateLegacyCredentials(data: DatabaseSchema): boolean {
  const bootstrapPassword = process.env.BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD;
  let changed = false;
  data.staff = data.staff.map((member) => {
    const legacy = member as StaffMember & { password?: string; inviteToken?: string };
    const next = { ...legacy } as StaffMember & { password?: string; inviteToken?: string };
    const hasUnversionedCredential = Boolean(legacy.passwordHash) && legacy.credentialVersion !== 1;
    if (legacy.password || hasUnversionedCredential) {
      if (legacy.id === 'STF-01' && bootstrapPassword) {
        next.passwordHash = hashPassword(bootstrapPassword);
        next.credentialVersion = 1;
        next.status = 'Active';
      } else {
        delete next.passwordHash;
        delete next.credentialVersion;
        next.status = 'Suspended';
      }
      changed = true;
    }
    if (legacy.inviteToken && !legacy.inviteTokenHash) {
      next.inviteTokenHash = hashOpaqueToken(legacy.inviteToken);
      next.inviteExpiresAt ||= new Date(Date.now() + 72 * 3600 * 1000).toISOString();
      changed = true;
    }
    if ('password' in next) { delete next.password; changed = true; }
    if ('inviteToken' in next) { delete next.inviteToken; changed = true; }
    return next;
  });
  return changed;
}

function getDefaultData(): DatabaseSchema {
  return {
    tenantBranding: { ...DEFAULT_TENANT_BRANDING },
    books: INITIAL_BOOKS_OF_BUSINESS.map((book) => ({ ...book, clientCount: 0, totalSumInsured: 0 })),
    staff: INITIAL_STAFF_MEMBERS.map((member) => ({ ...member, assignedBooks: [...member.assignedBooks] })),
    ports: [...INITIAL_NEUTRAL_PORTS],
    clients: [],
    quotes: [],
    claims: [],
    documents: [],
    actions: [],
    notifications: [],
    teamWorkload: [],
    auditLogs: [],
    drafts: [],
    policies: [],
    communications: [],
    activityEvents: [],
    slaPreferences: {
      urgentThresholdHours: 24,
      overdueThresholdHours: 48,
      renewalWarningDays: 60,
      dashboardPriorityOrdering: 'urgent-first',
    },
    documentFiles: {},
    platformUsers: [...INITIAL_PLATFORM_USERS],
    brokerageWorkspaces: INITIAL_BROKERAGE_WORKSPACES.map((workspace) => ({ ...workspace, branding: { ...workspace.branding } })),
    platformActivity: [],
    provisioningReceipts: [],
    integrationExceptions: [],
    exchangeOutbox: [],
    exchangeAcknowledgements: [],
    exchangeStatusEvents: [],
    emailIntakeRecords: [],
  };
}

class DatabaseService {
  private data: DatabaseSchema;

  constructor() {
    this.data = this.loadData();
  }

  private loadData(): DatabaseSchema {
    try {
      if (fs.existsSync(DB_FILE_PATH)) {
        const fileContent = fs.readFileSync(DB_FILE_PATH, 'utf-8');
        const loaded = JSON.parse(fileContent) as Partial<DatabaseSchema>;
        const defaults = getDefaultData();
        const normalized = {
          ...defaults,
          ...loaded,
          platformUsers: loaded.platformUsers || defaults.platformUsers,
          brokerageWorkspaces: loaded.brokerageWorkspaces || defaults.brokerageWorkspaces,
          platformActivity: loaded.platformActivity || defaults.platformActivity,
          provisioningReceipts: loaded.provisioningReceipts || defaults.provisioningReceipts,
          integrationExceptions: loaded.integrationExceptions || defaults.integrationExceptions,
          exchangeOutbox: loaded.exchangeOutbox || defaults.exchangeOutbox,
          exchangeAcknowledgements: loaded.exchangeAcknowledgements || defaults.exchangeAcknowledgements,
          exchangeStatusEvents: loaded.exchangeStatusEvents || defaults.exchangeStatusEvents,
          emailIntakeRecords: loaded.emailIntakeRecords || defaults.emailIntakeRecords,
        } as DatabaseSchema;
        if (migrateLegacyCredentials(normalized)) this.saveData(normalized);
        return normalized;
      }
    } catch (err) {
      console.error('Failed to load the BrokerPro repository. Startup aborted to prevent silent data replacement.', err);
      throw new Error('BrokerPro repository could not be loaded safely.', { cause: err });
    }
    const defaultData = getDefaultData();
    this.saveData(defaultData);
    return defaultData;
  }

  private saveData(dataToSave?: DatabaseSchema): void {
    const data = dataToSave || this.data;
    const dir = path.dirname(DB_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tempPath = `${DB_FILE_PATH}.${Date.now()}.${Math.random().toString(36).substring(2, 8)}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tempPath, DB_FILE_PATH);
  }

  public get<K extends keyof DatabaseSchema>(key: K): DatabaseSchema[K] {
    return this.data[key];
  }

  public set<K extends keyof DatabaseSchema>(key: K, value: DatabaseSchema[K]): void {
    this.data[key] = value;
    this.saveData();
  }

  public update(updater: (db: DatabaseSchema) => void): void {
    updater(this.data);
    this.saveData();
  }

  public transaction<T>(mutator: (data: DatabaseSchema) => T): T {
    const snapshot = JSON.stringify(this.data);
    try {
      const result = mutator(this.data);
      this.saveData();
      return result;
    } catch (err) {
      this.data = JSON.parse(snapshot);
      throw err;
    }
  }

  public logAudit(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const fullEntry: AuditLogEntry = {
      id: `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.data.auditLogs.unshift(fullEntry);
    this.saveData();
    return fullEntry;
  }

  public hasCredentialedBrokerageAdmin(): boolean {
    return this.data.staff.some((member) =>
      member.status === 'Active' &&
      Boolean(member.passwordHash) &&
      (member.role.includes('Administrator') || member.role.includes('Operations Manager'))
    );
  }

  public get dataFilePath(): string {
    return DB_FILE_PATH;
  }

  public resetForTest(): void {
    this.data = getDefaultData();
    this.saveData();
  }
}

export const db = new DatabaseService();
