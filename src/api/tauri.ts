import {
  ALL_LISTS_ID,
  type AdaptiveBase,
  type AdaptivePalette,
  type AppStateData,
  type FilterTab,
  type GlassBackdrop,
  type IntegrationInfo,
  type Language,
  type ReleaseCheckResult,
  type SyncResult,
  type ThemeMode,
  type UpdateInstallResult,
  type WidgetChromeMode,
  type WindowMode,
} from '../types/models';

const PREVIEW_STORAGE_KEY = 'pinlist_preview_state_v2';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export type SettingsTab = 'general' | 'appearance' | 'modules' | 'integrations' | 'updates';

export interface PreviewOverrides {
  theme?: ThemeMode;
  language?: Language;
  tab?: FilterTab;
  windowMode?: WindowMode;
  openSettings?: boolean;
  settingsTab?: SettingsTab;
  stickyHidden?: boolean;
  chromeMode?: WidgetChromeMode;
  glassTest?: boolean;
  glassOpacity?: number;
}

const VALID_THEMES: ThemeMode[] = [
  'adaptive',
  'ember',
  'liquid-glass',
  'paper-note',
  'swiss-mono',
  'ceramic-frost',
  'dark',
  'light',
  'midnight',
];
const VALID_STABS: SettingsTab[] = ['general', 'appearance', 'modules', 'integrations', 'updates'];

export function readPreviewOverrides(): PreviewOverrides {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const theme = params.get('theme') as ThemeMode | null;
  const lang = params.get('lang');
  const tab = params.get('tab');
  const mode = params.get('mode');
  const settings = params.get('settings');
  const stab = params.get('stab') as SettingsTab | null;
  const sticky = params.get('sticky');
  const chrome = params.get('chrome');
  const glassTest = params.get('glasstest');
  const opacityRaw = params.get('opacity');
  const opacityNum = opacityRaw ? Number(opacityRaw) : NaN;
  const chromeMode:
    | WidgetChromeMode
    | undefined =
    chrome === 'always' || chrome === 'auto_hide' || chrome === 'manual'
      ? chrome
      : undefined;
  return {
    theme: theme && VALID_THEMES.includes(theme) ? theme : undefined,
    language: lang === 'tr' || lang === 'en' ? lang : undefined,
    tab: tab === 'active' || tab === 'completed' ? tab : undefined,
    windowMode: mode === 'widget' || mode === 'expanded' ? mode : undefined,
    openSettings: settings === '1' || settings === 'true',
    settingsTab: stab && VALID_STABS.includes(stab) ? stab : undefined,
    stickyHidden: sticky === '1' || sticky === 'true',
    chromeMode,
    glassTest: glassTest === '1' || glassTest === 'true',
    glassOpacity: Number.isFinite(opacityNum) ? Math.max(10, Math.min(98, Math.round(opacityNum))) : undefined,
  };
}

export function createDefaultState(): AppStateData {
  const now = Date.now();
  return {
    version: 2,
    activeListId: ALL_LISTS_ID,
    lists: [
      { id: 'list-focus', name: 'Odak', color: 'amber', createdAt: now - 300000 },
      { id: 'list-ai', name: 'AI', color: 'violet', createdAt: now - 200000 },
      { id: 'list-calendar', name: 'Takvim', color: 'sky', createdAt: now - 100000 },
    ],
    tasks: [],
    settings: {
      language: 'tr',
      theme: 'adaptive',
      alwaysOnTop: false,
      closeToTray: true,
      compactMode: false,
      density: 'comfortable',
      surfaceStyle: 'soft',
      cornerStyle: 'rounded',
      accentOverride: 'theme',
      adaptiveBase: 'dark',
      adaptivePalette: null,
      windowMode: 'widget',
      hideTaskbarInWidget: true,
      widgetChromeMode: 'auto_hide' as WidgetChromeMode,
      glassEnabled: false,
      glassOpacity: 54,
      glassBackdrop: 'acrylic' as GlassBackdrop,
      modules: {
        showFocusBanner: true,
        showProgressOverview: true,
        showQuickMetaBar: true,
        showAiBadges: true,
        showSoundAlerts: true,
      },
      integrations: {
        aiEnabled: true,
        aiAutoTrack: true,
        aiIgnoreCron: true,
        aiDefaultListName: 'AI',
        obsidianEnabled: false,
        obsidianVaultPath: '',
        obsidianAutoSync: true,
        googleCalendarEnabled: false,
        googleTokenPath: '',
        googleCalendarId: 'primary',
        icsFeedUrl: '',
      },
    },
  };
}

