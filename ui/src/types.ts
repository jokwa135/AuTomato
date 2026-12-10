export interface LayoutPrefs {
  sidebar: boolean;
  bottom: boolean;
  sidebarWidth: number;
  bottomHeight: number;
  studiosHeight: number;
}

export interface AppearancePrefs {
  mode: 'system' | 'light' | 'dark';
  theme: 'orchard' | 'everforest' | 'graphite' | 'rosewood' | 'nord';
  accent: string | null;
  background: string | null;
  foreground: string | null;
  font: 'Inter' | 'GoldmanUI' | 'Segoe UI' | 'Arial' | 'Georgia' | 'Consolas' | 'System UI';
}

export interface SuspendSettings {
  enabled: boolean;
  idleMinutes: number;
}

export interface NotifSettings {
  enabled: boolean;
  authAlerts: boolean;
  crashes: boolean;
  downloads: boolean;
  agentAlerts: boolean;
  updates: boolean;
}

export interface TraySettings {
  enabled: boolean;
  closeToTray: boolean;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  url?: string | null;
  notes?: string;
  error?: string;
  checkedAt: number;
}

export interface StudioInfo {
  id: string;
  name: string;
  url: string;
  icon: string | null;
  enabled: boolean;
  builtin: boolean;
  idleMinutes: number | null;
  loaded: boolean;
  suspended: boolean;
  crashed: boolean;
  capturing: boolean;
  authState: 'signed_in' | 'signed_out' | 'unknown';
  shareable: boolean;
  tabCount: number;
  leasedBy: string | null;
  leasedByAll: string[];
  leaseSeconds: number;
  idleSeconds: number | null;
}

export interface TabInfo {
  id: number;
  studio: string;
  active: boolean;
  owner: string | null;
  title: string;
  url: string;
  fullUrl?: string;
  loading: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  crashed?: boolean;
  authState?: 'signed_in' | 'signed_out' | 'unknown';
  error: string | null;
}

export interface AssetItem {
  name: string;
  path: string;
  url: string;
  source: 'assets' | 'downloads';
  kind: 'image' | 'video' | 'audio' | 'file';
  ext: string;
  size: number;
  modified: number;
  studio?: string;
  owner?: string | null;
  tabId?: number | null;
  state?: string;
}

export interface ActivityEntry {
  id: number;
  ts: number;
  command: string;
  studio: string;
  owner: string | null;
  ok: boolean;
  ms: number;
  code?: string;
  error?: string;
}

export interface StorageInfo {
  dataDir: string;
  configured: boolean;
  launchOverride: boolean;
  setup: boolean;
  hasExistingData: boolean;
  restartPending: boolean;
  recovery: { kind: string; message: string; retryable?: boolean } | null;
}

export interface AutomatoState {
  name: string;
  version: string;
  coreVersion?: string;
  patchVersion?: string;
  local: boolean;
  active: string;
  agentsPaused: boolean;
  minimized: boolean;
  bgHost: boolean;
  update: UpdateInfo | null;
  studios: StudioInfo[];
  allStudios: StudioInfo[];
  tabs: TabInfo[];
  suspendSettings: SuspendSettings;
  notifSettings: NotifSettings;
  traySettings: TraySettings;
  layout: LayoutPrefs;
  appearance: AppearancePrefs;
  assetsRevision: number;
  dataDir: string;
  assetsDir: string;
  downloadDir: string;
}

export interface AutomatoBridge {
  command: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>;
  bounds: (value: { x: number; y: number; width: number; height: number }) => void;
  choose: () => Promise<{ imported?: string[] }>;
  attach: (filePath: string) => Promise<{ attached: boolean }>;
  folder: (type: 'assets' | 'downloads') => Promise<string>;
  openExternal: (url: string) => Promise<void>;
  resize: (action: 'begin' | 'end', token: number) => Promise<string | null>;
  closeAppearance: () => Promise<void>;
  storageInfo: () => Promise<StorageInfo>;
  chooseStorage: () => Promise<string | null>;
  saveStorage: (folder: string) => Promise<{ canceled?: boolean; restarting?: boolean }>;
  retryStorage: () => Promise<{ restarting?: boolean }>;
  openStorage: () => Promise<string>;
  getFilePath: (file: File) => string;
  onSettingsTab: (cb: (tab: string) => void) => () => void;
  onState: (cb: (state: AutomatoState) => void) => () => void;
  onActivity: (cb: (entries: ActivityEntry[]) => void) => () => void;
  onUiAction: (cb: (action: { type: string; tab?: string; open?: boolean }) => void) => () => void;
}

declare global {
  interface Window {
    automato: AutomatoBridge;
  }
}
