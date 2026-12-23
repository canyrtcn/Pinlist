import { useEffect, useState } from 'react';
import type { SettingsTab } from '../api/tauri';
import { getIntegrationInfo } from '../api/tauri';
import type { Copy } from '../i18n/copy';
import type {
  AccentOverride,
  AdaptiveBase,
  AppSettings,
  CornerStyle,
  Density,
  GitHubReleaseInfo,
  GlassBackdrop,
  IntegrationInfo,
  IntegrationSettings,
  Language,
  ReleaseCheckResult,
  SurfaceStyle,
  ThemeMode,
  WidgetChromeMode,
  WidgetModules,
  WindowMode,
} from '../types/models';
import { playReminderChime } from '../utils/progress';
import {
  BellIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  DropletIcon,
  ExternalLinkIcon,
  RefreshIcon,
} from './Icons';

interface SettingsModalProps {
  copy: Copy;
  settings: AppSettings;
  initialTab?: SettingsTab;
  appVersion: string;
  releaseInfo: ReleaseCheckResult | null;
  releaseBusy: boolean;
  releaseError: string | null;
  installingTag: string | null;
  installStatus: string | null;
  githubToken: string;
  autostartEnabled: boolean;
  autostartBusy: boolean;
  adaptiveBusy: boolean;
  obsidianSyncBusy: boolean;
  calendarSyncBusy: boolean;
  syncFeedback: string | null;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateModules: (patch: Partial<WidgetModules>) => void;
  onUpdateIntegrations: (patch: Partial<IntegrationSettings>) => void;
  onToggleAutostart: (enabled: boolean) => void;
  onToggleAlwaysOnTop: (enabled: boolean) => void;
  onToggleHideTaskbarInWidget: (enabled: boolean) => void;
  onEnterGlassTest: () => void;
  onChangeWindowMode: (mode: WindowMode) => void;
  onRefreshAdaptivePalette: (base: AdaptiveBase) => void;
  onSyncObsidian: () => void;
  onSyncCalendar: () => void;
  onChangeGithubToken: (token: string) => void;
  onCheckReleases: () => void;
  onInstallRelease: (release: GitHubReleaseInfo) => void;
  onOpenExternalUrl: (url: string) => void;
  onQuitApp: () => void;
}

const THEME_SWATCHES: { id: ThemeMode; bg: string; surface: string; border?: string; accent: string; styleTag?: string }[] = [
  { id: 'adaptive', bg: 'linear-gradient(135deg, #1b1210, #2b1d17)', surface: '#261b16', accent: '#ff7426', styleTag: 'AUTO' },
  { id: 'ember', bg: '#0c0807', surface: '#17100d', accent: '#f95d16' },
  {
    id: 'liquid-glass',
    bg: 'linear-gradient(135deg, rgba(224,238,255,0.56), rgba(125,211,255,0.34) 48%, rgba(206,188,255,0.40))',
    surface: 'linear-gradient(180deg, rgba(255,255,255,0.72), rgba(255,255,255,0.28))',
    border: 'rgba(255,255,255,0.72)',
    accent: '#0a84ff',
    styleTag: 'GLASS',
  },
  { id: 'paper-note', bg: '#f6efde', surface: '#fffdf7', accent: '#c2590c', styleTag: 'PAPER' },
  { id: 'swiss-mono', bg: '#09090b', surface: '#18181b', accent: '#ff4500', styleTag: 'MONO' },
  { id: 'ceramic-frost', bg: '#eaf0f7', surface: '#ffffff', accent: '#2563eb', styleTag: 'FROST' },
  { id: 'dark', bg: '#0b0f17', surface: '#141c2b', accent: '#10b981' },
  { id: 'light', bg: '#f4f6f9', surface: '#ffffff', accent: '#059669' },
  { id: 'midnight', bg: '#070a14', surface: '#11182c', accent: '#38bdf8' },
];

