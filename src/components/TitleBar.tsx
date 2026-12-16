import { memo, type MouseEvent } from 'react';
import { startWindowDrag } from '../api/tauri';
import type { Copy } from '../i18n/copy';
import type { WidgetChromeMode, WindowMode } from '../types/models';
import {
  BrandMark,
  CloseIcon,
  CollapseIcon,
  ExpandIcon,
  MinimizeIcon,
  PaletteIcon,
  PinIcon,
  SettingsIcon,
  SparklesIcon,
  StickyIcon,
} from './Icons';

interface TitleBarProps {
  copy: Copy;
  alwaysOnTop: boolean;
  closeToTray: boolean;
  windowMode: WindowMode;
  widgetChromeMode: WidgetChromeMode;
  showProgressOverview: boolean;
  showAiBadges: boolean;
  listPercent: number;
  isAllListsView?: boolean;
  overdueCount: number;
  aiCount: number;
  updateAvailable?: boolean;
  onTogglePin: () => void;
  onToggleSticky: () => void;
  onToggleWindowMode: () => void;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
  onMinimize: () => void;
  onClose: () => void;
}

export const TitleBar = memo(function TitleBar({
  copy,
  alwaysOnTop,
  closeToTray,
  windowMode,
  widgetChromeMode,
  showProgressOverview,
  showAiBadges,
  listPercent,
  isAllListsView = false,
  overdueCount,
  aiCount,
  updateAvailable = false,
  onTogglePin,
  onToggleSticky,
  onToggleWindowMode,
  onCycleTheme,
  onOpenSettings,
  onMinimize,
  onClose,
}: TitleBarProps) {
  const handleMouseDown = (e: MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, textarea, a')) return;
    void startWindowDrag();
  };

  return (
    <header className="titlebar" data-tauri-drag-region onMouseDown={handleMouseDown}>
      <div className="titlebar-brand" data-tauri-drag-region>
        <span className="brand-icon" aria-hidden="true">
          <BrandMark size={18} />
        </span>
        <span className="brand-title">{copy.appName}</span>
        {showProgressOverview && (
          <span
            className="overall-pill"
            title={isAllListsView ? copy.header.allProgressTooltip : copy.header.listProgressTooltip}
          >
            <span className="overall-pill-dot" />
            <span>{listPercent}%</span>
          </span>
        )}
        {showProgressOverview && overdueCount > 0 && (
          <span
            className="meta-pill-danger"
            title={copy.header.overdueTooltip}
          >
            !{overdueCount}
          </span>
        )}
        {showAiBadges && aiCount > 0 && (
          <span
            className="meta-pill-ai"
            title={copy.header.aiActiveTooltip}
          >
            <SparklesIcon size={10} />
            <span>{aiCount}</span>
          </span>
        )}
      </div>

      <div className="titlebar-actions">
        <div className="action-group">
          <button
            type="button"
            className={`icon-btn ${alwaysOnTop ? 'is-pinned' : ''}`}
            onClick={onTogglePin}
            title={alwaysOnTop ? copy.header.pinTooltipOn : copy.header.pinTooltipOff}
            aria-label={alwaysOnTop ? copy.header.pinTooltipOn : copy.header.pinTooltipOff}
          >
            <PinIcon size={13} />
          </button>
          {windowMode === 'widget' && (
            <button
              type="button"
              className={`icon-btn ${widgetChromeMode !== 'always' ? 'is-pinned' : ''}`}
              onClick={onToggleSticky}
              title={
                widgetChromeMode === 'auto_hide'
                  ? copy.header.stickyTooltipAuto
                  : widgetChromeMode === 'manual'
                    ? copy.header.stickyTooltipManual
                    : copy.header.stickyTooltipAlways
              }
              aria-label={copy.header.stickyCornerHide}
            >
              <StickyIcon size={13} />
            </button>
          )}
          <button
            type="button"
            className={`icon-btn ${windowMode === 'expanded' ? 'is-pinned' : ''}`}
            onClick={onToggleWindowMode}
            title={windowMode === 'expanded' ? copy.header.collapseTooltip : copy.header.expandTooltip}
            aria-label={windowMode === 'expanded' ? copy.header.collapseTooltip : copy.header.expandTooltip}
          >
            {windowMode === 'expanded' ? <CollapseIcon size={13} /> : <ExpandIcon size={13} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onCycleTheme}
            title={copy.header.themeCycleTooltip}
            aria-label={copy.header.themeCycleTooltip}
          >
            <PaletteIcon size={13} />
          </button>
          <button
            type="button"
            className={`icon-btn ${updateAvailable ? 'has-update-dot' : ''}`}
            onClick={onOpenSettings}
            title={copy.header.settingsTooltip}
            aria-label={copy.header.settingsTooltip}
          >
            <SettingsIcon size={13} />
          </button>
        </div>

        <div className="window-controls">
          <button
            type="button"
            className="icon-btn"
            onClick={onMinimize}
            title={copy.header.minimizeTooltip}
            aria-label={copy.header.minimizeTooltip}
          >
            <MinimizeIcon size={13} />
          </button>
          <button
            type="button"
            className="icon-btn is-close"
            onClick={onClose}
            title={closeToTray ? copy.header.closeTooltipTray : copy.header.closeTooltipQuit}
            aria-label={closeToTray ? copy.header.closeTooltipTray : copy.header.closeTooltipQuit}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      </div>
    </header>
  );
});
