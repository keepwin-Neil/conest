export const DOMAIN_TYPE_DEFINITIONS = `export interface FamilyViewArgs {
  mode?: string;
  before?: string | number | null;
}

export interface FamilySetupArgs {
  mode?: string;
  choices: IpcRecord;
}

export interface FamilyModeArgs {
  mode: string;
}

export interface FamilySendArgs {
  mode?: string;
  content: string;
  targetRoleId?: string | null;
  limit?: number;
  requestId?: string;
  expectedModels?: IpcRecord;
}

export interface FamilyNoteRemoveArgs extends IdArgs {
  expectedVersionId?: string;
}

export interface IntegrationMoveArgs extends RoleScopeArgs {
  room: string;
}

export interface HomeEventsArgs extends RoleScopeArgs {
  after?: string | number | null;
  limit?: number;
}

export interface HomeDigestArgs extends RoleScopeArgs {
  days?: number;
  perDay?: number;
}

export type LifeDaysPeriod = 'week' | 'month' | 'year';

export type LifeItemKind = 'chat' | 'memory' | 'home' | 'story' | 'simulation';

export interface LifeDaysArgs extends RoleScopeArgs {
  period: LifeDaysPeriod;
  offset?: number;
}

export interface LifeDaysItem extends IpcRecord {
  id: string;
  kind: LifeItemKind;
  at: number;
  title: string;
  text?: string;
}

export interface LifeDaysView {
  period: LifeDaysPeriod;
  offset: number;
  label: string;
  items: LifeDaysItem[];
  chronicle: string[];
  hasOlder: boolean;
}

export interface LifeJourneyYear {
  year: number;
  label: string;
  counts: Record<LifeItemKind, number>;
  highlights: string[];
  empty: boolean;
}

export interface LifeJourney {
  roleId: string;
  name: string;
  bornAt: number;
  bornOn: string;
  daysTogether: number;
  countLimit: number;
  years: LifeJourneyYear[];
  hasEarlier: boolean;
}

export interface LifeToday {
  roleId: string;
  date: string;
  period: {id: 'night' | 'morning' | 'forenoon' | 'noon' | 'afternoon' | 'evening'; label: string; hour: number};
  whereabouts: {place: string; placeName: string | null; room: string; roomName: string | null} | null;
  away: {id: string; startedAt: string; days: number} | null;
  state: IpcRecord;
  items: LifeDaysItem[];
  empty: boolean;
}

export interface PluginToggleResult {
  id: string;
  enabled: boolean;
}

export interface PluginRunArgs extends RoleScopeArgs {
  id: string;
  method?: string;
  args?: IpcRecord;
}

export interface SimulationMessageArgs extends SceneScopeArgs {
  senderId: string;
  content: string;
}

export interface SimulationMembersArgs extends SceneScopeArgs {
  members: IpcRecord[];
}

export interface SimulationIngressArgs extends SceneScopeArgs {
  selfId: string;
}

export interface GroupCreateArgs {
  name: string;
  roleIds: string[];
  cooldownMs?: number;
  unaddressed?: string;
}

export interface GroupSendArgs extends SceneScopeArgs {
  content: string;
  targetRoleId?: string | null;
}

export interface GroupUpdateArgs extends SceneScopeArgs {
  roleIds?: string[];
  state?: string;
}

export interface GroupIntroPreviewArgs extends SceneRoleArgs {
  body: string;
  expected?: IpcRecord;
}

export interface GroupParticipantArgs extends SceneRoleArgs {
  participating?: boolean;
  topics?: string[];
  publicIntro?: string;
}

export interface GroupShareProposeArgs extends RoleScopeArgs {
  memoryId: string;
  memoryVersionId: string;
  sceneId: string;
  summary: string;
}

export interface GroupShareApproveArgs extends ReviewHashArgs {
  revision: number;
}

export interface QqReplyArgs {
  messageId: string;
}

export interface BiliFrameArgs extends RoleTaskArgs {
  frameId: string;
}

export interface StudyDraftStatusArgs extends RoomScopeArgs {
  filter?: string;
  before?: string | number | null;
}

export interface WebTopicItem {
  room: string;
  name: string;
  state: string;
}

export interface WebViewArgs extends RoomScopeArgs {
  readId: string;
}

export interface ModelSaveArgs extends RoleScopeArgs {
  baseUrl?: string;
  model?: string;
  visionModel?: string;
  provider?: string;
  authMode?: 'bearer' | 'none';
  key?: string;
  temperaturePreset?: 'steady' | 'natural' | 'lively' | '';
  temperature?: number | null;
  maxOutputTokens?: number;
  timeoutMs?: number;
  settings?: IpcRecord;
}

export interface ModelListArgs extends RoleScopeArgs {
  baseUrl?: string;
  key?: string;
  authMode?: 'bearer' | 'none';
}

export interface ModelListResult {
  models: string[];
}

export interface RuntimeScopeArgs {
  scope: IpcRecord;
}

export interface RuntimeBudgetArgs {
  policy: IpcRecord;
}

export interface MaintenanceStatusResult {
  appVersion: string;
  schemaVersion: number;
  recovery: IpcRecord | null;
  integrity: IpcRecord;
  directory: string;
  turnRepair: IpcRecord | null;
  withdrawals: IpcRecord | null;
}

export interface BackupResult {
  cancelled?: boolean;
  directory?: string;
  backupId?: string;
  tables?: IpcRecord;
  externalAttachments?: number;
}

export interface RestoreResult {
  cancelled?: boolean;
  directory?: string;
  changes?: IpcRecord;
  verified?: boolean;
  isolated?: boolean;
  withdrawals?: IpcRecord;
}

export interface SafeModeStatusResult {
  active: boolean;
  reason: string | null;
  since: number | null;
}

export interface SafeEnterArgs {
  reason?: string;
}

export interface ReviewBackupOpenResult {
  cancelled?: boolean;
  opened?: boolean;
}

export interface VoiceScopeArgs {
  roleId: string;
  conversationId: string;
}

export interface VoiceSpeakArgs extends VoiceScopeArgs {
  messageId: string;
}

export interface StudioNavigateEvent {
  page?: string;
  roleId?: string;
  room?: string;
  [key: string]: unknown;
}

export type StudioTurnStreamEvent =
  | {type: 'turn:start'; turnId: string; roleId: string; room: string}
  | {type: 'turn:delta'; turnId: string; text: string}
  | {type: 'turn:done'; turnId: string; message: IpcRecord}
  | {type: 'turn:error'; turnId: string; code?: string; error: string};

export type StudioUnsubscribe = () => void;`;
