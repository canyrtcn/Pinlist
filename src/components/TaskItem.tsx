import { memo, useRef, useState } from 'react';
import type { Copy } from '../i18n/copy';
import type { Language, ListColor, TaskItem as TaskItemModel, TaskList } from '../types/models';
import { computeTaskProgress, formatDueBadge } from '../utils/progress';
import {
  BellIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  EyeIcon,
  EyeOffIcon,
  GripIcon,
  RepeatIcon,
  SparklesIcon,
  StarIcon,
  SubtaskIcon,
  TrashIcon,
} from './Icons';
import { TaskDetailsPanel } from './TaskDetailsPanel';

interface TaskItemProps {
  copy: Copy;
  lang: Language;
  task: TaskItemModel;
  lists?: TaskList[];
  listBadge?: { id: string; name: string; color: ListColor } | null;
  onSelectList?: (listId: string) => void;
  showAiBadges: boolean;
  isExpandedLayout: boolean;
  isSelected: boolean;
  defaultExpanded?: boolean;
  canReorder?: boolean;
  isDragging?: boolean;
  dropIndicator?: 'before' | 'after' | null;
  onStartReorderPointerDown?: (taskId: string, e: React.PointerEvent<HTMLElement>, fromGrip: boolean) => void;
  onMoveTaskByStep?: (taskId: string, delta: -1 | 1) => void;
  shouldSuppressClick?: (taskId: string) => boolean;
  onSelectTask: (taskId: string) => void;
  onToggleComplete: (taskId: string) => void;
  onToggleHidden: (taskId: string) => void;
  onUpdateProgress: (taskId: string, progress: number) => void;
  onUpdateTask: (taskId: string, patch: Partial<TaskItemModel>) => void;
  onDeleteTask: (taskId: string) => void;
  onAddSubtask: (taskId: string, title: string) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onCycleSubtaskStatus: (taskId: string, subtaskId: string) => void;
  onDeleteSubtask: (taskId: string, subtaskId: string) => void;
  onAddLogEntry: (taskId: string, text: string) => void;
}

function formatSourceLabel(source: string, lang: Language): string {
  switch (source.toLowerCase()) {
    case 'hermes':
      return 'Hermes';
    case 'claude':
      return 'Claude';
    case 'codex':
      return 'Codex';
    case 'antigravity':
      return 'Antigravity';
    case 'obsidian':
      return 'Obsidian';
    case 'calendar':
      return lang === 'tr' ? 'Takvim' : 'Calendar';
    default:
      return source;
  }
}

