export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO string
  tenantId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetEntity: string;
  entityRef: string;
  correlationId: string;
  details: string;
  status: 'SUCCESS' | 'DENIED' | 'EXCEPTION';
}

export interface SignedDocToken {
  documentId: string;
  tenantId: string;
  bookOfBusinessId: string;
  token: string;
  expiresAt: number; // unix timestamp ms
  createdBy: string;
}

export interface IntegrationPortResult {
  portName: string;
  status: 'Integration Not Configured' | 'Configured';
  failClosed: boolean;
  responsibility: string;
  lastHealthCheck: string;
  detail: string;
}
