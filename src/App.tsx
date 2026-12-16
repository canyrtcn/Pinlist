import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkGithubReleases,
  createDefaultState,
  extractWallpaperPalette,
  getAppVersion,
  getAutostartEnabled,
  hideWindow,
  installGithubRelease,
  isTauriRuntime,
  loadAppState,
  minimizeWindow,
  openExternalUrl,
  quitApp,
  readPreviewOverrides,
  saveAppState,
  setAlwaysOnTop,
  setAutostartEnabled,
  setHideTaskbarInWidget,
  setThemeIcon,
  setWindowAppearance,
  setWindowMode,
  startWindowDrag,
  subscribeStateUpdates,
  subscribeWindowBlur,
  syncCalendar,
  syncObsidian,
  type SettingsTab,
} from './api/tauri';
import { BellIcon, DropletIcon, PlusIcon, SlidersIcon, StarIcon, StickyIcon } from './components/Icons';
import { ListTabs } from './components/ListTabs';
import { SettingsModal } from './components/SettingsModal';
import { TaskDetailsPanel } from './components/TaskDetailsPanel';
import { TaskItem } from './components/TaskItem';
import { TitleBar } from './components/TitleBar';
import { getCopy } from './i18n/copy';
import {
  ALL_LISTS_ID,
  type AccentOverride,
  type AdaptiveBase,
  type AppSettings,
  type AppStateData,
  type FilterTab,
  type GitHubReleaseInfo,
  type GlassBackdrop,
  type IntegrationSettings,
  type ListColor,
  type Priority,
  type Recurrence,
  type ReleaseCheckResult,
  type SubtaskStatus,
  type TaskItem as TaskItemModel,
  type ThemeMode,
  type WidgetModules,
  type WindowMode,
} from './types/models';
import {
  advanceTimestamp,
  computeListSummary,
  computeTaskProgress,
  createId,
  fromDatetimeLocalValue,
  playReminderChime,
  priorityRank,
  toDatetimeLocalValue,
} from './utils/progress';

const THEME_CYCLE: ThemeMode[] = [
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

function isTextEditingElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'color', 'hidden'].includes(type);
  }
  return false;
}
const SUBTASK_STATUS_CYCLE: SubtaskStatus[] = ['pending', 'in_progress', 'blocked', 'done'];

const THEME_ICON_PALETTES: Record<
  Exclude<ThemeMode, 'adaptive'>,
  { bg: string; surface: string; accent: string; accentBright: string; isLight: boolean }
> = {
  ember: { bg: '#0e0908', surface: '#221511', accent: '#e54d08', accentBright: '#ff863a', isLight: false },
  'liquid-glass': { bg: '#18212f', surface: '#2e3c52', accent: '#0a84ff', accentBright: '#64d2ff', isLight: false },
  'paper-note': { bg: '#f4ecda', surface: '#fffdf7', accent: '#c2590c', accentBright: '#ea7a22', isLight: true },
  'swiss-mono': { bg: '#09090b', surface: '#1a1a1f', accent: '#ff4500', accentBright: '#ff7847', isLight: false },
  'ceramic-frost': { bg: '#e7edf5', surface: '#ffffff', accent: '#2563eb', accentBright: '#38bdf8', isLight: true },
  dark: { bg: '#0b0f17', surface: '#162032', accent: '#10b981', accentBright: '#34d399', isLight: false },
  light: { bg: '#eef2f6', surface: '#ffffff', accent: '#059669', accentBright: '#10b981', isLight: true },
  midnight: { bg: '#070a14', surface: '#131c33', accent: '#0284c7', accentBright: '#38bdf8', isLight: false },
};

const ACCENT_HEX_MAP: Record<Exclude<AccentOverride, 'theme'>, [string, string]> = {
  ember: ['#e54d08', '#ff863a'],
  emerald: ['#10b981', '#34d399'],
  sky: ['#0284c7', '#38bdf8'],
  violet: ['#7c3aed', '#a78bfa'],
  rose: ['#e11d48', '#fb7185'],
  amber: ['#d97706', '#fbbf24'],
};

const ADAPTIVE_VARS = [
  '--bg-canvas',
  '--bg-surface',
  '--bg-surface-elevated',
  '--bg-surface-hover',
  '--bg-input',
  '--accent',
  '--accent-bright',
  '--accent-soft',
  '--fg-primary',
  '--fg-secondary',
  '--fg-muted',
  '--border-subtle',
  '--border-strong',
];

type SubFilter = 'all' | 'ai' | 'due';

