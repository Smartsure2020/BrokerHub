import { IntegrationPortResult } from '../types.js';

export class NeutralPortAdapter {
  public static getPortStatus(portName: string): IntegrationPortResult {
    const portResponsibilities: Record<string, string> = {
      'Quote Submission Port': 'Records quote submissions for later processing handoff',
      'Claim Submission Port': 'Records FNOL and evidence intake for later processing handoff',
      'Policy Status Feed Port': 'Receives read-only policy status updates',
      'Status Update Feed Port': 'Receives broker-safe record status updates',
      'Document Handoff Port': 'Provides neutral document handoff metadata',
      'Email Intake Port': 'Receives email intake metadata',
      'Notification Delivery Port': 'Delivers notifications outside BrokerPro',
    };

    return {
      portName,
      status: 'Integration Not Configured',
      failClosed: true,
      responsibility: portResponsibilities[portName] || 'Neutral integration port handler',
      lastHealthCheck: new Date().toISOString(),
      detail: `Integration Not Configured. The feature using '${portName}' remains available only as a local BrokerPro record until a connector is configured.`,
    };
  }

  public static executePortAction(portName: string, payload: any): IntegrationPortResult {
    return this.getPortStatus(portName);
  }
}