const ACCENT_OPTIONS: { id: AccentOverride; swatch: string }[] = [
  { id: 'theme', swatch: 'linear-gradient(135deg, #f95d16, #38bdf8)' },
  { id: 'ember', swatch: '#f95d16' },
  { id: 'emerald', swatch: '#10b981' },
  { id: 'sky', swatch: '#38bdf8' },
  { id: 'violet', swatch: '#a78bfa' },
  { id: 'rose', swatch: '#fb7185' },
  { id: 'amber', swatch: '#f59e0b' },
];

type McpClient = 'hermes' | 'claude' | 'codex' | 'antigravity';

function buildMcpSnippet(client: McpClient, scriptPath: string): string {
  const norm = scriptPath.replace(/\\/g, '/');
  if (client === 'hermes') {
    return `mcp_servers:
  pinlist:
    command: python
    args: ["-X", "utf8", "-B", "${norm}"]
    enabled: true`;
  }
  if (client === 'codex') {
    return `[mcp_servers.pinlist]
command = "python"
args = ["-X", "utf8", "-B", "${norm}"]`;
  }
  return JSON.stringify(
    {
      mcpServers: {
        pinlist: {
          command: 'python',
          args: ['-X', 'utf8', '-B', norm],
        },
      },
    },
    null,
    2
  );
}

function Toggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (val: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle-switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-thumb" />
    </button>
  );
}

