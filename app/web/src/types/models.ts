export interface PersonaRevisionSummary {
  version: number;
  name: string;
  at: number | null;
}

export interface PersonaRevisionDetail extends PersonaRevisionSummary {
  body: string;
}

export interface DesktopPersonaTicket {
  conversationId: string;
  sceneVersion: number;
  permissionVersion: number;
  sourceId: string;
  sourceVersion: number;
}

export interface PersonaInfo {
  id: string;
  version: number;
  body: string;
  desktopApproval?: DesktopPersonaTicket | null;
  revisions?: PersonaRevisionSummary[];
}

export interface RoleModelSettings {
  provider?: string;
  baseUrl?: string;
  model?: string;
  authMode?: 'bearer' | 'none';
  hasKey?: boolean;
}

export interface RoleModelConfig {
  id?: string;
  version?: number;
  status?: 'configured' | 'unconfigured' | string;
  settings?: RoleModelSettings;
}

export interface RoleUsage {
  calls?: number;
  charged?: number;
  promptTokens?: number;
  completionTokens?: number;
}

export interface RoleRecord {
  id: string;
  name: string;
  persona: string;
  created?: number;
  aliases?: string[];
  personaInfo?: PersonaInfo | null;
  modelConfig?: RoleModelConfig | null;
  usage?: RoleUsage | null;
}

export interface AccountRecord {
  id: string;
  role_id: string;
  name: string;
  ws_url: string;
  self_id?: string | null;
  reply_enabled?: number | boolean;
  status?: string;
  login?: {selfId?: string; nickname?: string} | null;
}

export interface EventRecord {
  id?: string;
  role_id?: string | null;
  kind?: string;
  message?: string;
  created?: number;
}

export interface SafeModeState {
  active: boolean;
  reason?: string | null;
  since?: number | null;
}

export interface RecoveryStatus {
  isolated?: boolean;
  reason?: string | null;
  restoredAt?: number | null;
}

export interface IntegrityStatus {
  externalBlocked?: boolean;
  issueCount?: number;
  summary?: string | null;
}

export interface WithdrawalStatus {
  enrolled?: boolean;
  blocked?: boolean;
  count?: number;
  reason?: string | null;
}

export interface RuntimeSummary {
  paused: boolean;
  automatic: boolean;
}

export interface GroupSummary {
  scene_id: string;
  name?: string;
  state?: string;
  channel?: string;
  participants?: Array<{role_id: string; name?: string}>;
}

export interface AdapterHealthItem {
  id: string;
  available: boolean;
  status: 'available' | 'degraded' | 'unavailable' | 'unchecked';
  detail?: string;
  capabilities?: Record<string, unknown>;
}

export interface AdapterRegistrySummary {
  adapters: Record<string, AdapterHealthItem>;
  available: string[];
  degraded: string[];
  unavailable: string[];
}

export interface StudioSnapshot {
  roles: RoleRecord[];
  accounts: AccountRecord[];
  events: EventRecord[];
  groups: GroupSummary[];
  plugins: Array<{id: string; name?: string; enabled?: boolean}>;
  busy: string[];
  hasModelTemplate?: boolean;
  capabilities?: Record<string, boolean>;
  safe?: SafeModeState;
  recovery?: RecoveryStatus | null;
  integrity?: IntegrityStatus | null;
  withdrawals?: WithdrawalStatus | null;
  offline?: {profile?: boolean; active?: boolean};
  runtime?: RuntimeSummary;
  integration?: {
    archive?: boolean;
    recallLab?: boolean;
    standalone?: boolean;
    review?: boolean;
    friend?: boolean;
    coreEdition?: boolean;
    candidate?: {roleId: string; conversationId: string} | null;
    adapters?: AdapterRegistrySummary | null;
  };
}

export interface ChatMessage {
  id: string;
  role_id: string;
  room: string;
  speaker: 'user' | 'assistant' | string;
  content: string;
  source?: string;
  created: number;
}

export interface ConversationRoom {
  id: string;
  role_id: string;
  room: string;
  name: string;
  channel: string;
  kind?: string;
  state?: string;
  scene_id?: string;
}

export interface MemoryClaim {
  kind?: string;
  verification?: string;
  reviewState?: string;
  createdBy?: string;
  creationMethod?: string;
  speaker?: string;
  origin?: string | null;
  timeReferenceAt?: number;
  operation?: {actor?: string; action?: string; target?: string; state?: string};
}

export interface MemoryRecord {
  id: string;
  role_id: string;
  room: string;
  content: string;
  status: 'active' | 'retracted' | string;
  created: number;
  version_id?: string;
  version?: number;
  label?: string;
  claim?: MemoryClaim;
  sourceIds?: string[];
  usable?: boolean;
  withdrawalRecorded?: boolean;
}

export interface ConversationDetail {
  id: string;
  role_id: string;
  room: string;
  scene_id: string;
  name: string;
  state: string;
  channel: string;
  version: number;
  worldId?: string | null;
  personaAllowed: boolean;
  personaInfo?: PersonaInfo | null;
  audience: string[];
}

export interface HistoryPayload {
  messages: ChatMessage[];
  rooms: ConversationRoom[];
  memories: MemoryRecord[];
  conversation: ConversationDetail;
  recallMessageIds?: string[];
}

export interface SourceInspection {
  id: string;
  body: string;
  kind: string;
  status: string;
  version: number;
  metadata?: Record<string, unknown>;
}

export interface MaintenanceStatus {
  appVersion: string;
  schemaVersion: number;
  directory: string;
  recovery?: RecoveryStatus | null;
  integrity?: IntegrityStatus | null;
  withdrawals?: WithdrawalStatus | null;
}

export interface ModelPreset {
  id: string;
  label: string;
  baseUrl: string;
  models: string[];
  authMode: 'bearer' | 'none';
  placeholder?: string;
}

export interface ToastNotice {
  id: number;
  tone: 'info' | 'success' | 'error';
  message: string;
}