function createPreviewSeed(): AppStateData {
  const now = Date.now();
  const base = createDefaultState();
  const isEn = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('lang') === 'en';
  if (isEn) {
    return {
      ...base,
      lists: [
        { id: 'list-focus', name: 'Focus', color: 'amber', createdAt: now - 300000 },
        { id: 'list-ai', name: 'AI Agents', color: 'violet', createdAt: now - 200000 },
        { id: 'list-obsidian', name: 'Obsidian', color: 'sky', createdAt: now - 100000 },
      ],
      tasks: [
        {
          id: 'task-1',
          listId: 'list-focus',
          title: 'Ship Pinlist v0.5.0 desktop release',
          completed: false,
          progress: 67,
          subtasks: [
            { id: 'sub-1', title: 'Adaptive wallpaper palette default', completed: true, status: 'done', note: null },
            { id: 'sub-2', title: 'Selective Obsidian #pinlist vault sync', completed: true, status: 'done', note: null },
            { id: 'sub-3', title: 'In-app GitHub Releases updater & Windows setup', completed: false, status: 'in_progress', note: null },
          ],
          createdAt: now - 180000,
          completedAt: null,
          updatedAt: now - 30000,
          priority: 'high',
          dueAt: now + 2 * 3600 * 1000,
          reminderAt: now + 90 * 60 * 1000,
          reminderFired: false,
          recurrence: 'none',
          notes: 'Finish current milestone before starting any new side project.',
          nextStep: 'Verify Windows setup & publish release',
          source: 'hermes',
          sourceMeta: 'MCP:hermes',
          calendarEventId: null,
          pinnedFocus: true,
          hidden: false,
          sortOrder: null,
          progressLog: [
            { id: 'log-1', timestamp: now - 120000, text: 'Rust wallpaper extractor and selective Obsidian sync verified.', author: 'hermes' },
          ],
        },
        {
          id: 'task-2',
          listId: 'list-focus',
          title: 'Finish SQL analytics pipeline benchmarks',
          completed: false,
          progress: 40,
          subtasks: [],
          createdAt: now - 120000,
          completedAt: null,
          updatedAt: now - 60000,
          priority: 'urgent',
          dueAt: now + 4 * 3600 * 1000,
          reminderAt: null,
          reminderFired: false,
          recurrence: 'weekly',
          notes: 'Compare query latency across indexed partitions before refactoring.',
          nextStep: 'Run p95 latency comparison report',
          source: 'obsidian',
          sourceMeta: 'Pinlist.md',
          calendarEventId: null,
          pinnedFocus: false,
          hidden: false,
          sortOrder: null,
          progressLog: [],
        },
        {
          id: 'task-3',
          listId: 'list-focus',
          title: 'Review Codex PR for MCP bridge error handling',
          completed: false,
          progress: 50,
          subtasks: [
            { id: 'sub-4', title: 'Check UTF-8 stdio handling on Windows', completed: true, status: 'done', note: null },
            { id: 'sub-5', title: 'Verify atomic write fallback tests', completed: false, status: 'in_progress', note: null },
          ],
          createdAt: now - 70000,
          completedAt: null,
          updatedAt: now - 10000,
          priority: 'normal',
          dueAt: now + 26 * 3600 * 1000,
          reminderAt: null,
          reminderFired: false,
          recurrence: 'none',
          notes: 'Synced automatically from Codex MCP.',
          nextStep: 'Merge after passing unit checks',
          source: 'codex',
          sourceMeta: 'MCP:codex',
          calendarEventId: null,
          pinnedFocus: false,
          hidden: false,
          sortOrder: null,
          progressLog: [],
        },
        {
          id: 'task-4',
          listId: 'list-focus',
          title: 'Audit theme contrast & Liquid Glass opacity curve',
          completed: true,
          progress: 100,
          subtasks: [],
          createdAt: now - 400000,
          completedAt: now - 200000,
          updatedAt: now - 200000,
          priority: 'normal',
          dueAt: null,
          reminderAt: null,
          reminderFired: false,
          recurrence: 'none',
          notes: '',
          nextStep: '',
          source: 'user',
          sourceMeta: null,
          calendarEventId: null,
          pinnedFocus: false,
          hidden: false,
          sortOrder: null,
          progressLog: [],
        },
      ],
    };
  }
  return {
    ...base,
    tasks: [
      {
        id: 'task-1',
        listId: 'list-focus',
        title: 'Pinlist v0.2 masaüstü sürümünü tamamla',
        completed: false,
        progress: 67,
        subtasks: [
          { id: 'sub-1', title: 'Ember ve duvar kağıdı adaptif tema motoru', completed: true, status: 'done', note: null },
          { id: 'sub-2', title: 'MCP sunucusu ve canlı dosya izleyici', completed: true, status: 'done', note: null },
          { id: 'sub-3', title: 'Görsel doğrulama ve NSIS derlemesi', completed: false, status: 'in_progress', note: null },
        ],
        createdAt: now - 180000,
        completedAt: null,
        updatedAt: now - 30000,
        priority: 'high',
        dueAt: now + 2 * 3600 * 1000,
        reminderAt: now + 90 * 60 * 1000,
        reminderFired: false,
        recurrence: 'none',
        notes: 'Duvar kağıdıyla uyumlu sıcak Kor paleti + modüler görünüm ayarları.',
        nextStep: 'Widget ve Geniş Panel ekran görüntülerini kontrol et',
        source: 'hermes',
        sourceMeta: 'MCP:hermes',
        calendarEventId: null,
        pinnedFocus: true,
        hidden: false,
        sortOrder: null,
        progressLog: [
          { id: 'log-1', timestamp: now - 120000, text: 'Rust wallpaper palet çıkarıcı ve MCP köprüsü doğrulandı.', author: 'hermes' },
        ],
      },
      {
        id: 'task-2',
        listId: 'list-focus',
        title: 'Ekonometri veri seti temizliği ve regresyon testi',
        completed: false,
        progress: 40,
        subtasks: [],
        createdAt: now - 120000,
        completedAt: null,
        updatedAt: now - 60000,
        priority: 'urgent',
        dueAt: now + 4 * 3600 * 1000,
        reminderAt: null,
        reminderFired: false,
        recurrence: 'weekly',
        notes: 'Eksik gözlemleri kontrol et ve VIF değerlerini raporla.',
        nextStep: 'Panel veri otokorelasyon testini çalıştır',
        source: 'obsidian',
        sourceMeta: 'Pinlist.md',
        calendarEventId: null,
        pinnedFocus: false,
        hidden: false,
        sortOrder: null,
        progressLog: [],
      },
      {
        id: 'task-3',
        listId: 'list-focus',
        title: 'Haftalık risk analizi notlarını gözden geçir',
        completed: false,
        progress: 25,
        subtasks: [],
        createdAt: now - 90000,
        completedAt: null,
        updatedAt: now - 90000,
        priority: 'normal',
        dueAt: now + 26 * 3600 * 1000,
        reminderAt: null,
        reminderFired: false,
        recurrence: 'daily',
        notes: '',
        nextStep: '',
        source: 'user',
        sourceMeta: null,
        calendarEventId: null,
        pinnedFocus: false,
        hidden: false,
        sortOrder: null,
        progressLog: [],
      },
      {
        id: 'task-4',
        listId: 'list-ai',
        title: 'Codex ile API yanıt gecikme incelemesi',
        completed: false,
        progress: 50,
        subtasks: [
          { id: 'sub-4', title: 'Benchmark sorgularını topla', completed: true, status: 'done', note: null },
          { id: 'sub-5', title: 'Önbellek katmanı önerilerini karşılaştır', completed: false, status: 'in_progress', note: null },
        ],
        createdAt: now - 70000,
        completedAt: null,
        updatedAt: now - 10000,
        priority: 'high',
        dueAt: null,
        reminderAt: null,
        reminderFired: false,
        recurrence: 'none',
        notes: 'Cron işleri otomatik olarak hariç tutulur.',
        nextStep: 'p95 gecikme tablosunu ekle',
        source: 'codex',
        sourceMeta: 'MCP:codex',
        calendarEventId: null,
        pinnedFocus: false,
        hidden: false,
        sortOrder: null,
        progressLog: [],
      },
      {
        id: 'task-5',
        listId: 'list-focus',
        title: 'v0.1 temel widget iskeletini teslim et',
        completed: true,
        progress: 100,
        subtasks: [],
        createdAt: now - 400000,
        completedAt: now - 200000,
        updatedAt: now - 200000,
        priority: 'normal',
        dueAt: null,
        reminderAt: null,
        reminderFired: false,
        recurrence: 'none',
        notes: '',
        nextStep: '',
        source: 'user',
        sourceMeta: null,
        calendarEventId: null,
        pinnedFocus: false,
        hidden: false,
        sortOrder: null,
        progressLog: [],
      },
    ],
  };
}