export function SettingsModal({
  copy,
  settings,
  initialTab = 'general',
  appVersion,
  releaseInfo,
  releaseBusy,
  releaseError,
  installingTag,
  installStatus,
  githubToken,
  autostartEnabled,
  autostartBusy,
  adaptiveBusy,
  obsidianSyncBusy,
  calendarSyncBusy,
  syncFeedback,
  onClose,
  onUpdateSettings,
  onUpdateModules,
  onUpdateIntegrations,
  onToggleAutostart,
  onToggleAlwaysOnTop,
  onToggleHideTaskbarInWidget,
  onEnterGlassTest,
  onChangeWindowMode,
  onRefreshAdaptivePalette,
  onSyncObsidian,
  onSyncCalendar,
  onChangeGithubToken,
  onCheckReleases,
  onInstallRelease,
  onOpenExternalUrl,
  onQuitApp,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [info, setInfo] = useState<IntegrationInfo | null>(null);
  const [mcpClient, setMcpClient] = useState<McpClient>('hermes');
  const [copied, setCopied] = useState(false);
  const [showTokenBox, setShowTokenBox] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void getIntegrationInfo().then(setInfo).catch(() => {});
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (tab === 'updates' && !releaseInfo && !releaseBusy) {
      onCheckReleases();
    }
  }, [tab, releaseInfo, releaseBusy, onCheckReleases]);

  const formatReleaseDate = (iso: string): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString(settings.language === 'tr' ? 'tr-TR' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const formatBytes = (bytes: number): string => {
    if (!bytes || bytes <= 0) return '';
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  };

  const themeLabel = (id: ThemeMode): string => {
    switch (id) {
      case 'ember':
        return copy.settings.themeEmber;
      case 'liquid-glass':
        return copy.settings.themeLiquidGlass;
      case 'paper-note':
        return copy.settings.themePaperNote;
      case 'swiss-mono':
        return copy.settings.themeSwissMono;
      case 'ceramic-frost':
        return copy.settings.themeCeramicFrost;
      case 'dark':
        return copy.settings.themeDark;
      case 'light':
        return copy.settings.themeLight;
      case 'midnight':
        return copy.settings.themeMidnight;
      case 'adaptive':
        return copy.settings.themeAdaptive;
    }
  };

  const snippet = buildMcpSnippet(
    mcpClient,
    info?.mcpScriptPath ?? '/path/to/pinlist/mcp/pinlist_mcp.py'
  );

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Fallback ignore
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">{copy.settings.title}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={copy.settings.close}
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="modal-tabs">
          {(['general', 'appearance', 'modules', 'integrations', 'updates'] as SettingsTab[]).map((t) => (
            <button
              key={t}
              type="button"
              className={`modal-tab-btn ${tab === t ? 'is-active' : ''}`}
              onClick={() => setTab(t)}
            >
              <span>
                {t === 'general'
                  ? copy.settings.tabGeneral
                  : t === 'appearance'
                    ? copy.settings.tabAppearance
                    : t === 'modules'
                      ? copy.settings.tabModules
                      : t === 'integrations'
                        ? copy.settings.tabIntegrations
                        : copy.settings.tabUpdates}
              </span>
              {t === 'updates' && releaseInfo?.updateAvailable && (
                <span className="tab-update-dot" aria-hidden="true" />
              )}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {tab === 'general' && (
            <>
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.languageLabel}</div>
                  <div className="setting-desc">{copy.settings.languageDesc}</div>
                </div>
                <div className="segmented-ctrl">
                  {(['tr', 'en'] as Language[]).map((lng) => (
                    <button
                      key={lng}
                      type="button"
                      className={`seg-btn ${settings.language === lng ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ language: lng })}
                    >
                      {lng === 'tr' ? copy.settings.turkish : copy.settings.english}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-divider" />

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.windowModeLabel}</div>
                  <div className="setting-desc">{copy.settings.windowModeDesc}</div>
                </div>
                <div className="segmented-ctrl">
                  <button
                    type="button"
                    className={`seg-btn ${settings.windowMode === 'widget' ? 'is-active' : ''}`}
                    onClick={() => onChangeWindowMode('widget')}
                  >
                    {copy.settings.modeWidget}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${settings.windowMode === 'expanded' ? 'is-active' : ''}`}
                    onClick={() => onChangeWindowMode('expanded')}
                  >
                    {copy.settings.modeExpanded}
                  </button>
                </div>
              </div>

              <div className="setting-divider" />

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.autostartLabel}</div>
                  <div className="setting-desc">{copy.settings.autostartDesc}</div>
                </div>
                <Toggle
                  checked={autostartEnabled}
                  disabled={autostartBusy}
                  label={copy.settings.autostartLabel}
                  onChange={onToggleAutostart}
                />
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.alwaysOnTopLabel}</div>
                  <div className="setting-desc">{copy.settings.alwaysOnTopDesc}</div>
                </div>
                <Toggle
                  checked={settings.alwaysOnTop}
                  label={copy.settings.alwaysOnTopLabel}
                  onChange={onToggleAlwaysOnTop}
                />
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.closeToTrayLabel}</div>
                  <div className="setting-desc">{copy.settings.closeToTrayDesc}</div>
                </div>
                <Toggle
                  checked={settings.closeToTray}
                  label={copy.settings.closeToTrayLabel}
                  onChange={(val) => onUpdateSettings({ closeToTray: val })}
                />
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.hideTaskbarLabel}</div>
                  <div className="setting-desc">{copy.settings.hideTaskbarDesc}</div>
                </div>
                <Toggle
                  checked={settings.hideTaskbarInWidget}
                  label={copy.settings.hideTaskbarLabel}
                  onChange={onToggleHideTaskbarInWidget}
                />
              </div>

              <div className="setting-divider" />

              <div className="setting-block">
                <div className="setting-label">{copy.settings.chromeModeLabel}</div>
                <div className="setting-desc">{copy.settings.chromeModeDesc}</div>
                <div className="segmented-ctrl">
                  {(['always', 'auto_hide', 'manual'] as WidgetChromeMode[]).map((cm) => (
                    <button
                      key={cm}
                      type="button"
                      className={`seg-btn ${settings.widgetChromeMode === cm ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ widgetChromeMode: cm })}
                    >
                      {cm === 'always'
                        ? copy.settings.chromeModeAlways
                        : cm === 'auto_hide'
                          ? copy.settings.chromeModeAuto
                          : copy.settings.chromeModeManual}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'appearance' && (
            <>
              <div className="setting-block">
                <div className="setting-label">{copy.settings.themePresetLabel}</div>
                <div className="setting-desc">{copy.settings.themePresetDesc}</div>
                <div className="theme-grid">
                  {THEME_SWATCHES.map((th) => (
                    <button
                      key={th.id}
                      type="button"
                      className={`theme-card ${settings.theme === th.id ? 'is-picked' : ''}`}
                      onClick={() => {
                        const patch: Partial<AppSettings> = { theme: th.id };
                        if (th.id === 'liquid-glass') {
                          patch.glassEnabled = true;
                          if (!settings.glassEnabled) patch.glassOpacity = 42;
                          if (settings.glassBackdrop === 'none') patch.glassBackdrop = 'acrylic';
                        }
                        onUpdateSettings(patch);
                        if (th.id === 'adaptive' && !settings.adaptivePalette) {
                          onRefreshAdaptivePalette(settings.adaptiveBase);
                        }
                      }}
                    >
                      <span
                        className={`theme-swatch-box ${th.id === 'liquid-glass' ? 'is-liquid-glass-swatch' : ''}`}
                        style={{ background: th.bg, borderColor: th.border ?? th.surface }}
                      >
                        <span className="theme-swatch-card" style={{ background: th.surface }} />
                        <span className="theme-swatch-dot" style={{ background: th.accent }} />
                      </span>
                      <span className="theme-card-name">{themeLabel(th.id)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="adaptive-box glass-settings-box">
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-label">{copy.settings.glassEnableLabel}</div>
                    <div className="setting-desc">{copy.settings.glassEnableDesc}</div>
                  </div>
                  <Toggle
                    checked={settings.theme === 'liquid-glass' || settings.glassEnabled}
                    label={copy.settings.glassEnableLabel}
                    onChange={(val) => {
                      if (!val && settings.theme === 'liquid-glass') {
                        onUpdateSettings({ glassEnabled: false, theme: 'adaptive' });
                      } else {
                        onUpdateSettings({ glassEnabled: val });
                      }
                    }}
                  />
                </div>

                {(settings.theme === 'liquid-glass' || settings.glassEnabled) && (
                  <>
                    <div className="setting-row">
                      <span className="setting-label">{copy.settings.glassBackdropLabel}</span>
                      <div className="segmented-ctrl">
                        {(['acrylic', 'mica', 'none'] as GlassBackdrop[]).map((bp) => (
                          <button
                            key={bp}
                            type="button"
                            className={`seg-btn ${settings.glassBackdrop === bp ? 'is-active' : ''}`}
                            onClick={() => onUpdateSettings({ glassBackdrop: bp })}
                          >
                            {bp === 'acrylic'
                              ? copy.settings.glassBackdropAcrylic
                              : bp === 'mica'
                                ? copy.settings.glassBackdropMica
                                : copy.settings.glassBackdropNone}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="glass-slider-row">
                      <div className="glass-slider-head">
                        <span className="setting-label">{copy.settings.glassOpacityLabel}</span>
                        <span className="glass-opacity-val">{settings.glassOpacity}%</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={98}
                        step={1}
                        value={settings.glassOpacity}
                        onChange={(e) =>
                          onUpdateSettings({ glassOpacity: Number(e.target.value) })
                        }
                        className="glass-range-input"
                        aria-label={copy.settings.glassOpacityLabel}
                      />
                      <div className="glass-slider-scale">
                        <span>{copy.settings.glassOpacityMin}</span>
                        <span>{copy.settings.glassOpacityMax}</span>
                      </div>
                    </div>

                    <div className="adaptive-actions">
                      <button
                        type="button"
                        className="btn-xs-primary"
                        onClick={onEnterGlassTest}
                      >
                        <DropletIcon size={12} />
                        <span>{copy.settings.glassTestButton}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>

              {settings.theme === 'adaptive' && (
                <div className="adaptive-box">
                  <div className="setting-row">
                    <span className="setting-label">{copy.settings.adaptiveBaseLabel}</span>
                    <div className="segmented-ctrl">
                      {(['dark', 'light'] as AdaptiveBase[]).map((b) => (
                        <button
                          key={b}
                          type="button"
                          className={`seg-btn ${settings.adaptiveBase === b ? 'is-active' : ''}`}
                          onClick={() => {
                            onUpdateSettings({ adaptiveBase: b });
                            onRefreshAdaptivePalette(b);
                          }}
                        >
                          {b === 'dark' ? copy.settings.themeDark : copy.settings.themeLight}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="adaptive-actions">
                    <button
                      type="button"
                      className="btn-xs-primary"
                      disabled={adaptiveBusy}
                      onClick={() => onRefreshAdaptivePalette(settings.adaptiveBase)}
                    >
                      <RefreshIcon size={12} />
                      <span>
                        {adaptiveBusy
                          ? copy.settings.adaptiveExtracting
                          : copy.settings.adaptiveRefresh}
                      </span>
                    </button>
                    {settings.adaptivePalette?.wallpaperPath && (
                      <span className="mono-hint" title={settings.adaptivePalette.wallpaperPath}>
                        {settings.adaptivePalette.wallpaperPath.split(/[\/]/).pop()}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="setting-divider" />

              <div className="setting-row">
                <div className="setting-label">{copy.settings.accentLabel}</div>
                <div className="accent-dot-row">
                  {ACCENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`accent-dot-btn ${settings.accentOverride === opt.id ? 'is-picked' : ''}`}
                      style={{ background: opt.swatch }}
                      title={opt.id === 'theme' ? copy.settings.accentTheme : opt.id}
                      onClick={() => onUpdateSettings({ accentOverride: opt.id })}
                    />
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">{copy.settings.densityLabel}</div>
                <div className="segmented-ctrl">
                  {(['compact', 'comfortable', 'spacious'] as Density[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`seg-btn ${settings.density === d ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ density: d })}
                    >
                      {d === 'compact'
                        ? copy.settings.densityCompact
                        : d === 'comfortable'
                          ? copy.settings.densityComfortable
                          : copy.settings.densitySpacious}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">{copy.settings.surfaceLabel}</div>
                <div className="segmented-ctrl">
                  {(['flat', 'soft', 'glass'] as SurfaceStyle[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`seg-btn ${settings.surfaceStyle === s ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ surfaceStyle: s })}
                    >
                      {s === 'flat'
                        ? copy.settings.surfaceFlat
                        : s === 'soft'
                          ? copy.settings.surfaceSoft
                          : copy.settings.surfaceGlass}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">{copy.settings.cornerLabel}</div>
                <div className="segmented-ctrl">
                  {(['sharp', 'rounded', 'pill'] as CornerStyle[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`seg-btn ${settings.cornerStyle === c ? 'is-active' : ''}`}
                      onClick={() => onUpdateSettings({ cornerStyle: c })}
                    >
                      {c === 'sharp'
                        ? copy.settings.cornerSharp
                        : c === 'rounded'
                          ? copy.settings.cornerRounded
                          : copy.settings.cornerPill}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'modules' && (
            <>
              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.modFocusLabel}</div>
                  <div className="setting-desc">{copy.settings.modFocusDesc}</div>
                </div>
                <Toggle
                  checked={settings.modules.showFocusBanner}
                  label={copy.settings.modFocusLabel}
                  onChange={(v) => onUpdateModules({ showFocusBanner: v })}
                />
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.modOverviewLabel}</div>
                  <div className="setting-desc">{copy.settings.modOverviewDesc}</div>
                </div>
                <Toggle
                  checked={settings.modules.showProgressOverview}
                  label={copy.settings.modOverviewLabel}
                  onChange={(v) => onUpdateModules({ showProgressOverview: v })}
                />
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.modQuickMetaLabel}</div>
                  <div className="setting-desc">{copy.settings.modQuickMetaDesc}</div>
                </div>
                <Toggle
                  checked={settings.modules.showQuickMetaBar}
                  label={copy.settings.modQuickMetaLabel}
                  onChange={(v) => onUpdateModules({ showQuickMetaBar: v })}
                />
              </div>

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.modAiBadgesLabel}</div>
                  <div className="setting-desc">{copy.settings.modAiBadgesDesc}</div>
                </div>
                <Toggle
                  checked={settings.modules.showAiBadges}
                  label={copy.settings.modAiBadgesLabel}
                  onChange={(v) => onUpdateModules({ showAiBadges: v })}
                />
              </div>

              <div className="setting-divider" />

              <div className="setting-row">
                <div className="setting-copy">
                  <div className="setting-label">{copy.settings.modSoundLabel}</div>
                  <div className="setting-desc">{copy.settings.modSoundDesc}</div>
                </div>
                <div className="inline-actions">
                  <button
                    type="button"
                    className="btn-xs-ghost"
                    onClick={() => playReminderChime()}
                  >
                    <BellIcon size={11} />
                    <span>{copy.settings.testSoundButton}</span>
                  </button>
                  <Toggle
                    checked={settings.modules.showSoundAlerts}
                    label={copy.settings.modSoundLabel}
                    onChange={(v) => onUpdateModules({ showSoundAlerts: v })}
                  />
                </div>
              </div>
            </>
          )}

          {tab === 'integrations' && (
            <>
              <div className="integration-card">
                <div className="integration-title">{copy.settings.aiSectionTitle}</div>
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-label">{copy.settings.aiEnabledLabel}</div>
                    <div className="setting-desc">{copy.settings.aiEnabledDesc}</div>
                  </div>
                  <Toggle
                    checked={settings.integrations.aiEnabled}
                    label={copy.settings.aiEnabledLabel}
                    onChange={(v) => onUpdateIntegrations({ aiEnabled: v })}
                  />
                </div>
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-label">{copy.settings.aiIgnoreCronLabel}</div>
                    <div className="setting-desc">{copy.settings.aiIgnoreCronDesc}</div>
                  </div>
                  <Toggle
                    checked={settings.integrations.aiIgnoreCron}
                    label={copy.settings.aiIgnoreCronLabel}
                    onChange={(v) => onUpdateIntegrations({ aiIgnoreCron: v })}
                  />
                </div>
                <label className="detail-field">
                  <span className="detail-label">{copy.settings.aiListNameLabel}</span>
                  <input
                    type="text"
                    className="detail-input"
                    value={settings.integrations.aiDefaultListName}
                    onChange={(e) =>
                      onUpdateIntegrations({ aiDefaultListName: e.target.value })
                    }
                  />
                </label>

                <div className="mcp-snippet-box">
                  <div className="mcp-snippet-header">
                    <div className="segmented-ctrl">
                      {(['hermes', 'claude', 'codex', 'antigravity'] as McpClient[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`seg-btn ${mcpClient === c ? 'is-active' : ''}`}
                          onClick={() => setMcpClient(c)}
                        >
                          {c === 'claude' ? 'Claude' : c === 'codex' ? 'Codex' : c === 'antigravity' ? 'AGY' : 'Hermes'}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn-xs-ghost"
                      onClick={() => void handleCopySnippet()}
                    >
                      <CopyIcon size={11} />
                      <span>{copied ? copy.settings.copied : copy.settings.copySnippet}</span>
                    </button>
                  </div>
                  <pre className="mcp-code">{snippet}</pre>
                </div>
              </div>

              <div className="integration-card">
                <div className="integration-title">{copy.settings.obsidianSectionTitle}</div>
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-label">{copy.settings.obsidianEnabledLabel}</div>
                    <div className="setting-desc">{copy.settings.obsidianEnabledDesc}</div>
                  </div>
                  <Toggle
                    checked={settings.integrations.obsidianEnabled}
                    label={copy.settings.obsidianEnabledLabel}
                    onChange={(v) => onUpdateIntegrations({ obsidianEnabled: v })}
                  />
                </div>
                <label className="detail-field">
                  <span className="detail-label">{copy.settings.obsidianPathLabel}</span>
                  <input
                    type="text"
                    className="detail-input"
                    placeholder={copy.settings.obsidianPathPlaceholder}
                    value={settings.integrations.obsidianVaultPath}
                    onChange={(e) =>
                      onUpdateIntegrations({ obsidianVaultPath: e.target.value })
                    }
                  />
                </label>
                <div className="integration-actions">
                  <button
                    type="button"
                    className="btn-xs-primary"
                    disabled={obsidianSyncBusy || !settings.integrations.obsidianVaultPath.trim()}
                    onClick={onSyncObsidian}
                  >
                    <RefreshIcon size={11} />
                    <span>
                      {obsidianSyncBusy
                        ? copy.settings.syncingButton
                        : copy.settings.syncNowButton}
                    </span>
                  </button>
                </div>
              </div>

              <div className="integration-card">
                <div className="integration-title">{copy.settings.calendarSectionTitle}</div>
                <div className="setting-row">
                  <div className="setting-copy">
                    <div className="setting-label">{copy.settings.gcalEnabledLabel}</div>
                    <div className="setting-desc">{copy.settings.gcalEnabledDesc}</div>
                  </div>
                  <Toggle
                    checked={settings.integrations.googleCalendarEnabled}
                    label={copy.settings.gcalEnabledLabel}
                    onChange={(v) => onUpdateIntegrations({ googleCalendarEnabled: v })}
                  />
                </div>
                <label className="detail-field">
                  <span className="detail-label">{copy.settings.gcalTokenLabel}</span>
                  <div className="inline-input-row">
                    <input
                      type="text"
                      className="detail-input"
                      placeholder={copy.settings.gcalTokenPlaceholder}
                      value={settings.integrations.googleTokenPath}
                      onChange={(e) =>
                        onUpdateIntegrations({ googleTokenPath: e.target.value })
                      }
                    />
                    {info?.detectedGoogleToken && (
                      <button
                        type="button"
                        className="btn-xs-ghost"
                        onClick={() =>
                          onUpdateIntegrations({
                            googleTokenPath: info.detectedGoogleToken ?? '',
                            googleCalendarEnabled: true,
                          })
                        }
                      >
                        {copy.settings.useDetectedButton}
                      </button>
                    )}
                  </div>
                </label>
                <div className="detail-grid">
                  <label className="detail-field">
                    <span className="detail-label">{copy.settings.gcalIdLabel}</span>
                    <input
                      type="text"
                      className="detail-input"
                      value={settings.integrations.googleCalendarId}
                      onChange={(e) =>
                        onUpdateIntegrations({ googleCalendarId: e.target.value })
                      }
                    />
                  </label>
                  <label className="detail-field">
                    <span className="detail-label">{copy.settings.icsUrlLabel}</span>
                    <input
                      type="text"
                      className="detail-input"
                      placeholder={copy.settings.icsUrlPlaceholder}
                      value={settings.integrations.icsFeedUrl}
                      onChange={(e) => onUpdateIntegrations({ icsFeedUrl: e.target.value })}
                    />
                  </label>
                </div>
                <div className="integration-actions">
                  <button
                    type="button"
                    className="btn-xs-primary"
                    disabled={calendarSyncBusy}
                    onClick={onSyncCalendar}
                  >
                    <RefreshIcon size={11} />
                    <span>
                      {calendarSyncBusy
                        ? copy.settings.syncingButton
                        : copy.settings.syncNowButton}
                    </span>
                  </button>
                </div>
              </div>

              {syncFeedback && <div className="sync-feedback-banner">{syncFeedback}</div>}
            </>
          )}

          {tab === 'updates' && (
            <>
              <div className="integration-card updates-summary-card">
                <div className="updates-head-row">
                  <div className="setting-copy">
                    <div className="integration-title">{copy.settings.updatesTitle}</div>
                    <div className="setting-desc">{copy.settings.updatesDesc}</div>
                  </div>
                  <button
                    type="button"
                    className="btn-xs-primary"
                    disabled={releaseBusy || installingTag !== null}
                    onClick={onCheckReleases}
                  >
                    <RefreshIcon size={11} />
                    <span>
                      {releaseBusy
                        ? copy.settings.checkingUpdatesButton
                        : copy.settings.checkUpdatesButton}
                    </span>
                  </button>
                </div>

                <div className="updates-meta-strip">
                  <span className="updates-ver-pill">
                    {copy.settings.currentVersionLabel}: <strong>v{appVersion}</strong>
                  </span>
                  {releaseInfo && (
                    <span
                      className={`updates-status-pill ${
                        releaseInfo.updateAvailable ? 'is-available' : 'is-current'
                      }`}
                    >
                      {releaseInfo.updateAvailable
                        ? `${copy.settings.updateAvailableBadge} (v${releaseInfo.latestVersion})`
                        : copy.settings.upToDateBadge}
                    </span>
                  )}
                </div>

                <div className="updates-token-toggle-row">
                  <button
                    type="button"
                    className="btn-xs-ghost"
                    onClick={() => setShowTokenBox((prev) => !prev)}
                  >
                    {copy.settings.updatesTokenToggle}
                  </button>
                  <span className="mono-hint">canyrtcn/Pinlist</span>
                </div>

                {showTokenBox && (
                  <label className="detail-field">
                    <span className="setting-desc">{copy.settings.updatesTokenDesc}</span>
                    <input
                      type="password"
                      className="detail-input"
                      placeholder={copy.settings.updatesTokenPlaceholder}
                      value={githubToken}
                      onChange={(e) => onChangeGithubToken(e.target.value)}
                    />
                  </label>
                )}
              </div>

              {releaseError && (
                <div className="sync-feedback-banner is-error">{releaseError}</div>
              )}

              {installStatus && (
                <div className="sync-feedback-banner">{installStatus}</div>
              )}

              <div className="release-list">
                {releaseInfo && releaseInfo.releases.length === 0 && !releaseBusy && (
                  <div className="setting-desc">{copy.settings.noReleasesFound}</div>
                )}

                {releaseInfo?.releases.map((rel, idx) => {
                  const isInstallingThis = installingTag === rel.tagName;
                  const hasInstaller = Boolean(rel.installerAsset);
                  const isLatest = idx === 0 && !rel.prerelease;
                  const noteLines = rel.body
                    .split(/\r?\n/)
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .slice(0, 4);

                  return (
                    <div
                      key={rel.tagName}
                      className={`release-card ${rel.isNewer ? 'is-newer' : ''} ${
                        rel.isCurrent ? 'is-current' : ''
                      }`}
                    >
                      <div className="release-card-top">
                        <div className="release-title-group">
                          <span className="release-tag">{rel.tagName}</span>
                          {isLatest && (
                            <span className="release-badge is-latest">
                              {copy.settings.latestBadge}
                            </span>
                          )}
                          {rel.isCurrent && (
                            <span className="release-badge is-installed">
                              {copy.settings.currentBadge}
                            </span>
                          )}
                          {rel.prerelease && (
                            <span className="release-badge is-pre">
                              {copy.settings.prereleaseBadge}
                            </span>
                          )}
                        </div>
                        <span className="release-date">
                          {formatReleaseDate(rel.publishedAt)}
                        </span>
                      </div>

                      {rel.name && rel.name !== rel.tagName && (
                        <div className="release-name">{rel.name}</div>
                      )}

                      {noteLines.length > 0 && (
                        <div className="release-notes">
                          {noteLines.map((line, lineIdx) => (
                            <div key={lineIdx} className="release-note-line">
                              {line.replace(/^[-*#\s]+/, '')}
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="release-card-actions">
                        {hasInstaller ? (
                          <button
                            type="button"
                            className={rel.isNewer ? 'btn-xs-primary' : 'btn-xs-ghost'}
                            disabled={installingTag !== null || releaseBusy}
                            onClick={() => onInstallRelease(rel)}
                          >
                            <DownloadIcon size={11} />
                            <span>
                              {isInstallingThis
                                ? copy.settings.installingButton
                                : rel.isNewer
                                  ? `${copy.settings.installUpdateButton} (${formatBytes(rel.installerAsset!.size)})`
                                  : `${copy.settings.reinstallButton} (${formatBytes(rel.installerAsset!.size)})`}
                            </span>
                          </button>
                        ) : (
                          <span className="setting-desc">{copy.settings.noInstallerAsset}</span>
                        )}

                        {rel.htmlUrl && (
                          <button
                            type="button"
                            className="btn-xs-ghost"
                            onClick={() => onOpenExternalUrl(rel.htmlUrl)}
                          >
                            <ExternalLinkIcon size={11} />
                            <span>{copy.settings.viewOnGithub}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-danger-ghost" onClick={onQuitApp}>
            {copy.settings.quitButton}
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            {copy.settings.close}
          </button>
        </div>
      </div>
    </div>
  );
}
