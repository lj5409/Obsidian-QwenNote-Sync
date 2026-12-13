export type AuthState =
  | "unauthenticated"
  | "authenticating"
  | "authenticated"
  | "refreshing"
  | "reauth_required";

export interface PluginSettings {
  schemaVersion: 1;
  targetFolder: string;
  autoSyncOnStartup: boolean;
  initialSyncCompleted: boolean;
  staticTags: string[];
  initialSyncAfterDate: string; // YYYY-MM-DD in local time, or ""
}

export const DEFAULT_SETTINGS: PluginSettings = {
  schemaVersion: 1,
  targetFolder: "QwenNote",
  autoSyncOnStartup: true,
  initialSyncCompleted: false,
  staticTags: ["qwennote"],
  initialSyncAfterDate: "",
};

export interface SyncedLedger {
  schemaVersion: 1;
  uuids: string[];
}

export interface OAuthClientRecord {
  clientId: string;
  redirectUri: string;
  registeredAtMs: number;
}

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  scope: string;
}

export interface OAuthEndpoints {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
}

export interface MinuteListItem {
  uuid: string;
  title: string;
  gmtCreateMs: number;
  durationMillis: number;
  summaryReady: boolean;
}

export interface MinuteListPage {
  items: MinuteListItem[];
  hasMore: boolean;
  nextToken: string | null;
}

export interface MinuteDetail {
  uuid: string;
  shareUrl: string | null;
}

export interface MinuteSummary {
  hasSummary: boolean;
  fullSummary: string;
}

export interface FrontmatterData {
  qwennote_uuid: string;
  title: string;
  created: string;
  duration_seconds: number;
  keywords: string[];
  tags?: string[];
  share_url?: string;
  source: "qwennote";
  synced_at: string;
}

export type SyncMode = "initial_backfill" | "incremental" | "full_reconcile";

export interface SyncProgress {
  mode: SyncMode;
  page: number;
  created: number;
  skippedNoSummary: number;
  ignoredSynced: number;
  failed: number;
}

export interface SyncRunSummary {
  runId: string;
  mode: SyncMode;
  startedAt: string;
  durationMs: number;
  created: number;
  skippedNoSummary: number;
  ignoredSynced: number;
  failed: number;
  truncated: boolean;
  cancelled: boolean;
  errorMessage?: string;
}

export interface HttpRequest {
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  contentType?: string;
  body?: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}

export type RequestFn = (
  req: HttpRequest,
  signal?: AbortSignal,
  timeoutMs?: number,
) => Promise<HttpResponse>;