export function normalizeClientState(raw: Partial<AppStateData>): AppStateData {
  const def = createDefaultState();
  const lists = raw.lists && raw.lists.length > 0 ? raw.lists : def.lists;
  const activeListId =
    raw.activeListId === ALL_LISTS_ID || lists.some((l) => l.id === raw.activeListId)
      ? (raw.activeListId as string)
      : ALL_LISTS_ID;
  const tasks = (raw.tasks ?? []).map((t) => ({
    ...t,
    updatedAt: t.updatedAt ?? t.createdAt ?? Date.now(),
    priority: t.priority ?? 'normal',
    dueAt: t.dueAt ?? null,
    reminderAt: t.reminderAt ?? null,
    reminderFired: Boolean(t.reminderFired),
    recurrence: t.recurrence ?? 'none',
    notes: t.notes ?? '',
    nextStep: t.nextStep ?? '',
    source: t.source ?? 'user',
    sourceMeta: t.sourceMeta ?? null,
    calendarEventId: t.calendarEventId ?? null,
    pinnedFocus: Boolean(t.pinnedFocus),
    hidden: Boolean(t.hidden),
    sortOrder: typeof t.sortOrder === 'number' && Number.isFinite(t.sortOrder) ? t.sortOrder : null,
    progressLog: t.progressLog ?? [],
    subtasks: (t.subtasks ?? []).map((s) => ({
      ...s,
      status: s.status ?? (s.completed ? 'done' : 'pending'),
      note: s.note ?? null,
    })),
  }));
  const rawTheme = raw.settings?.theme;
  const safeTheme: ThemeMode =
    rawTheme && VALID_THEMES.includes(rawTheme) ? rawTheme : def.settings.theme;
  return {
    version: 2,
    activeListId,
    lists,
    tasks,
    settings: {
      ...def.settings,
      ...(raw.settings ?? {}),
      theme: safeTheme,
      modules: { ...def.settings.modules, ...(raw.settings?.modules ?? {}) },
      integrations: { ...def.settings.integrations, ...(raw.settings?.integrations ?? {}) },
    },
  };
}