export function App() {
  const overrides = useMemo(() => readPreviewOverrides(), []);
  const [state, setState] = useState<AppStateData>(() => createDefaultState());
  const [hydrated, setHydrated] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>(overrides.tab ?? 'active');
  const [subFilter, setSubFilter] = useState<SubFilter>('all');
  const [settingsOpen, setSettingsOpen] = useState(Boolean(overrides.openSettings));
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(overrides.settingsTab ?? 'general');
  const [appVersion, setAppVersion] = useState<string>('0.5.2');
  const [releaseInfo, setReleaseInfo] = useState<ReleaseCheckResult | null>(null);
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [releaseError, setReleaseError] = useState<string | null>(null);
  const [installingTag, setInstallingTag] = useState<string | null>(null);
  const [installStatus, setInstallStatus] = useState<string | null>(null);
  const [githubToken, setGithubToken] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [composerListId, setComposerListId] = useState<string>('');
  const [showComposerMeta, setShowComposerMeta] = useState(false);
  const [newPriority, setNewPriority] = useState<Priority>('normal');
  const [newDue, setNewDue] = useState<number | null>(null);
  const [newRecurrence, setNewRecurrence] = useState<Recurrence>('none');
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'synced'>('saved');
  const [autostartEnabled, setAutostartState] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [adaptiveBusy, setAdaptiveBusy] = useState(false);
  const [obsidianSyncBusy, setObsidianSyncBusy] = useState(false);
  const [calendarSyncBusy, setCalendarSyncBusy] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [activeReminderTaskId, setActiveReminderTaskId] = useState<string | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [isTextInputFocused, setIsTextInputFocused] = useState(false);
  const [manualChromeHidden, setManualChromeHidden] = useState(Boolean(overrides.stickyHidden));
  const [glassTestOpen, setGlassTestOpen] = useState(Boolean(overrides.glassTest));

  const shellRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const skipNextSaveRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const loaded = await loadAppState();
      if (cancelled) return;
      const merged: AppStateData = {
        ...loaded,
        settings: {
          ...loaded.settings,
          language: overrides.language ?? loaded.settings.language,
          theme: overrides.theme ?? loaded.settings.theme,
          windowMode: overrides.windowMode ?? loaded.settings.windowMode,
          widgetChromeMode: overrides.stickyHidden
            ? 'manual'
            : overrides.chromeMode ?? loaded.settings.widgetChromeMode,
          glassEnabled:
            overrides.theme === 'liquid-glass' || overrides.glassTest
              ? true
              : loaded.settings.glassEnabled,
          glassOpacity: overrides.glassOpacity ?? loaded.settings.glassOpacity,
        },
      };
      setState(merged);
      const firstActive = merged.tasks.find(
        (t) =>
          !t.completed &&
          (merged.activeListId === ALL_LISTS_ID || t.listId === merged.activeListId)
      );
      if (firstActive) setSelectedTaskId(firstActive.id);
      setHydrated(true);

      if (merged.settings.theme === 'adaptive' && !merged.settings.adaptivePalette) {
        try {
          const pal = await extractWallpaperPalette(merged.settings.adaptiveBase);
          if (!cancelled) {
            setState((prev) => ({
              ...prev,
              settings: { ...prev.settings, adaptivePalette: pal },
            }));
          }
        } catch {
          // Ignore wallpaper extraction failures in preview mode
        }
      }

      try {
        const auto = await getAutostartEnabled();
        if (!cancelled) setAutostartState(auto);
      } catch {
        // Ignore in preview mode
      }

      try {
        const ver = await getAppVersion();
        if (!cancelled && ver) setAppVersion(ver);
      } catch {
        // Ignore in preview mode
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [overrides.language, overrides.theme, overrides.windowMode]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void subscribeStateUpdates((fresh) => {
      skipNextSaveRef.current = true;
      setState(fresh);
      setSaveStatus('synced');
      window.setTimeout(() => setSaveStatus('saved'), 2200);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    const clearHoverAndFocus = () => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = null;
      }
      setIsHovered(false);
      setIsTextInputFocused(false);
    };
    const onDocMouseLeave = () => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
      }
      leaveTimerRef.current = window.setTimeout(() => {
        setIsHovered(false);
        leaveTimerRef.current = null;
      }, 140);
    };
    window.addEventListener('blur', clearHoverAndFocus);
    document.documentElement.addEventListener('mouseleave', onDocMouseLeave);
    let unlistenBlur: (() => void) | null = null;
    void subscribeWindowBlur(clearHoverAndFocus).then((fn) => {
      unlistenBlur = fn;
    });
    return () => {
      window.removeEventListener('blur', clearHoverAndFocus);
      document.documentElement.removeEventListener('mouseleave', onDocMouseLeave);
      if (unlistenBlur) unlistenBlur();
    };
  }, []);

  useEffect(() => {
    if (!settingsOpen && !glassTestOpen) {
      if (document.activeElement instanceof HTMLElement && !isTextEditingElement(document.activeElement)) {
        document.activeElement.blur();
      }
      setIsTextInputFocused(isTextEditingElement(document.activeElement));
      setIsHovered(Boolean(shellRef.current?.matches(':hover')));
    }
  }, [settingsOpen, glassTestOpen, state.settings.theme, state.settings.glassEnabled, state.settings.widgetChromeMode]);

  useEffect(() => {
    const root = document.documentElement;
    const s = state.settings;
    const useGlass = s.theme === 'liquid-glass' || s.glassEnabled;
    const opacityPct = Math.max(10, Math.min(98, s.glassOpacity ?? 54));
    const alpha = opacityPct / 100;
    const cardAlpha = Math.min(0.99, alpha + 0.1);
    const t = (opacityPct - 10) / 88;
    const lgShellAlpha = Math.min(0.98, 0.08 + 0.9 * Math.pow(t, 1.28));
    const lgCardAlpha = Math.min(0.98, lgShellAlpha + 0.06);
    const lgPillAlpha = Math.min(0.96, lgShellAlpha + 0.02);
    const lgModalAlpha = Math.max(0.62, Math.min(0.98, lgShellAlpha + 0.14));
    const lgSheen = Math.max(0.03, 0.14 * (1 - t * 0.72));

    root.setAttribute('data-theme', s.theme);
    root.setAttribute('data-density', s.density);
    root.setAttribute('data-surface', s.surfaceStyle);
    root.setAttribute('data-corner', s.theme === 'swiss-mono' ? 'sharp' : s.cornerStyle);
    root.setAttribute('data-accent', s.accentOverride);
    root.setAttribute('data-mode', s.windowMode);
    root.setAttribute('data-glass', useGlass ? 'on' : 'off');
    root.setAttribute('lang', s.language);
    root.style.setProperty('--glass-alpha', alpha.toFixed(2));
    root.style.setProperty('--glass-card-alpha', cardAlpha.toFixed(2));
    root.style.setProperty('--lg-shell-alpha', lgShellAlpha.toFixed(3));
    root.style.setProperty('--lg-card-alpha', lgCardAlpha.toFixed(3));
    root.style.setProperty('--lg-pill-alpha', lgPillAlpha.toFixed(3));
    root.style.setProperty('--lg-modal-alpha', lgModalAlpha.toFixed(3));
    root.style.setProperty('--lg-sheen', lgSheen.toFixed(3));

    let iconBg = '#0e0908';
    let iconSurf = '#221511';
    let iconAcc = '#e54d08';
    let iconAccHi = '#ff863a';
    let isLight = false;

    if (s.theme === 'adaptive' && s.adaptivePalette) {
      const p = s.adaptivePalette;
      isLight = p.mode === 'light';
      iconBg = p.canvas;
      iconSurf = p.surface;
      iconAcc = p.accent;
      iconAccHi = p.accentStrong;
      root.style.setProperty('--bg-canvas', p.canvas);
      root.style.setProperty('--bg-surface', p.surface);
      root.style.setProperty('--bg-surface-elevated', p.surfaceElevated);
      root.style.setProperty('--bg-surface-hover', p.surfaceHover);
      root.style.setProperty('--bg-input', p.input);
      root.style.setProperty('--fg-primary', p.textPrimary);
      root.style.setProperty('--fg-secondary', p.textSecondary);
      root.style.setProperty('--fg-muted', p.textMuted);
      root.style.setProperty('--border-subtle', p.borderSubtle);
      root.style.setProperty('--border-strong', p.borderStrong);
      if (s.accentOverride === 'theme') {
        root.style.setProperty('--accent', p.accent);
        root.style.setProperty('--accent-bright', p.accentStrong);
        root.style.setProperty('--accent-soft', p.accentSoft);
      } else {
        const ov = ACCENT_HEX_MAP[s.accentOverride];
        iconAcc = ov[0];
        iconAccHi = ov[1];
        root.style.removeProperty('--accent');
        root.style.removeProperty('--accent-bright');
        root.style.removeProperty('--accent-soft');
      }
    } else {
      for (const v of ADAPTIVE_VARS) {
        root.style.removeProperty(v);
      }
      const preset =
        THEME_ICON_PALETTES[s.theme === 'adaptive' ? 'ember' : s.theme] ??
        THEME_ICON_PALETTES.ember;
      iconBg = preset.bg;
      iconSurf = preset.surface;
      iconAcc = preset.accent;
      iconAccHi = preset.accentBright;
      isLight = preset.isLight;
      if (s.accentOverride !== 'theme') {
        const ov = ACCENT_HEX_MAP[s.accentOverride];
        iconAcc = ov[0];
        iconAccHi = ov[1];
      }
    }

    if (hydrated) {
      const effBackdrop: GlassBackdrop = useGlass ? s.glassBackdrop : 'none';
      const effCorner = s.theme === 'swiss-mono' ? 'sharp' : s.cornerStyle;
      void setWindowAppearance(effBackdrop, !isLight, effCorner);
      void setThemeIcon(iconBg, iconSurf, iconAcc, iconAccHi, isLight);
    }
  }, [state.settings, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    setSaveStatus('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void saveAppState(state)
        .catch(() => {})
        .finally(() => {
          setSaveStatus('saved');
        });
    }, 180);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [state, hydrated]);

  // Smart zero-polling reminder scheduler: only arms a single timeout if a reminder exists
  useEffect(() => {
    if (!hydrated) return;
    const pending = state.tasks.filter(
      (t) => !t.completed && t.reminderAt !== null && !t.reminderFired
    );
    if (pending.length === 0) return;

    const now = Date.now();
    const due = pending.find((t) => (t.reminderAt as number) <= now);
    if (due) {
      if (due.id !== activeReminderTaskId) {
        setActiveReminderTaskId(due.id);
        if (state.settings.modules.showSoundAlerts) {
          playReminderChime();
        }
      }
      return;
    }

    let soonest = Infinity;
    for (const t of pending) {
      const at = t.reminderAt as number;
      if (at < soonest) soonest = at;
    }
    if (!Number.isFinite(soonest)) return;
    const delay = Math.max(1000, Math.min(soonest - now + 250, 3600000));
    const timer = window.setTimeout(() => {
      const fireNow = Date.now();
      const ready = pending.find((t) => (t.reminderAt as number) <= fireNow);
      if (ready && ready.id !== activeReminderTaskId) {
        setActiveReminderTaskId(ready.id);
        if (state.settings.modules.showSoundAlerts) {
          playReminderChime();
        }
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [hydrated, state.tasks, state.settings.modules.showSoundAlerts, activeReminderTaskId]);

  // Alt+H keyboard shortcut toggles sticky note chrome manually
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setManualChromeHidden((prev) => !prev);
        setState((s) => ({
          ...s,
          settings: {
            ...s.settings,
            widgetChromeMode: 'manual',
          },
        }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const copy = getCopy(state.settings.language);
  const isExpanded = state.settings.windowMode === 'expanded';
  const isAllListsView = state.activeListId === ALL_LISTS_ID;

  const listById = useMemo(
    () => new Map(state.lists.map((l) => [l.id, l])),
    [state.lists]
  );

  const resolvedComposerListId = useMemo(() => {
    if (composerListId && state.lists.some((l) => l.id === composerListId)) {
      return composerListId;
    }
    return state.lists[0]?.id ?? 'list-focus';
  }, [composerListId, state.lists]);

  const currentListTasks = useMemo(
    () =>
      isAllListsView
        ? state.tasks
        : state.tasks.filter((t) => t.listId === state.activeListId),
    [state.tasks, state.activeListId, isAllListsView]
  );

  const summary = useMemo(() => computeListSummary(currentListTasks), [currentListTasks]);

  const focusTask = useMemo(
    () =>
      currentListTasks.find((t) => !t.completed && t.pinnedFocus) ??
      state.tasks.find((t) => !t.completed && t.pinnedFocus) ??
      null,
    [currentListTasks, state.tasks]
  );

  const visibleTasks = useMemo(() => {
    return currentListTasks
      .filter((t) => (filterTab === 'active' ? !t.completed : t.completed))
      .filter((t) => {
        if (subFilter === 'ai') return t.source !== 'user';
        if (subFilter === 'due') return t.dueAt !== null || t.reminderAt !== null;
        return true;
      })
      .sort((a, b) => {
        if (filterTab === 'completed') {
          return (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt);
        }
        if (a.pinnedFocus !== b.pinnedFocus) return a.pinnedFocus ? -1 : 1;
        const pDiff = priorityRank(b.priority) - priorityRank(a.priority);
        if (pDiff !== 0) return pDiff;
        return b.updatedAt - a.updatedAt;
      });
  }, [currentListTasks, filterTab, subFilter]);

  const selectedTask = useMemo(() => {
    if (selectedTaskId) {
      const found = currentListTasks.find((t) => t.id === selectedTaskId);
      if (found) return found;
    }
    return visibleTasks[0] ?? null;
  }, [currentListTasks, selectedTaskId, visibleTasks]);

  const reminderTask = useMemo(
    () => (activeReminderTaskId ? state.tasks.find((t) => t.id === activeReminderTaskId) ?? null : null),
    [state.tasks, activeReminderTaskId]
  );

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskTitle.trim();
    if (!trimmed) return;
    const now = Date.now();
    const targetListId = isAllListsView ? resolvedComposerListId : state.activeListId;
    const task: TaskItemModel = {
      id: createId('task'),
      listId: targetListId,
      title: trimmed,
      completed: false,
      progress: 0,
      subtasks: [],
      createdAt: now,
      completedAt: null,
      updatedAt: now,
      priority: newPriority,
      dueAt: newDue,
      reminderAt: newDue ? newDue - 15 * 60 * 1000 : null,
      reminderFired: false,
      recurrence: newRecurrence,
      notes: '',
      nextStep: '',
      source: 'user',
      sourceMeta: null,
      calendarEventId: null,
      pinnedFocus: false,
      progressLog: [],
    };
    setState((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
    setSelectedTaskId(task.id);
    setNewTaskTitle('');
    setNewPriority('normal');
    setNewDue(null);
    setNewRecurrence('none');
    setShowComposerMeta(false);
    if (filterTab === 'completed') setFilterTab('active');
  };

  const handleUpdateTask = (taskId: string, patch: Partial<TaskItemModel>) => {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) =>
        task.id === taskId ? { ...task, ...patch, updatedAt: Date.now() } : task
      ),
    }));
  };

  const handleToggleComplete = (taskId: string) => {
    const now = Date.now();
    setState((prev) => {
      let spawnedNext: TaskItemModel | null = null;
      const mapped = prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const nextCompleted = !task.completed;
        const updatedSubtasks =
          task.subtasks.length > 0 && nextCompleted
            ? task.subtasks.map((s) => ({ ...s, completed: true, status: 'done' as SubtaskStatus }))
            : task.subtasks;

        if (nextCompleted && task.recurrence !== 'none') {
          const nextDue = advanceTimestamp(task.dueAt ?? now, task.recurrence);
          const nextReminder = task.reminderAt
            ? advanceTimestamp(task.reminderAt, task.recurrence)
            : nextDue - 15 * 60 * 1000;
          spawnedNext = {
            ...task,
            id: createId('task'),
            completed: false,
            progress: 0,
            subtasks: task.subtasks.map((s) => ({
              ...s,
              id: createId('sub'),
              completed: false,
              status: 'pending',
            })),
            createdAt: now,
            completedAt: null,
            updatedAt: now,
            dueAt: nextDue,
            reminderAt: nextReminder,
            reminderFired: false,
            progressLog: [],
          };
        }

        return {
          ...task,
          completed: nextCompleted,
          progress: nextCompleted
            ? 100
            : task.subtasks.length > 0
              ? computeTaskProgress({ ...task, subtasks: updatedSubtasks, completed: false })
              : task.progress === 100
                ? 0
                : task.progress,
          subtasks: updatedSubtasks,
          completedAt: nextCompleted ? now : null,
          updatedAt: now,
        };
      });
      return {
        ...prev,
        tasks: spawnedNext ? [spawnedNext, ...mapped] : mapped,
      };
    });
    if (activeReminderTaskId === taskId) {
      setActiveReminderTaskId(null);
    }
  };

  const handleUpdateProgress = (taskId: string, progress: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    const now = Date.now();
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const isDone = clamped === 100;
        return {
          ...task,
          progress: clamped,
          completed: isDone,
          completedAt: isDone ? now : null,
          updatedAt: now,
        };
      }),
    }));
  };

  const handleDeleteTask = (taskId: string) => {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
    }));
    if (selectedTaskId === taskId) setSelectedTaskId(null);
    if (activeReminderTaskId === taskId) setActiveReminderTaskId(null);
  };

  const handleAddSubtask = (taskId: string, title: string) => {
    const now = Date.now();
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const subtasks = [
          ...task.subtasks,
          { id: createId('sub'), title, completed: false, status: 'pending' as SubtaskStatus, note: null },
        ];
        const nextTask = { ...task, subtasks, completed: false, completedAt: null, updatedAt: now };
        return { ...nextTask, progress: computeTaskProgress(nextTask) };
      }),
    }));
  };

  const handleToggleSubtask = (taskId: string, subtaskId: string) => {
    const now = Date.now();
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const subtasks = task.subtasks.map((s) => {
          if (s.id !== subtaskId) return s;
          const nextDone = !s.completed;
          return { ...s, completed: nextDone, status: (nextDone ? 'done' : 'pending') as SubtaskStatus };
        });
        const allDone = subtasks.length > 0 && subtasks.every((s) => s.completed);
        const nextTask = {
          ...task,
          subtasks,
          completed: allDone,
          completedAt: allDone ? now : null,
          updatedAt: now,
        };
        return { ...nextTask, progress: computeTaskProgress(nextTask) };
      }),
    }));
  };

  const handleCycleSubtaskStatus = (taskId: string, subtaskId: string) => {
    const now = Date.now();
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const subtasks = task.subtasks.map((s) => {
          if (s.id !== subtaskId) return s;
          const nextIdx = (SUBTASK_STATUS_CYCLE.indexOf(s.status) + 1) % SUBTASK_STATUS_CYCLE.length;
          const nextStatus = SUBTASK_STATUS_CYCLE[nextIdx];
          return { ...s, status: nextStatus, completed: nextStatus === 'done' };
        });
        const allDone = subtasks.length > 0 && subtasks.every((s) => s.completed);
        const nextTask = {
          ...task,
          subtasks,
          completed: allDone,
          completedAt: allDone ? now : null,
          updatedAt: now,
        };
        return { ...nextTask, progress: computeTaskProgress(nextTask) };
      }),
    }));
  };

  const handleDeleteSubtask = (taskId: string, subtaskId: string) => {
    const now = Date.now();
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const subtasks = task.subtasks.filter((s) => s.id !== subtaskId);
        const allDone = subtasks.length > 0 && subtasks.every((s) => s.completed);
        const nextTask = {
          ...task,
          subtasks,
          completed: subtasks.length > 0 ? allDone : task.completed,
          completedAt: subtasks.length > 0 ? (allDone ? now : null) : task.completedAt,
          updatedAt: now,
        };
        return { ...nextTask, progress: computeTaskProgress(nextTask) };
      }),
    }));
  };

  const handleAddLogEntry = (taskId: string, text: string) => {
    const now = Date.now();
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) =>
        task.id === taskId
          ? {
              ...task,
              updatedAt: now,
              progressLog: [
                ...task.progressLog,
                { id: createId('log'), timestamp: now, text, author: 'user' },
              ],
            }
          : task
      ),
    }));
  };

  const handleCreateList = (name: string, color: ListColor) => {
    const list = { id: createId('list'), name, color, createdAt: Date.now() };
    setState((prev) => ({
      ...prev,
      activeListId: list.id,
      lists: [...prev.lists, list],
    }));
    setFilterTab('active');
  };

  const handleDeleteList = (listId: string) => {
    if (state.lists.length <= 1) return;
    setState((prev) => {
      const remainingLists = prev.lists.filter((l) => l.id !== listId);
      const nextActive = prev.activeListId === listId ? remainingLists[0].id : prev.activeListId;
      return {
        ...prev,
        activeListId: nextActive,
        lists: remainingLists,
        tasks: prev.tasks.filter((t) => t.listId !== listId),
      };
    });
  };

  const handleSelectList = useCallback((id: string) => {
    setState((prev) => ({ ...prev, activeListId: id }));
    setSelectedTaskId(null);
  }, []);

  const handleClearCompleted = () => {
    if (state.activeListId === ALL_LISTS_ID) {
      const doneCount = state.tasks.filter((t) => t.completed).length;
      if (doneCount === 0) return;
      if (!window.confirm(`${copy.tabs.clearCompletedAllConfirm} (${doneCount})`)) {
        return;
      }
    }
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) =>
        prev.activeListId === ALL_LISTS_ID
          ? !t.completed
          : !(t.listId === prev.activeListId && t.completed)
      ),
    }));
  };

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  const handleUpdateModules = (patch: Partial<WidgetModules>) => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        modules: { ...prev.settings.modules, ...patch },
      },
    }));
  };

  const handleUpdateIntegrations = (patch: Partial<IntegrationSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        integrations: { ...prev.settings.integrations, ...patch },
      },
    }));
  };

  const handleRefreshAdaptivePalette = async (base: AdaptiveBase) => {
    setAdaptiveBusy(true);
    try {
      const pal = await extractWallpaperPalette(base);
      handleUpdateSettings({ adaptivePalette: pal, adaptiveBase: base, theme: 'adaptive' });
    } catch (err) {
      setSyncFeedback(String(err));
    } finally {
      setAdaptiveBusy(false);
    }
  };

  const handleCycleTheme = () => {
    const idx = THEME_CYCLE.indexOf(state.settings.theme);
    const next = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    if (next === 'adaptive' && !state.settings.adaptivePalette) {
      void handleRefreshAdaptivePalette(state.settings.adaptiveBase);
    } else {
      handleUpdateSettings({ theme: next });
    }
  };

  const handleChangeWindowMode = (mode: WindowMode) => {
    handleUpdateSettings({ windowMode: mode });
    void setWindowMode(mode);
  };

  const handleToggleAutostart = async (enabled: boolean) => {
    setAutostartBusy(true);
    try {
      const actual = await setAutostartEnabled(enabled);
      setAutostartState(actual);
    } catch {
      // Keep existing state
    } finally {
      setAutostartBusy(false);
    }
  };

  const handleSyncObsidian = async () => {
    setObsidianSyncBusy(true);
    setSyncFeedback(null);
    try {
      const res = await syncObsidian(state);
      if (res.state) {
        skipNextSaveRef.current = true;
        setState(res.state);
      }
      setSyncFeedback(res.message);
    } catch (err) {
      setSyncFeedback(String(err));
    } finally {
      setObsidianSyncBusy(false);
    }
  };

  const handleCheckReleases = useCallback(async () => {
    setReleaseBusy(true);
    setReleaseError(null);
    try {
      const res = await checkGithubReleases(githubToken);
      setReleaseInfo(res);
    } catch (err) {
      setReleaseError(String(err));
    } finally {
      setReleaseBusy(false);
    }
  }, [githubToken]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      if (overrides.settingsTab === 'updates') {
        void handleCheckReleases();
      }
      return;
    }
    const timer = window.setTimeout(() => {
      void checkGithubReleases()
        .then((res) => setReleaseInfo(res))
        .catch(() => {});
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [overrides.settingsTab, handleCheckReleases]);

  const handleInstallRelease = useCallback(
    async (release: GitHubReleaseInfo) => {
      if (!release.installerAsset) return;
      setInstallingTag(release.tagName);
      setReleaseError(null);
      setInstallStatus(null);
      try {
        const res = await installGithubRelease({
          tagName: release.tagName,
          assetName: release.installerAsset.name,
          downloadUrl: release.installerAsset.downloadUrl,
          apiUrl: release.installerAsset.apiUrl,
          githubToken,
        });
        setInstallStatus(res.message);
      } catch (err) {
        setReleaseError(String(err));
        setInstallingTag(null);
      }
    },
    [githubToken]
  );

  const handleOpenExternalUrl = useCallback((url: string) => {
    void openExternalUrl(url).catch(() => {});
  }, []);

  const handleSyncCalendar = async () => {
    setCalendarSyncBusy(true);
    setSyncFeedback(null);
    try {
      const res = await syncCalendar(state);
      if (res.state) {
        skipNextSaveRef.current = true;
        setState(res.state);
      }
      setSyncFeedback(res.message);
    } catch (err) {
      setSyncFeedback(String(err));
    } finally {
      setCalendarSyncBusy(false);
    }
  };

  const handleSnoozeReminder = (minutes: number) => {
    if (!reminderTask) return;
    handleUpdateTask(reminderTask.id, {
      reminderAt: Date.now() + minutes * 60 * 1000,
      reminderFired: false,
    });
    setActiveReminderTaskId(null);
  };

  const handleDismissReminder = () => {
    if (!reminderTask) return;
    handleUpdateTask(reminderTask.id, { reminderFired: true });
    setActiveReminderTaskId(null);
  };

  const handleCloseWindow = () => {
    if (state.settings.closeToTray) {
      void hideWindow();
    } else {
      void quitApp();
    }
  };

  const handleToggleHideTaskbarInWidget = useCallback(
    (enabled: boolean) => {
      handleUpdateSettings({ hideTaskbarInWidget: enabled });
      void setHideTaskbarInWidget(enabled, state.settings.windowMode);
    },
    [state.settings.windowMode]
  );

  const handleShellMouseEnter = () => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (!isHovered) setIsHovered(true);
  };

  const handleShellMouseLeave = () => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
    }
    leaveTimerRef.current = window.setTimeout(() => {
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement &&
        active.classList.contains('composer-input') &&
        active.value.trim() === ''
      ) {
        active.blur();
        setIsTextInputFocused(false);
      }
      setIsHovered(false);
      leaveTimerRef.current = null;
    }, 150);
  };

  const handleToggleStickyFromBar = () => {
    const cur = state.settings.widgetChromeMode;
    if (cur === 'always') {
      handleUpdateSettings({ widgetChromeMode: 'auto_hide' });
      setManualChromeHidden(false);
    } else if (cur === 'auto_hide') {
      handleUpdateSettings({ widgetChromeMode: 'manual' });
      setManualChromeHidden(true);
    } else {
      handleUpdateSettings({ widgetChromeMode: 'always' });
      setManualChromeHidden(false);
    }
  };

  const handleCornerToggleChrome = () => {
    if (state.settings.widgetChromeMode === 'manual') {
      setManualChromeHidden((prev) => !prev);
    } else {
      handleUpdateSettings({ widgetChromeMode: 'manual' });
      setManualChromeHidden(!chromeCollapsed);
    }
  };

  const activeListName = isAllListsView
    ? copy.lists.allListsLabel
    : (state.lists.find((l) => l.id === state.activeListId)?.name ?? copy.appName);

  const chromeCollapsed =
    !isExpanded &&
    !settingsOpen &&
    !glassTestOpen &&
    !reminderTask &&
    ((state.settings.widgetChromeMode === 'auto_hide' && !isHovered && !isTextInputFocused) ||
      (state.settings.widgetChromeMode === 'manual' && manualChromeHidden));

  return (
    <div
      ref={shellRef}
      className={`widget-shell ${isExpanded ? 'is-expanded' : 'is-widget'} ${chromeCollapsed ? 'is-sticky-collapsed' : ''}`}
      onMouseEnter={handleShellMouseEnter}
      onMouseMove={handleShellMouseEnter}
      onMouseLeave={handleShellMouseLeave}
      onFocusCapture={(e) => {
        if (isTextEditingElement(e.target as Element | null)) {
          setIsTextInputFocused(true);
        }
      }}
      onBlurCapture={(e) => {
        const next = e.relatedTarget as Element | null;
        if (!next || !e.currentTarget.contains(next) || !isTextEditingElement(next)) {
          setIsTextInputFocused(false);
        }
      }}
    >
      <div className={`chrome-fold chrome-fold-top ${chromeCollapsed ? 'is-collapsed' : ''}`}>
        <div className="chrome-fold-inner">
          <TitleBar
            copy={copy}
            alwaysOnTop={state.settings.alwaysOnTop}
            closeToTray={state.settings.closeToTray}
            windowMode={state.settings.windowMode}
            widgetChromeMode={state.settings.widgetChromeMode}
            showProgressOverview={state.settings.modules.showProgressOverview}
            showAiBadges={state.settings.modules.showAiBadges}
            listPercent={summary.percent}
            isAllListsView={isAllListsView}
            overdueCount={summary.overdueCount}
            aiCount={summary.aiCount}
            updateAvailable={Boolean(releaseInfo?.updateAvailable)}
            onTogglePin={() => {
              const next = !state.settings.alwaysOnTop;
              handleUpdateSettings({ alwaysOnTop: next });
              void setAlwaysOnTop(next);
            }}
            onToggleSticky={handleToggleStickyFromBar}
            onToggleWindowMode={() =>
              handleChangeWindowMode(isExpanded ? 'widget' : 'expanded')
            }
            onCycleTheme={handleCycleTheme}
            onOpenSettings={() => {
              setGlassTestOpen(false);
              setSettingsTab(releaseInfo?.updateAvailable ? 'updates' : 'general');
              setSettingsOpen(true);
            }}
            onMinimize={() => void minimizeWindow()}
            onClose={handleCloseWindow}
          />

          <ListTabs
            copy={copy}
            lists={state.lists}
            tasks={state.tasks}
            activeListId={state.activeListId}
            onSelectList={handleSelectList}
            onCreateList={handleCreateList}
            onDeleteList={handleDeleteList}
          />
        </div>
      </div>

      {reminderTask && (
        <div className="reminder-alert-banner">
          <div className="reminder-alert-info">
            <span className="reminder-alert-icon">
              <BellIcon size={13} />
            </span>
            <div className="reminder-alert-copy">
              <span className="reminder-alert-label">{copy.reminder.bannerTitle}</span>
              <span className="reminder-alert-title">{reminderTask.title}</span>
            </div>
          </div>
          <div className="reminder-alert-actions">
            <button type="button" className="btn-xs-ghost" onClick={() => handleSnoozeReminder(15)}>
              {copy.reminder.snooze15}
            </button>
            <button type="button" className="btn-xs-ghost" onClick={() => handleSnoozeReminder(60)}>
              {copy.reminder.snooze60}
            </button>
            <button
              type="button"
              className="btn-xs-primary"
              onClick={() => handleToggleComplete(reminderTask.id)}
            >
              {copy.reminder.completeNow}
            </button>
            <button type="button" className="btn-xs-ghost" onClick={handleDismissReminder}>
              {copy.reminder.dismiss}
            </button>
          </div>
        </div>
      )}

      <div className={`workspace-body ${isExpanded ? 'two-column' : 'single-column'}`}>
        <div className="workspace-list-pane">
          {!isExpanded && chromeCollapsed && (
            <div
              className="sticky-corner-strip"
              data-tauri-drag-region
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement).closest('button')) return;
                void startWindowDrag();
              }}
            >
              <span className="sticky-strip-label" data-tauri-drag-region>
                <span className="sticky-strip-dot" />
                <span>{activeListName}</span>
              </span>
              <button
                type="button"
                className="sticky-corner-btn"
                onClick={handleCornerToggleChrome}
                title={copy.header.stickyCornerShow}
                aria-label={copy.header.stickyCornerShow}
              >
                <StickyIcon size={12} />
              </button>
            </div>
          )}

          <div className={`chrome-fold chrome-fold-controls ${chromeCollapsed ? 'is-collapsed' : ''}`}>
            <div className="chrome-fold-inner">
              {state.settings.modules.showFocusBanner && focusTask && (
                <div
                  className="focus-banner"
                  onClick={() => {
                    if (!isAllListsView && focusTask.listId !== state.activeListId) {
                      setState((prev) => ({ ...prev, activeListId: focusTask.listId }));
                    }
                    setSelectedTaskId(focusTask.id);
                  }}
                >
                  <div className="focus-banner-top">
                    <span className="focus-badge">
                      <StarIcon size={11} />
                      <span>{copy.focus.label}</span>
                    </span>
                    <span className="focus-pct">{computeTaskProgress(focusTask)}%</span>
                  </div>
                  <div className="focus-title">{focusTask.title}</div>
                  {focusTask.nextStep && (
                    <div className="focus-next">
                      {copy.focus.nextStepPrefix}: {focusTask.nextStep}
                    </div>
                  )}
                </div>
              )}

              <form className="task-composer-wrap" onSubmit={handleAddTask}>
                <div className="task-composer">
                  <input
                    type="text"
                    className="composer-input"
                    placeholder={copy.composer.placeholder}
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                  />
                  {isAllListsView && state.lists.length > 1 && (
                    <select
                      className="composer-list-select"
                      value={resolvedComposerListId}
                      onChange={(e) => setComposerListId(e.target.value)}
                      aria-label={copy.composer.listLabel}
                      title={copy.composer.listLabel}
                    >
                      {state.lists.map((lst) => (
                        <option key={lst.id} value={lst.id}>
                          {lst.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {state.settings.modules.showQuickMetaBar && (
                    <button
                      type="button"
                      className={`composer-meta-toggle ${showComposerMeta ? 'is-open' : ''}`}
                      onClick={() => setShowComposerMeta((p) => !p)}
                      title={copy.composer.optionsToggle}
                      aria-label={copy.composer.optionsToggle}
                    >
                      <SlidersIcon size={13} />
                    </button>
                  )}
                  <button
                    type="submit"
                    className="composer-add-btn"
                    disabled={!newTaskTitle.trim()}
                  >
                    <PlusIcon size={14} />
                    <span>{copy.composer.addButton}</span>
                  </button>
                </div>

                {state.settings.modules.showQuickMetaBar && showComposerMeta && (
                  <div className="composer-meta-strip">
                    <select
                      className="detail-select"
                      value={newPriority}
                      onChange={(e) => setNewPriority(e.target.value as Priority)}
                      aria-label={copy.composer.priorityLabel}
                    >
                      <option value="low">{copy.priority.low}</option>
                      <option value="normal">{copy.priority.normal}</option>
                      <option value="high">{copy.priority.high}</option>
                      <option value="urgent">{copy.priority.urgent}</option>
                    </select>
                    <input
                      type="datetime-local"
                      className="detail-input"
                      value={toDatetimeLocalValue(newDue)}
                      onChange={(e) => setNewDue(fromDatetimeLocalValue(e.target.value))}
                      aria-label={copy.composer.dueLabel}
                    />
                    <select
                      className="detail-select"
                      value={newRecurrence}
                      onChange={(e) => setNewRecurrence(e.target.value as Recurrence)}
                      aria-label={copy.composer.recurrenceLabel}
                    >
                      <option value="none">{copy.recurrence.none}</option>
                      <option value="daily">{copy.recurrence.daily}</option>
                      <option value="weekly">{copy.recurrence.weekly}</option>
                      <option value="monthly">{copy.recurrence.monthly}</option>
                    </select>
                  </div>
                )}
              </form>

              <div className="filter-bar">
                <div className="segmented-ctrl">
                  <button
                    type="button"
                    className={`seg-btn ${filterTab === 'active' ? 'is-active' : ''}`}
                    onClick={() => setFilterTab('active')}
                  >
                    <span>{copy.tabs.active}</span>
                    <span className="seg-count">{summary.activeCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${filterTab === 'completed' ? 'is-active' : ''}`}
                    onClick={() => setFilterTab('completed')}
                  >
                    <span>{copy.tabs.completed}</span>
                    <span className="seg-count">{summary.completedCount}</span>
                  </button>
                </div>

                <div className="subfilter-group">
                  {filterTab === 'active' ? (
                    (['all', 'ai', 'due'] as SubFilter[]).map((sf) => (
                      <button
                        key={sf}
                        type="button"
                        className={`mini-filter-btn ${subFilter === sf ? 'is-active' : ''}`}
                        onClick={() => setSubFilter(sf)}
                      >
                        {sf === 'all'
                          ? copy.tabs.allSources
                          : sf === 'ai'
                            ? copy.tabs.aiOnly
                            : copy.tabs.dueOnly}
                      </button>
                    ))
                  ) : (
                    summary.completedCount > 0 && (
                      <button
                        type="button"
                        className="clear-completed-btn"
                        onClick={handleClearCompleted}
                      >
                        {copy.tabs.clearCompleted}
                      </button>
                    )
                  )}
                </div>
              </div>
            </div>
          </div>

          <main className="task-list-scroll">
            {visibleTasks.length === 0 ? (
              <div className="empty-state">
                <div className="empty-title">
                  {filterTab === 'active'
                    ? copy.task.emptyActiveTitle
                    : copy.task.emptyCompletedTitle}
                </div>
                <p className="empty-body">
                  {filterTab === 'active'
                    ? copy.task.emptyActiveBody
                    : copy.task.emptyCompletedBody}
                </p>
              </div>
            ) : (
              visibleTasks.map((task) => {
                const badgeList = isAllListsView ? (listById.get(task.listId) ?? null) : null;
                return (
                  <TaskItem
                    key={task.id}
                    copy={copy}
                    lang={state.settings.language}
                    task={task}
                    lists={state.lists}
                    listBadge={badgeList}
                    onSelectList={handleSelectList}
                    showAiBadges={state.settings.modules.showAiBadges}
                    isExpandedLayout={isExpanded}
                    isSelected={selectedTask?.id === task.id}
                    defaultExpanded={false}
                    onSelectTask={(id) => setSelectedTaskId(id)}
                    onToggleComplete={handleToggleComplete}
                    onUpdateProgress={handleUpdateProgress}
                    onUpdateTask={handleUpdateTask}
                    onDeleteTask={handleDeleteTask}
                    onAddSubtask={handleAddSubtask}
                    onToggleSubtask={handleToggleSubtask}
                    onCycleSubtaskStatus={handleCycleSubtaskStatus}
                    onDeleteSubtask={handleDeleteSubtask}
                    onAddLogEntry={handleAddLogEntry}
                  />
                );
              })
            )}
          </main>
        </div>

        {isExpanded && (
          <aside className="workspace-inspector-pane">
            {selectedTask ? (
              <TaskDetailsPanel
                copy={copy}
                lang={state.settings.language}
                task={selectedTask}
                lists={state.lists}
                onUpdateTask={handleUpdateTask}
                onAddSubtask={handleAddSubtask}
                onCycleSubtaskStatus={handleCycleSubtaskStatus}
                onToggleSubtask={handleToggleSubtask}
                onDeleteSubtask={handleDeleteSubtask}
                onAddLogEntry={handleAddLogEntry}
                onDeleteTask={handleDeleteTask}
              />
            ) : (
              <div className="empty-state">
                <div className="empty-title">{copy.task.inspectorEmptyTitle}</div>
                <p className="empty-body">{copy.task.inspectorEmptyBody}</p>
              </div>
            )}
          </aside>
        )}
      </div>

      <div className={`chrome-fold chrome-fold-bottom ${chromeCollapsed ? 'is-collapsed' : ''}`}>
        <div className="chrome-fold-inner">
          <footer className="status-footer">
            <div className="footer-stats">
              <span>
                {summary.activeCount} {copy.footer.activeCountSuffix}
              </span>
              <span className="footer-sep">·</span>
              <span>
                {summary.completedCount} {copy.footer.completedCountSuffix}
              </span>
            </div>
            <div className="footer-right">
              {!isExpanded && (
                <button
                  type="button"
                  className={`lang-chip ${state.settings.widgetChromeMode !== 'always' ? 'is-active-chip' : ''}`}
                  onClick={handleCornerToggleChrome}
                  title={copy.header.stickyCornerHide}
                >
                  <StickyIcon size={11} />
                </button>
              )}
              <button
                type="button"
                className={`lang-chip version-chip ${releaseInfo?.updateAvailable ? 'is-update-ready' : ''}`}
                onClick={() => {
                  setGlassTestOpen(false);
                  setSettingsTab('updates');
                  setSettingsOpen(true);
                }}
                title={copy.settings.footerUpdateTooltip}
              >
                {releaseInfo?.updateAvailable && releaseInfo.latestVersion
                  ? `↑ v${releaseInfo.latestVersion}`
                  : `v${appVersion}`}
              </button>
              <button
                type="button"
                className="lang-chip"
                onClick={() =>
                  handleUpdateSettings({
                    language: state.settings.language === 'tr' ? 'en' : 'tr',
                  })
                }
                title={copy.settings.languageLabel}
              >
                {state.settings.language.toUpperCase()}
              </button>
              <span className="save-indicator">
                <span
                  className={`save-dot ${
                    saveStatus === 'saving'
                      ? 'is-saving'
                      : saveStatus === 'synced'
                        ? 'is-synced'
                        : ''
                  }`}
                />
                <span>
                  {saveStatus === 'saving'
                    ? copy.footer.saving
                    : saveStatus === 'synced'
                      ? copy.footer.syncedLive
                      : copy.footer.saved}
                </span>
              </span>
            </div>
          </footer>
        </div>
      </div>

      {glassTestOpen && (
        <div className="glass-test-dock">
          <div className="glass-test-head">
            <span className="glass-test-title">
              <DropletIcon size={12} />
              <span>{copy.settings.glassTestHint}</span>
            </span>
            <span className="glass-opacity-val">{state.settings.glassOpacity}%</span>
          </div>
          <input
            type="range"
            min={10}
            max={98}
            step={1}
            value={state.settings.glassOpacity}
            onChange={(e) => handleUpdateSettings({ glassOpacity: Number(e.target.value) })}
            className="glass-range-input"
            aria-label={copy.settings.glassOpacityLabel}
          />
          <div className="glass-slider-scale">
            <span>{copy.settings.glassOpacityMin}</span>
            <span>{copy.settings.glassOpacityMax}</span>
          </div>
          <div className="glass-test-actions">
            <div className="segmented-ctrl">
              {(['acrylic', 'mica', 'none'] as GlassBackdrop[]).map((bp) => (
                <button
                  key={bp}
                  type="button"
                  className={`seg-btn ${state.settings.glassBackdrop === bp ? 'is-active' : ''}`}
                  onClick={() => handleUpdateSettings({ glassBackdrop: bp })}
                >
                  {bp === 'acrylic'
                    ? copy.settings.glassBackdropAcrylic
                    : bp === 'mica'
                      ? copy.settings.glassBackdropMica
                      : copy.settings.glassBackdropNone}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn-xs-primary"
              onClick={() => {
                setGlassTestOpen(false);
                setSettingsOpen(true);
              }}
            >
              {copy.settings.glassTestExit}
            </button>
          </div>
        </div>
      )}

      {settingsOpen && (
        <SettingsModal
          copy={copy}
          settings={state.settings}
          initialTab={settingsTab}
          appVersion={appVersion}
          releaseInfo={releaseInfo}
          releaseBusy={releaseBusy}
          releaseError={releaseError}
          installingTag={installingTag}
          installStatus={installStatus}
          githubToken={githubToken}
          autostartEnabled={autostartEnabled}
          autostartBusy={autostartBusy}
          adaptiveBusy={adaptiveBusy}
          obsidianSyncBusy={obsidianSyncBusy}
          calendarSyncBusy={calendarSyncBusy}
          syncFeedback={syncFeedback}
          onClose={() => setSettingsOpen(false)}
          onUpdateSettings={handleUpdateSettings}
          onUpdateModules={handleUpdateModules}
          onUpdateIntegrations={handleUpdateIntegrations}
          onToggleAutostart={(val) => void handleToggleAutostart(val)}
          onToggleAlwaysOnTop={(val) => {
            handleUpdateSettings({ alwaysOnTop: val });
            void setAlwaysOnTop(val);
          }}
          onToggleHideTaskbarInWidget={handleToggleHideTaskbarInWidget}
          onEnterGlassTest={() => {
            setSettingsOpen(false);
            setGlassTestOpen(true);
          }}
          onChangeWindowMode={handleChangeWindowMode}
          onRefreshAdaptivePalette={(base) => void handleRefreshAdaptivePalette(base)}
          onSyncObsidian={() => void handleSyncObsidian()}
          onSyncCalendar={() => void handleSyncCalendar()}
          onChangeGithubToken={setGithubToken}
          onCheckReleases={() => void handleCheckReleases()}
          onInstallRelease={(rel) => void handleInstallRelease(rel)}
          onOpenExternalUrl={handleOpenExternalUrl}
          onQuitApp={() => void quitApp()}
        />
      )}
    </div>
  );
}
