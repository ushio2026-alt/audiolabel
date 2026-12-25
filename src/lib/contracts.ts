export type ImportProgress = {
  phase: "scanning" | "indexing" | "reading";
  completed: number;
  total: number | null;
  discovered: number;
};
export type Row = Record<string, string>;
export type Choice = { value: string; label: string };
export type Field = {
  key: string;
  identity?: string;
  label: string;
  kind: "text" | "select" | "boolean" | "tristate" | "multiselect";
  required: boolean;
  description?: string;
  minItems?: number;
  multiline?: boolean;
  suggestions?: string[];
  default: string;
  options?: Choice[];
};
export type Widget =
  | "input"
  | "textarea"
  | "combobox"
  | "select"
  | "radio"
  | "checkbox"
  | "switch"
  | "tristate"
  | "checkboxGroup"
  | "multiSelect";
export type TemplateGroupLayout = {
  mode?: "single" | "flow" | "grid" | "auto";
  align?: "left" | "center" | "right";
  /** Legacy v3 group internals, moved to fields during normalization. */
  maxColumns?: 2 | 3;
  labelPlacement?: "left" | "top";
  labelAlign?: "left" | "center" | "right";
  controlAlign?: "left" | "center" | "right";
};
export type TemplateItem = {
  field: string;
  widget: Widget;
  /** Undefined keeps the standard width; auto fits the text; numbers are CSS pixels. */
  labelWidth?: "auto" | number;
  /** Read compatibility for v1/v2; normalized to span. */
  width?: "full" | "half";
  span?: "auto" | "full";
  showLabel?: boolean;
  contentAlign?: "left" | "center" | "right";
  labelPlacement?: "left" | "top" | "hidden";
};
export type TemplateGroup = {
  id: string;
  label: string;
  showHeading?: boolean;
  layout?: TemplateGroupLayout;
  items: TemplateItem[];
};
export type TemplateWorkspaceDetail = TemplateRef & {
  paths: string[]; total: number; open: boolean; current: boolean;
};
export type TemplateUsage = { protected: TemplateRef[]; bindings: TemplateRef[]; token: string };
export type TemplateRef = { id: string; revision: number };
export type Template = {
  revision?: number;
  ui?: { groups: TemplateGroup[] };
  presentation?: { primaryField: string };
  schemaVersion: number;
  id: string;
  name: string;
  minimumDurationMs: number;
  timePrecision: number;
  fields: Field[];
};
export type QuickAnnotation = {
  id: string;
  name: string;
  templateId: string;
  binding: string;
  values: Row;
  fieldIdentities?: Record<string, string>;
};
export type AppConfig = {
  updates?: import("../features/updates/update-session").UpdatePreferences;
  quickAnnotations?: QuickAnnotation[];
  fileStatusIcons?: import("../features/workbench/FileStatusIcon").FileStatusIcons;
  fileStatusIconSize?: number;
  markerIcon?: import("../features/workbench/FileStatusIcon").CustomIconValue | null;
  schemaVersion: number;
  appearance?: import("../features/settings/appearance").AppearanceConfig;
  logging: {
    level: "TRACE" | "DEBUG" | "INFO" | "WARN" | "ERROR";
    retainedFiles: number;
  };
  annotationExport?: { directory?: string | null; directoryDepth?: number; maxMiB?: number; concurrency?: number };
  statistics?: { maxFiles: number; maxGroupFields?: number };
  annotationChecks?: { maxIssues: number };
  performance?: Partial<import("./io-concurrency").IoConcurrency>;
  annotation?: { autoSelectAnnotation?: boolean; autoSelectOrdinal?: number; deselectOnRepeatClick?: boolean; selectionChannel?: number; timePrecision: "milliseconds" | "samples"; format?: "txt" | "tsv" | "csv" | "json"; directory?: string | null; readLocations?: { directory: string | null; depth: number }[]; saveDirectory?: string | null; preserveDirectoryStructure?: boolean; directoryDepth?: number; quickSaveMode?: "direct" | "confirm" };
  audio: { maxDecodedMiB: number; maxAnalysisMiB?: number; analysisThreads?: number; waveformBins: number };
  workspace: {
    theme: import("../features/settings/appearance").ThemeMode;
    leftWidth: number;
    rightWidth: number;
    annotationHeight?: number;
    fileListContextRows?: number;
    autoAdvance: boolean;
  };
  playback?: Partial<import("../features/timeline/playback-preferences").PlaybackPreferences>;
  editor?: {
    references?: Partial<import("../features/timeline/reference-lines").ReferenceSettings>;
    mode?: "waveform" | "spectrum" | "both";
    snap?: boolean;
    markers?: boolean;
    rulerSelection?: boolean;
    hideSelectionPlayhead?: boolean;
    selectionArrowKeys?: boolean;
    boundaryStepMs?: number;
    showOffscreenAnnotations?: boolean;
    markerStyle?: Partial<import("../features/timeline/marker-layout").MarkerStyle>;
    annotationCountFormat?: "compact" | "detailed";
    annotationCountMode?: "offscreen" | "all";
    viewport?: Partial<import("../features/timeline/viewport-navigation").ViewportPreferences>;
    display?: Partial<
      import("../features/timeline/display-model").DisplaySettings
    >;
    time?: Partial<import("../features/timeline/display-model").TimeDisplay>;
  };
  shortcuts: Partial<
    Record<import("../features/shortcuts/actions").ActionId, string>
  >;
  providers: Array<{
    id: string;
    name: string;
    adapter: string;
    baseUrl: string;
    model: string;
    credentialEnv?: string;
    enabled: boolean;
  }>;
  sources: Array<{
    id: string;
    kind: string;
    enabled: boolean;
    allowedOrigins?: string[];
  }>;
};
export type AnnotationFormat = "txt" | "tsv" | "csv" | "json";
export type ActivityRowPreview = { start: string; end: string; fields: { key: string; label: string; value: string }[]; truncated: boolean };
export type ActivityChanges = { before: number; after: number; removed: { count: number; rows: ActivityRowPreview[] }; added: { count: number; rows: ActivityRowPreview[] } };
export type AnnotationActivity = { ordinal?: number | null; id: number; fileId: string; fileName: string; path: string; action: string; time: string; rows: number; changes?: ActivityChanges | null };
export type AnnotationDeletePlan = { path: string; name: string; exists: boolean; bytes: number; revision: string };
export type RepairPlan = { path: string; format: AnnotationFormat; revision: string; rows: number; currentFields: string[]; targetFields: string[]; removedFields: string[]; addedFields: string[] };
export type RepairBatchItem = { fileId: string; rows: number; document?: LabelDocument | null; backup: string; warnings: string[]; activityDelta?: AnnotationActivity | null };
export type RepairBatchReply = { results: RepairBatchItem[]; error?: { code: string; message: string } | null; failedFileId?: string | null; stopped: boolean };
export type SavedLabels = { document: LabelDocument; documentError?: string | null; warnings: string[]; activity?: AnnotationActivity[] | null };
export type Boot = {
  templateBound?: boolean;
  ioCapabilities?: import("./io-concurrency").IoCapabilities;
  migrationRecovery?: string | null;
  activity?: AnnotationActivity[];
  architecture?: string;
  debugBuild?: boolean;
  platform?: "macos" | "windows" | "linux" | "browser";
  config: AppConfig;
  template: Template;
  configPath: string;
  templatePath: string;
  logPath: string;
  warnings: string[];
  agentAvailable: boolean;
  taskSourceAvailable: boolean;
};
export type FileItem = {
  ordinal?: number;
  sortPath?: string;
  summaryPending?: boolean;
  id: string;
  name: string;
  path: string;
  sourceId: string;
  summary?: {
    annotationModifiedMs?: number | null;
    rows: number;
    duration: number | null;
    error: string | null;
  } | null;
};
export type LabelDocument = { fields: string[]; rows: Row[]; revision: string };
export type LabelFilePreview = { path: string; exists: boolean; content: string; table?: { headers: string[]; rows: string[][] } };
export type AudioSnapshot = {
  sampleRate: number;
  channels: number;
  frameCount: number;
  duration: number;
  peaks: number[][];
  channelPeaks?: number[][][];
  source?: {
    sizeBytes: number;
    format: string;
    bitsPerSample: number;
    streamed?: boolean;
    warning?: string;
  };
};
export type RmsMeasurement = { frames: number; levels: number[]; combined: number };
export type Opened = {
  fileLevel?: { generation: number; peak: number };
  annotationModifiedMs?: number | null;
  audio: AudioSnapshot;
  document: LabelDocument | null;
  documentError: string | null;
};
export type PlaybackMix = {
  fullScale?: boolean;
  protectClipping?: boolean;
  selectionOnly?: boolean;
  selectionGeneration?: number;
  selection?: [number, number];
  gainDb: number;
  pan: number;
  speed: number;
  muted: boolean;
  mutedChannels?: number;
  soloChannels?: number;
};
export type Playback = {
  playing: boolean;
  position: number;
  peak?: number;
  rms?: number;
  outputChannels?: number;
  channelPeaks?: [number, number];
  channelRms?: [number, number];
  error: string | null;
};
export type Analysis = {
  channelAnalyses?: Analysis[];
  start: number;
  end: number;
  peaks: number[][];
  spectrum: {
    columns: number;
    bins: number;
    fftSize: number;
    windowSize?: number;
    zeroPadding?: number;
    resolutionLimited?: boolean;
    firstCenter: number;
    frameStep: number;
    floorDb: number;
    ceilingDb: number;
    magnitudes: number[] | Uint8Array;
    sampledOverview: boolean;
  } | null;
};
export type AudioDevices = {
  hosts: string[];
  selectedHost: string | null;
  devices: { id: string; name: string }[];
  selected: string | null;
};
export type AnnotationExportProgress = { phase: "preparing" | "copying" | "finalizing"; completed: number; total: number };
export interface DesktopClient {
  planTemplateMigration?(workspace: string, fileIds: string[], request: TemplateMigrationRequest, config?: AppConfig): Promise<TemplateMigrationPlan>;
  applyTemplateMigration?(planId: string): Promise<TemplateMigrationApplied>;
  templateMigrationStatus?(): Promise<TemplateMigrationProgress | null>;
  refreshTemplateWorkspace?(workspace:string): Promise<TemplateMigrationApplied>;
  recoverTemplateMigration?(): Promise<TemplateMigrationApplied>;
  importStatusIcon?(bytes: Uint8Array): Promise<string>;
  readStatusIcon?(asset: string): Promise<Uint8Array>;
  firstAvailableAudio?(fileIds: string[]): Promise<string | null>;
  latestAnnotated?(fileIds: string[]): Promise<string | null>;
  previewAnnotationFormat?(value: Template, format: AnnotationFormat, row: Row): Promise<string>;
  planAnnotationRepair?(fileId: string, template: TemplateRef): Promise<RepairPlan>;
  repairAnnotationBatch?(entries: readonly { fileId: string; expectedRevision: string; ordinal?: number }[], template: TemplateRef, activeFileId: string | undefined, progress: (items: RepairBatchItem[]) => void, signal: AbortSignal): Promise<RepairBatchReply>;
  repairAnnotationFormat?(fileId: string, template: TemplateRef, expectedRevision: string, ordinal?: number): Promise<SavedLabels & { backup: string; activityDelta?: AnnotationActivity | null }>;
  revealFile(fileId: string): Promise<void>;
  planAnnotationDeletion?(fileId: string): Promise<AnnotationDeletePlan>;
  deleteAnnotationFile?(fileId: string, plan: AnnotationDeletePlan, ordinal?: number): Promise<SavedLabels>;
  previewLabels(fileId: string): Promise<LabelFilePreview>;
  listTemplates?(): Promise<Template[]>;
  templateUsage?(): Promise<TemplateUsage>;
  templateWorkspaceDetails?(token: string): Promise<TemplateWorkspaceDetail[]>;
  deleteTemplate?(references: TemplateRef | TemplateRef[], confirmation?: string): Promise<Template[]>;
  saveTemplate?(value: Template, expectedRevision: number): Promise<Template>;
  activateTemplate?(
    workspace: string,
    fileIds: string[],
    template?: TemplateRef,
  ): Promise<{ template: Template; bound: boolean }>;
  audioDevices(rescan: boolean, host?: string): Promise<AudioDevices>;
  selectAudioDevice(id: string | null): Promise<void>;
  bootstrap(): Promise<Boot>;
  exportWorkspaceAnnotations?(workspace: string, scope: "saved" | "all" | "marked", destination: string, onProgress: (progress: AnnotationExportProgress) => void): Promise<{ path: string; files: number; bytes: number }>;
  readFileSummaries?(workspace: string, fileIds: string[]): Promise<FileItem[]>;
  importLocal(paths: string[], onProgress?: (progress: ImportProgress) => void): Promise<FileItem[]>;
  removeLocal(fileId: string): Promise<FileItem[]>;
  openAudio(fileId: string): Promise<Opened>;
  saveLabels(
    fileId: string,
    expectedRevision: string,
    rows: Row[],
    template?: TemplateRef,
    action?: string,
    ordinal?: number,
  ): Promise<SavedLabels>;
  play(
    fileId: string,
    start: number,
    end: number,
    channels?: number[],
  ): Promise<void>;
  stop(): Promise<void>;
  playback(): Promise<Playback>;
  measureRms(generation: number, selection: [number, number], channels: number[], signal: AbortSignal): Promise<RmsMeasurement>;
  measureSelectionPeak(generation: number, selection: [number, number]): Promise<number | null>;
  configurePlayback(value: PlaybackMix): Promise<void>;
  saveConfig(value: AppConfig): Promise<{ files?: FileItem[]; document?: LabelDocument } | void>;
  cancelAnalysis?: () => Promise<void>;
  analyze(
    fileId: string,
    start: number,
    end: number,
    pixels: number,
    spectral: boolean,
    fftSize?: number,
    zeroPadding?: number,
  ): Promise<Analysis>;
  retainLocal(fileIds: string[], workspaces?: string[]): Promise<void>;
}

export type TemplateMigrationRequest = { requestId?: string; candidate?: Template; template?: TemplateRef; expectedRevision: number };
export type TemplateMigrationPlan = { id: string; renames: { from: string; to: string }[]; files: number; backupBytes: number; stagedBytes: number; workingBytes?: number; unmappedOld: string[]; unmappedNew: string[]; template: Template };
export type TemplateMigrationApplied = { templateBound?: boolean; template: Template; config: AppConfig; document: LabelDocument | null; documentError: string | null; migrationRecovery?: string | null };
export type TemplateMigrationProgress = { id: string; phase: string; completed: number; total: number; error: string | null };