export async function loadAppState(): Promise<AppStateData> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const loaded = await invoke<AppStateData>('load_state');
    return normalizeClientState(loaded);
  }
  try {
    const raw = window.localStorage.getItem(PREVIEW_STORAGE_KEY);
    if (raw) {
      return normalizeClientState(JSON.parse(raw) as Partial<AppStateData>);
    }
  } catch {
    // Ignore preview storage errors
  }
  return createPreviewSeed();
}

export async function saveAppState(data: AppStateData): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('save_state', { data });
    return;
  }
  try {
    window.localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota errors
  }
}

export async function subscribeStateUpdates(onUpdate: (state: AppStateData) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<AppStateData>('pinlist://state-updated', (event) => {
    onUpdate(normalizeClientState(event.payload));
  });
  return unlisten;
}

export async function setAlwaysOnTop(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_always_on_top', { enabled });
}

export async function setWindowMode(mode: WindowMode): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_window_mode', { mode });
}

export async function setHideTaskbarInWidget(enabled: boolean, windowMode: WindowMode): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_hide_taskbar_in_widget', { enabled, windowMode });
}

export async function setWindowAppearance(
  backdrop: GlassBackdrop,
  isDark: boolean,
  cornerStyle: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_window_appearance', { backdrop, isDark, cornerStyle });
}

