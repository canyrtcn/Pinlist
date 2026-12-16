export type Language = 'tr' | 'en';
export type ThemeMode =
  | 'ember'
  | 'liquid-glass'
  | 'paper-note'
  | 'swiss-mono'
  | 'ceramic-frost'
  | 'dark'
  | 'light'
  | 'midnight'
  | 'adaptive';
export type FilterTab = 'active' | 'completed';
export type ListColor = 'emerald' | 'sky' | 'amber' | 'violet' | 'rose';
export type Priority = 'low' | 'normal' | 'high' | 'urgent';
export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly';
export type SubtaskStatus = 'pending' | 'in_progress' | 'blocked' | 'done';
export type Density = 'compact' | 'comfortable' | 'spacious';
export type SurfaceStyle = 'flat' | 'soft' | 'glass';
export type CornerStyle = 'sharp' | 'rounded' | 'pill';
export type AccentOverride = 'theme' | 'ember' | 'emerald' | 'sky' | 'violet' | 'rose' | 'amber';
export type AdaptiveBase = 'dark' | 'light';
export type WindowMode = 'widget' | 'expanded';
export type WidgetChromeMode = 'always' | 'auto_hide' | 'manual';
export type GlassBackdrop = 'acrylic' | 'mica' | 'none';

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
  status: SubtaskStatus;
  note: string | null;
}

export interface ProgressEntry {
  id: string;
  timestamp: number;
  text: string;
  author: string;
}

export interface TaskItem {
  id: string;
  listId: string;
  title: string;
  completed: boolean;
  progress: number;
  subtasks: Subtask[];
  createdAt: number;
  completedAt: number | null;
  updatedAt: number;
  priority: Priority;
  dueAt: number | null;
  reminderAt: number | null;
  reminderFired: boolean;
  recurrence: Recurrence;
  notes: string;
  nextStep: string;
  source: string;
  sourceMeta: string | null;
  calendarEventId: string | null;
  pinnedFocus: boolean;
  progressLog: ProgressEntry[];
}

export interface TaskList {
  id: string;
  name: string;
  color: ListColor;
  createdAt: number;
}

export interface AdaptivePalette {
  canvas: string;
  surface: string;
  surfaceElevated: string;
  surfaceHover: string;
  input: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  borderSubtle: string;
  borderStrong: string;
  wallpaperPath: string;
  mode: AdaptiveBase;
}

export interface WidgetModules {
  showFocusBanner: boolean;
  showProgressOverview: boolean;
  showQuickMetaBar: boolean;
  showAiBadges: boolean;
  showSoundAlerts: boolean;
}

export interface IntegrationSettings {
  aiEnabled: boolean;
  aiAutoTrack: boolean;
  aiIgnoreCron: boolean;
  aiDefaultListName: string;
  obsidianEnabled: boolean;
  obsidianVaultPath: string;
  obsidianAutoSync: boolean;
  googleCalendarEnabled: boolean;
  googleTokenPath: string;
  googleCalendarId: string;
  icsFeedUrl: string;
}

export interface AppSettings {
  language: Language;
  theme: ThemeMode;
  alwaysOnTop: boolean;
  closeToTray: boolean;
  compactMode: boolean;
  density: Density;
  surfaceStyle: SurfaceStyle;
  cornerStyle: CornerStyle;
  accentOverride: AccentOverride;
  adaptiveBase: AdaptiveBase;
  adaptivePalette: AdaptivePalette | null;
  windowMode: WindowMode;
  hideTaskbarInWidget: boolean;
  widgetChromeMode: WidgetChromeMode;
  glassEnabled: boolean;
  glassOpacity: number;
  glassBackdrop: GlassBackdrop;
  modules: WidgetModules;
  integrations: IntegrationSettings;
}

export interface AppStateData {
  version: number;
  activeListId: string;
  lists: TaskList[];
  tasks: TaskItem[];
  settings: AppSettings;
}

export interface SyncResult {
  ok: boolean;
  imported: number;
  updated: number;
  exported: number;
  message: string;
  state: AppStateData | null;
}

export interface IntegrationInfo {
  statePath: string;
  mcpScriptPath: string;
  mcpScriptExists: boolean;
  pythonAvailable: boolean;
  detectedGoogleToken: string | null;
  detectedWallpaper: string | null;
}
