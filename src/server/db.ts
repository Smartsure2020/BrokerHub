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
} from '../types.js';
import { AuditLogEntry } from './types.js';
import { 
  DEFAULT_TENANT_BRANDING, 
  INITIAL_BOOKS_OF_BUSINESS,
  INITIAL_STAFF_MEMBERS,
  INITIAL_NEUTRAL_PORTS,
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
}

const DATA_DIR =
  process.env.BROKERPRO_DATA_DIR ||
  path.join(process.cwd(), 'src', 'server');

const DB_FILE_PATH = path.join(DATA_DIR, 'db.json');

function getDefaultData(): DatabaseSchema {
  return {
    tenantBranding: { ...DEFAULT_TENANT_BRANDING },
    books: INITIAL_BOOKS_OF_BUSINESS.map((book) => ({ ...book, clientCount: 0, totalSumInsured: 0 })),
    staff: [...INITIAL_STAFF_MEMBERS],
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
        return JSON.parse(fileContent);
      }
    } catch (err) {
      console.error('Failed to load db.json, initializing fresh data:', err);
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

  public resetForTest(): void {
    this.data = getDefaultData();
    this.saveData();
  }
}

export const db = new DatabaseService();