export async function setThemeIcon(
  bg: string,
  surface: string,
  accent: string,
  accentBright: string,
  isLight: boolean
): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_theme_icon', { bg, surface, accent, accentBright, isLight });
}

export async function extractWallpaperPalette(baseMode: AdaptiveBase): Promise<AdaptivePalette> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AdaptivePalette>('extract_wallpaper_palette', { baseMode });
  }
  return baseMode === 'light'
    ? {
        canvas: '#f7f3f0',
        surface: '#fffdfb',
        surfaceElevated: '#faf4ef',
        surfaceHover: '#f2e8e0',
        input: '#ffffff',
        accent: '#d64500',
        accentStrong: '#b83800',
        accentSoft: 'rgba(214, 69, 0, 0.12)',
        textPrimary: '#1f1512',
        textSecondary: '#4a362e',
        textMuted: '#7a6258',
        borderSubtle: 'rgba(74, 42, 28, 0.12)',
        borderStrong: 'rgba(74, 42, 28, 0.24)',
        wallpaperPath: 'Preview Ember Wallpaper',
        mode: 'light',
      }
    : {
        canvas: '#0d0908',
        surface: '#16100e',
        surfaceElevated: '#1f1613',
        surfaceHover: '#291d18',
        input: '#120c0a',
        accent: '#ea580c',
        accentStrong: '#ff6b1a',
        accentSoft: 'rgba(234, 88, 12, 0.16)',
        textPrimary: '#f7f1ed',
        textSecondary: '#d4c3b8',
        textMuted: '#9e897d',
        borderSubtle: 'rgba(214, 152, 120, 0.14)',
        borderStrong: 'rgba(214, 152, 120, 0.26)',
        wallpaperPath: 'Preview Ember Wallpaper',
        mode: 'dark',
      };
}

export async function subscribeWindowBlur(onBlur: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen('pinlist://window-blur', () => {
    onBlur();
  });
}

export async function getIntegrationInfo(): Promise<IntegrationInfo> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<IntegrationInfo>('get_integration_info');
  }
  return {
    statePath: '%APPDATA%\dev.pinlist.desktop\state.json',
    mcpScriptPath: '/path/to/pinlist/mcp/pinlist_mcp.py',
    mcpScriptExists: true,
    pythonAvailable: true,
    detectedGoogleToken: null,
    detectedWallpaper: 'wallpaper.png (Preview)',
  };
}

export async function syncObsidian(data: AppStateData): Promise<SyncResult> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<SyncResult>('sync_obsidian', { data });
    return { ...res, state: res.state ? normalizeClientState(res.state) : null };
  }
  return { ok: true, imported: 0, updated: 0, exported: data.tasks.length, message: 'Preview mode: Obsidian sync requires desktop app.', state: null };
}

export async function syncCalendar(data: AppStateData): Promise<SyncResult> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<SyncResult>('sync_calendar', { data });
    return { ...res, state: res.state ? normalizeClientState(res.state) : null };
  }
  return { ok: true, imported: 0, updated: 0, exported: 0, message: 'Preview mode: Calendar sync requires desktop app.', state: null };
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('get_autostart_enabled');
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('set_autostart_enabled', { enabled });
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('minimize_window');
}

export async function hideWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('hide_window');
}

export async function quitApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('quit_app');
}

