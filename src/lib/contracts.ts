export type Row = Record<string, string>;
export type Choice = { value: string; label: string };
export type Field = {
  key: string;
  label: string;
  kind: "text" | "select" | "boolean" | "tristate";
  required: boolean;
  multiline?: boolean;
  suggestions?: string[];
  default: string;
  options?: Choice[];
};
export type Template = {
  schemaVersion: number;
  id: string;
  name: string;
  minimumDurationMs: number;
  timePrecision: number;
  fields: Field[];
};
export type AppConfig = {
  schemaVersion: number;
  appearance?: import("../features/settings/appearance").AppearanceConfig;
  logging: {
    level: "TRACE" | "DEBUG" | "INFO" | "WARN" | "ERROR";
    retainedFiles: number;
  };
  audio: { maxDecodedMiB: number; waveformBins: number };
  workspace: {
    theme: import("../features/settings/appearance").ThemeMode;
    leftWidth: number;
    rightWidth: number;
    autoAdvance: boolean;
  };
  editor?: {
    mode?: "waveform" | "spectrum" | "both";
    snap?: boolean;
    markers?: boolean;
    display?: Partial<import("../features/timeline/display-model").DisplaySettings>;
    time?: Partial<import("../features/timeline/display-model").TimeDisplay>;
  };
  shortcuts: Partial<Record<import("../features/shortcuts/actions").ActionId, string>>;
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
export type Boot = {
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
  id: string;
  name: string;
  path: string;
  sourceId: string;
  summary?: {
    rows: number;
    duration: number | null;
    error: string | null;
  } | null;
};
export type LabelDocument = { fields: string[]; rows: Row[]; revision: string };
export type AudioSnapshot = {
  sampleRate: number;
  channels: number;
  frameCount: number;
  duration: number;
  peaks: number[][];
  channelPeaks?: number[][][];
  source?: { sizeBytes: number; format: string; bitsPerSample: number };
};
export type Opened = {
  audio: AudioSnapshot;
  document: LabelDocument | null;
  documentError: string | null;
};
export type PlaybackMix = {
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
    firstCenter: number;
    frameStep: number;
    floorDb: number;
    ceilingDb: number;
    magnitudes: number[];
    sampledOverview: boolean;
  } | null;
};
export type AudioDevices = {
  devices: { id: string; name: string }[];
  selected: string | null;
};
export interface DesktopClient {
  audioDevices(rescan: boolean): Promise<AudioDevices>;
  selectAudioDevice(id: string | null): Promise<void>;
  exportLabels(
    fileId: string,
    expectedRevision: string,
    path: string,
  ): Promise<void>;
  bootstrap(): Promise<Boot>;
  importLocal(paths: string[]): Promise<FileItem[]>;
  removeLocal(fileId: string): Promise<FileItem[]>;
  openAudio(fileId: string): Promise<Opened>;
  saveLabels(
    fileId: string,
    expectedRevision: string,
    rows: Row[],
  ): Promise<{ document: LabelDocument; warnings: string[] }>;
  play(
    fileId: string,
    start: number,
    end: number,
    channels?: number[],
  ): Promise<void>;
  stop(): Promise<void>;
  playback(): Promise<Playback>;
  configurePlayback(value: PlaybackMix): Promise<void>;
  saveConfig(value: AppConfig): Promise<void>;
  analyze(
    fileId: string,
    start: number,
    end: number,
    pixels: number,
    spectral: boolean,
    fftSize?: number,
  ): Promise<Analysis>;
  retainLocal(fileIds: string[]): Promise<void>;
}
