import type {
  QcFindingStateRecord,
  QcHistoryEntry,
  QcProfileConfig,
  QcReportResult,
  QcSuggestionRecord,
} from '../../shared/qcSchemas.ts';

export interface QcOverviewResponse {
  profile: QcProfileConfig;
  builtInProfiles: QcProfileConfig[];
  latestReport: QcHistoryEntry | null;
  history: QcHistoryEntry[];
  findingStates: QcFindingStateRecord[];
  suggestions: QcSuggestionRecord[];
  aiAdvisor: {
    provider: string;
    model: string;
    configured: boolean;
  };
}

export interface QcRunResponse {
  report: QcReportResult;
  historyEntry: QcHistoryEntry;
}