export async function getAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return '0.5.3';
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('get_app_version');
}

export async function checkGithubReleases(githubToken?: string): Promise<ReleaseCheckResult> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<ReleaseCheckResult>('check_github_releases', {
      githubToken: githubToken?.trim() || null,
    });
  }
  return {
    ok: true,
    currentVersion: '0.5.3',
    repo: 'canyrtcn/Pinlist',
    latestVersion: '0.5.3',
    updateAvailable: false,
    authMode: 'preview',
    message: 'Up to date (v0.5.3)',
    releases: [
      {
        tagName: 'v0.5.2',
        version: '0.5.2',
        name: 'Pinlist v0.5.2 — All Lists View, UTF-8 MCP Fix & Tray Reliability',
        body: '- Added unified All (Tümü) list view with clickable list badges and task list mover\n- Bulletproof binary UTF-8 stdio MCP server + -X utf8 client args\n- Single-instance focus, tray keep-alive guard, and job-breakaway launch',
        publishedAt: '2026-12-16T16:30:00Z',
        htmlUrl: 'https://github.com/canyrtcn/Pinlist/releases/tag/v0.5.2',
        prerelease: false,
        isCurrent: true,
        isNewer: false,
        installerAsset: {
          id: 103,
          name: 'Pinlist_0.5.2_x64-setup.exe',
          size: 2621440,
          downloadUrl: 'https://github.com/canyrtcn/Pinlist/releases/download/v0.5.2/Pinlist_0.5.2_x64-setup.exe',
          apiUrl: '',
        },
        portableAsset: null,
      },
      {
        tagName: 'v0.5.0',
        version: '0.5.0',
        name: 'Pinlist v0.5.0 — In-App Updater & UI Polish',
        body: '- In-app GitHub Releases viewer & one-click Windows installer updater\n- Refined responsive layout across compact & expanded inspector views',
        publishedAt: '2026-12-16T04:00:00Z',
        htmlUrl: 'https://github.com/canyrtcn/Pinlist/releases/tag/v0.5.0',
        prerelease: false,
        isCurrent: false,
        isNewer: false,
        installerAsset: {
          id: 101,
          name: 'Pinlist_0.5.0_x64-setup.exe',
          size: 2621440,
          downloadUrl: 'https://github.com/canyrtcn/Pinlist/releases/download/v0.5.0/Pinlist_0.5.0_x64-setup.exe',
          apiUrl: '',
        },
        portableAsset: null,
      },
      {
        tagName: 'v0.4.0',
        version: '0.4.0',
        name: 'Pinlist v0.4.0 — Windows x64',
        body: '- Wallpaper-adaptive default theme & dynamic icon sync\n- Selective Obsidian #pinlist sync & zero-dependency MCP bridge',
        publishedAt: '2026-12-15T22:00:00Z',
        htmlUrl: 'https://github.com/canyrtcn/Pinlist/releases/tag/v0.4.0',
        prerelease: false,
        isCurrent: false,
        isNewer: false,
        installerAsset: {
          id: 99,
          name: 'Pinlist_0.4.0_x64-setup.exe',
          size: 2551152,
          downloadUrl: 'https://github.com/canyrtcn/Pinlist/releases/download/v0.4.0/Pinlist_0.4.0_x64-setup.exe',
          apiUrl: '',
        },
        portableAsset: null,
      },
    ],
  };
}

export async function installGithubRelease(params: {
  tagName: string;
  assetName: string;
  downloadUrl: string;
  apiUrl: string;
  githubToken?: string;
}): Promise<UpdateInstallResult> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<UpdateInstallResult>('install_github_release', {
      tagName: params.tagName,
      assetName: params.assetName,
      downloadUrl: params.downloadUrl,
      apiUrl: params.apiUrl,
      githubToken: params.githubToken?.trim() || null,
    });
  }
  return {
    ok: true,
    tagName: params.tagName,
    installerPath: 'preview',
    relaunchScheduled: false,
    message: `Preview mode: would install ${params.tagName}`,
  };
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_external_url', { url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function startWindowDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().startDragging();
}