export const TaskItem = memo(function TaskItem({
  copy,
  lang,
  task,
  lists,
  listBadge = null,
  onSelectList,
  showAiBadges,
  isExpandedLayout,
  isSelected,
  defaultExpanded = false,
  canReorder = false,
  isDragging = false,
  dropIndicator = null,
  onStartReorderPointerDown,
  onMoveTaskByStep,
  shouldSuppressClick,
  onSelectTask,
  onToggleComplete,
  onToggleHidden,
  onUpdateProgress,
  onUpdateTask,
  onDeleteTask,
  onAddSubtask,
  onToggleSubtask,
  onCycleSubtaskStatus,
  onDeleteSubtask,
  onAddLogEntry,
}: TaskItemProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const progress = computeTaskProgress(task);
  const hasSubtasks = task.subtasks.length > 0;
  const doneSubtasks = task.subtasks.filter((s) => s.completed).length;
  const dueBadge = formatDueBadge(task.dueAt, lang);

  const updateProgressFromClientX = (clientX: number) => {
    if (hasSubtasks || !trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const snapped = Math.round((ratio * 100) / 5) * 5;
    onUpdateProgress(task.id, snapped);
  };

  const handleCardTitleClick = () => {
    if (shouldSuppressClick?.(task.id)) return;
    if (isExpandedLayout) {
      onSelectTask(task.id);
    } else {
      setExpanded((prev) => !prev);
    }
  };

  const handleCardPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!canReorder || !onStartReorderPointerDown || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (
      target.closest(
        '.drag-grip-btn, .task-check, .task-row-actions, .progress-track, .details-panel, .meta-chip, input, select, textarea, a'
      )
    ) {
      return;
    }
    onStartReorderPointerDown(task.id, e, false);
  };

  const showMetaRow =
    task.hidden ||
    listBadge !== null ||
    (showAiBadges && task.source !== 'user') ||
    task.priority !== 'normal' ||
    dueBadge !== null ||
    (task.reminderAt !== null && !task.reminderFired) ||
    task.recurrence !== 'none' ||
    hasSubtasks;

  return (
    <article
      data-task-id={task.id}
      onPointerDown={handleCardPointerDown}
      className={`task-card prio-${task.priority} ${task.completed ? 'is-completed' : ''} ${
        task.hidden ? 'is-hidden' : ''
      } ${isSelected && isExpandedLayout ? 'is-selected' : ''} ${
        canReorder ? 'is-reorderable' : ''
      } ${isDragging ? 'is-dragging' : ''} ${
        dropIndicator === 'before'
          ? 'drop-before'
          : dropIndicator === 'after'
            ? 'drop-after'
            : ''
      }`}
    >
      <div className="task-top-row">
        {canReorder && (
          <button
            type="button"
            className="drag-grip-btn"
            title={copy.task.dragReorderTooltip}
            aria-label={copy.task.dragReorderTooltip}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              onStartReorderPointerDown?.(task.id, e, true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                onMoveTaskByStep?.(task.id, -1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                onMoveTaskByStep?.(task.id, 1);
              }
            }}
          >
            <GripIcon size={11} />
          </button>
        )}

        <button
          type="button"
          className={`task-check ${task.completed ? 'is-checked' : ''}`}
          onClick={() => onToggleComplete(task.id)}
          title={task.completed ? copy.task.markActive : copy.task.markComplete}
          aria-label={task.completed ? copy.task.markActive : copy.task.markComplete}
        >
          {task.completed && <CheckIcon size={11} />}
        </button>

        <button
          type="button"
          className="task-title-btn"
          onClick={handleCardTitleClick}
          onKeyDown={(e) => {
            if (canReorder && e.altKey && e.key === 'ArrowUp') {
              e.preventDefault();
              onMoveTaskByStep?.(task.id, -1);
            } else if (canReorder && e.altKey && e.key === 'ArrowDown') {
              e.preventDefault();
              onMoveTaskByStep?.(task.id, 1);
            }
          }}
        >
          <span className="task-title">{task.title}</span>
          {task.nextStep && !task.completed && (
            <span className="task-next-preview">→ {task.nextStep}</span>
          )}
        </button>

        <div className="task-row-actions">
          {(!task.completed || task.hidden) && (
            <button
              type="button"
              className={`card-icon-btn card-hide-btn ${task.hidden ? 'is-hidden-active' : ''}`}
              onClick={() => onToggleHidden(task.id)}
              title={task.hidden ? copy.task.unhideTask : copy.task.hideTask}
              aria-label={task.hidden ? copy.task.unhideTask : copy.task.hideTask}
            >
              {task.hidden ? <EyeIcon size={12} /> : <EyeOffIcon size={12} />}
            </button>
          )}
          <button
            type="button"
            className={`card-icon-btn ${task.pinnedFocus ? 'is-starred' : ''}`}
            onClick={() => onUpdateTask(task.id, { pinnedFocus: !task.pinnedFocus })}
            title={task.pinnedFocus ? copy.focus.unpinFocusTooltip : copy.focus.pinFocusTooltip}
            aria-label={task.pinnedFocus ? copy.focus.unpinFocusTooltip : copy.focus.pinFocusTooltip}
          >
            <StarIcon size={12} />
          </button>
          {!isExpandedLayout && (
            <button
              type="button"
              className={`card-icon-btn ${expanded ? 'is-open' : ''}`}
              onClick={() => setExpanded((prev) => !prev)}
              title={copy.task.detailsToggle}
              aria-label={copy.task.detailsToggle}
            >
              <ChevronIcon size={13} className={expanded ? 'chevron-rotated' : ''} />
            </button>
          )}
          <button
            type="button"
            className="card-icon-btn is-danger"
            onClick={() => onDeleteTask(task.id)}
            title={copy.task.deleteTask}
            aria-label={copy.task.deleteTask}
          >
            <TrashIcon size={12} />
          </button>
        </div>
      </div>

      {showMetaRow && (
        <div className="task-meta-row">
          {task.hidden && (
            <span className="meta-chip chip-hidden">
              <EyeOffIcon size={10} />
              <span>{copy.task.hiddenBadge}</span>
            </span>
          )}
          {listBadge && (
            <button
              type="button"
              className="meta-chip chip-list"
              onClick={(e) => {
                e.stopPropagation();
                onSelectList?.(listBadge.id);
              }}
              title={listBadge.name}
            >
              <span className={`list-dot color-${listBadge.color}`} />
              <span>{listBadge.name}</span>
            </button>
          )}
          {showAiBadges && task.source !== 'user' && (
            <span className={`meta-chip chip-source-${task.source.toLowerCase()}`}>
              <SparklesIcon size={10} />
              <span>{formatSourceLabel(task.source, lang)}</span>
            </span>
          )}
          {task.priority !== 'normal' && (
            <span className={`meta-chip chip-prio-${task.priority}`}>
              {copy.priority[task.priority]}
            </span>
          )}
          {dueBadge && (
            <span className={`meta-chip chip-due-${dueBadge.tone}`}>
              <ClockIcon size={10} />
              <span>{dueBadge.label}</span>
            </span>
          )}
          {task.reminderAt !== null && !task.reminderFired && (
            <span className="meta-chip chip-reminder" title={copy.composer.reminderLabel}>
              <BellIcon size={10} />
            </span>
          )}
          {task.recurrence !== 'none' && (
            <span className="meta-chip chip-recur">
              <RepeatIcon size={10} />
              <span>{copy.recurrence[task.recurrence]}</span>
            </span>
          )}
          {hasSubtasks && (
            <span className="meta-chip chip-sub">
              <SubtaskIcon size={10} />
              <span>
                {doneSubtasks}/{task.subtasks.length}
              </span>
            </span>
          )}
        </div>
      )}

      <div className="progress-row">
        <div
          ref={trackRef}
          className={`progress-track ${hasSubtasks ? 'is-auto' : 'is-manual'}`}
          title={hasSubtasks ? copy.task.progressAutoTooltip : copy.task.progressManualTooltip}
          role="slider"
          aria-label={copy.task.progressSliderLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          tabIndex={hasSubtasks ? -1 : 0}
          onPointerDown={(e) => {
            if (hasSubtasks) return;
            e.stopPropagation();
            draggingRef.current = true;
            (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
            updateProgressFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            updateProgressFromClientX(e.clientX);
          }}
          onPointerUp={() => {
            draggingRef.current = false;
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
          }}
          onLostPointerCapture={() => {
            draggingRef.current = false;
          }}
          onKeyDown={(e) => {
            if (hasSubtasks) return;
            if (e.key === 'ArrowRight') onUpdateProgress(task.id, Math.min(100, progress + 10));
            if (e.key === 'ArrowLeft') onUpdateProgress(task.id, Math.max(0, progress - 10));
          }}
        >
          <div className="progress-fill" style={{ width: `${progress}%` }} />
          <div className="progress-ticks" aria-hidden="true">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
              <span key={i} className="progress-tick" style={{ left: `${i * 10}%` }} />
            ))}
          </div>
        </div>
        <span className="progress-pct">{progress}%</span>
      </div>

      {!isExpandedLayout && expanded && (
        <TaskDetailsPanel
          copy={copy}
          lang={lang}
          task={task}
          lists={lists}
          compact
          onUpdateTask={onUpdateTask}
          onToggleHidden={onToggleHidden}
          onAddSubtask={onAddSubtask}
          onCycleSubtaskStatus={onCycleSubtaskStatus}
          onToggleSubtask={onToggleSubtask}
          onDeleteSubtask={onDeleteSubtask}
          onAddLogEntry={onAddLogEntry}
        />
      )}
    </article>
  );
});
