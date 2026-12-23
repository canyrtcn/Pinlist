import { useEffect, useState } from 'react';
import type { Copy } from '../i18n/copy';
import type {
  Language,
  Priority,
  Recurrence,
  SubtaskStatus,
  TaskItem,
  TaskList,
} from '../types/models';
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '../utils/progress';
import { BellIcon, CheckIcon, EyeIcon, EyeOffIcon, PlusIcon, StarIcon, TrashIcon } from './Icons';

interface TaskDetailsPanelProps {
  copy: Copy;
  lang: Language;
  task: TaskItem;
  lists?: TaskList[];
  compact?: boolean;
  onUpdateTask: (taskId: string, patch: Partial<TaskItem>) => void;
  onToggleHidden?: (taskId: string) => void;
  onAddSubtask: (taskId: string, title: string) => void;
  onCycleSubtaskStatus: (taskId: string, subtaskId: string) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onDeleteSubtask: (taskId: string, subtaskId: string) => void;
  onAddLogEntry: (taskId: string, text: string) => void;
  onDeleteTask?: (taskId: string) => void;
}

const PRIORITIES: Priority[] = ['low', 'normal', 'high', 'urgent'];
const RECURRENCES: Recurrence[] = ['none', 'daily', 'weekly', 'monthly'];

function statusBadgeClass(status: SubtaskStatus): string {
  switch (status) {
    case 'done':
      return 'st-done';
    case 'in_progress':
      return 'st-progress';
    case 'blocked':
      return 'st-blocked';
    default:
      return 'st-pending';
  }
}

export function TaskDetailsPanel({
  copy,
  lang,
  task,
  lists,
  compact = false,
  onUpdateTask,
  onToggleHidden,
  onAddSubtask,
  onCycleSubtaskStatus,
  onToggleSubtask,
  onDeleteSubtask,
  onAddLogEntry,
  onDeleteTask,
}: TaskDetailsPanelProps) {
  const [subTitle, setSubTitle] = useState('');
  const [logText, setLogText] = useState('');

  useEffect(() => {
    setSubTitle('');
    setLogText('');
  }, [task.id]);

  const handleAddSub = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = subTitle.trim();
    if (!trimmed) return;
    onAddSubtask(task.id, trimmed);
    setSubTitle('');
  };

  const handleAddLog = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = logText.trim();
    if (!trimmed) return;
    onAddLogEntry(task.id, trimmed);
    setLogText('');
  };

  const setQuickReminder = (offsetMinutes: number | 'tomorrow') => {
    let ts: number;
    if (offsetMinutes === 'tomorrow') {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      ts = d.getTime();
    } else {
      ts = Date.now() + offsetMinutes * 60 * 1000;
    }
    onUpdateTask(task.id, { reminderAt: ts, reminderFired: false });
  };

  return (
    <div className={`details-panel ${compact ? 'is-compact' : 'is-inspector'}`}>
      {!compact && (
        <div className="inspector-header">
          <input
            type="text"
            className="inspector-title-input"
            value={task.title}
            onChange={(e) => onUpdateTask(task.id, { title: e.target.value })}
          />
          <div className="inspector-header-actions">
            {onToggleHidden && (!task.completed || task.hidden) && (
              <button
                type="button"
                className={`icon-btn ${task.hidden ? 'is-pinned' : ''}`}
                onClick={() => onToggleHidden(task.id)}
                title={task.hidden ? copy.task.unhideTask : copy.task.hideTask}
                aria-label={task.hidden ? copy.task.unhideTask : copy.task.hideTask}
              >
                {task.hidden ? <EyeIcon size={14} /> : <EyeOffIcon size={14} />}
              </button>
            )}
            <button
              type="button"
              className={`icon-btn ${task.pinnedFocus ? 'is-starred' : ''}`}
              onClick={() => onUpdateTask(task.id, { pinnedFocus: !task.pinnedFocus })}
              title={task.pinnedFocus ? copy.focus.unpinFocusTooltip : copy.focus.pinFocusTooltip}
            >
              <StarIcon size={14} />
            </button>
            {onDeleteTask && (
              <button
                type="button"
                className="icon-btn is-close"
                onClick={() => onDeleteTask(task.id)}
                title={copy.task.deleteTask}
              >
                <TrashIcon size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {compact && (
        <div className="detail-section">
          <span className="detail-label">{copy.task.titleLabel}</span>
          <input
            type="text"
            className="detail-input"
            value={task.title}
            onChange={(e) => onUpdateTask(task.id, { title: e.target.value })}
          />
        </div>
      )}

      <div className="detail-grid">
        {lists && lists.length > 1 && (
          <label className="detail-field detail-field-full">
            <span className="detail-label">{copy.composer.listLabel}</span>
            <select
              className="detail-select"
              value={task.listId}
              onChange={(e) => onUpdateTask(task.id, { listId: e.target.value })}
            >
              {lists.map((lst) => (
                <option key={lst.id} value={lst.id}>
                  {lst.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="detail-field">
          <span className="detail-label">{copy.composer.priorityLabel}</span>
          <select
            className="detail-select"
            value={task.priority}
            onChange={(e) => onUpdateTask(task.id, { priority: e.target.value as Priority })}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {copy.priority[p]}
              </option>
            ))}
          </select>
        </label>

        <label className="detail-field">
          <span className="detail-label">{copy.composer.recurrenceLabel}</span>
          <select
            className="detail-select"
            value={task.recurrence}
            onChange={(e) => onUpdateTask(task.id, { recurrence: e.target.value as Recurrence })}
          >
            {RECURRENCES.map((r) => (
              <option key={r} value={r}>
                {copy.recurrence[r]}
              </option>
            ))}
          </select>
        </label>

        <label className="detail-field">
          <span className="detail-label">{copy.composer.dueLabel}</span>
          <input
            type="datetime-local"
            className="detail-input"
            value={toDatetimeLocalValue(task.dueAt)}
            onChange={(e) =>
              onUpdateTask(task.id, { dueAt: fromDatetimeLocalValue(e.target.value) })
            }
          />
        </label>

        <label className="detail-field">
          <span className="detail-label">{copy.composer.reminderLabel}</span>
          <input
            type="datetime-local"
            className="detail-input"
            value={toDatetimeLocalValue(task.reminderAt)}
            onChange={(e) =>
              onUpdateTask(task.id, {
                reminderAt: fromDatetimeLocalValue(e.target.value),
                reminderFired: false,
              })
            }
          />
        </label>
      </div>

      <div className="quick-preset-row">
        <span className="quick-preset-icon">
          <BellIcon size={11} />
        </span>
        <button type="button" className="preset-chip" onClick={() => setQuickReminder(30)}>
          {copy.reminder.preset30m}
        </button>
        <button type="button" className="preset-chip" onClick={() => setQuickReminder(120)}>
          {copy.reminder.preset2h}
        </button>
        <button
          type="button"
          className="preset-chip"
          onClick={() => setQuickReminder('tomorrow')}
        >
          {copy.reminder.presetTomorrow}
        </button>
        {(task.dueAt !== null || task.reminderAt !== null) && (
          <button
            type="button"
            className="preset-chip is-muted"
            onClick={() =>
              onUpdateTask(task.id, { dueAt: null, reminderAt: null, reminderFired: false })
            }
          >
            {copy.reminder.clearDate}
          </button>
        )}
      </div>

      <div className="detail-section">
        <span className="detail-label">{copy.task.nextStepLabel}</span>
        <input
          type="text"
          className="detail-input"
          placeholder={copy.task.nextStepPlaceholder}
          value={task.nextStep}
          onChange={(e) => onUpdateTask(task.id, { nextStep: e.target.value })}
        />
      </div>

      <div className="detail-section">
        <span className="detail-label">
          {copy.task.subtasksSectionLabel} ({task.subtasks.filter((s) => s.completed).length}/{task.subtasks.length})
        </span>
        {task.subtasks.length > 0 && (
          <div className="subtask-list">
            {task.subtasks.map((sub) => (
              <div key={sub.id} className={`subtask-row ${sub.completed ? 'is-done' : ''}`}>
                <button
                  type="button"
                  className={`sub-check ${sub.completed ? 'is-checked' : ''}`}
                  onClick={() => onToggleSubtask(task.id, sub.id)}
                  aria-label={sub.title}
                >
                  {sub.completed && <CheckIcon size={10} />}
                </button>
                <span className="sub-title">{sub.title}</span>
                <button
                  type="button"
                  className={`sub-status-pill ${statusBadgeClass(sub.status)}`}
                  onClick={() => onCycleSubtaskStatus(task.id, sub.id)}
                >
                  {copy.subtaskStatus[sub.status]}
                </button>
                <button
                  type="button"
                  className="sub-del-btn"
                  onClick={() => onDeleteSubtask(task.id, sub.id)}
                  title={copy.task.deleteSubtask}
                  aria-label={copy.task.deleteSubtask}
                >
                  <TrashIcon size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
        <form className="subtask-form" onSubmit={handleAddSub}>
          <input
            type="text"
            className="subtask-input"
            placeholder={copy.task.addSubtaskPlaceholder}
            value={subTitle}
            onChange={(e) => setSubTitle(e.target.value)}
          />
          <button type="submit" className="btn-xs-primary" disabled={!subTitle.trim()}>
            <PlusIcon size={11} />
            <span>{copy.task.addSubtaskButton}</span>
          </button>
        </form>
      </div>

      <div className="detail-section">
        <span className="detail-label">{copy.task.notesLabel}</span>
        <textarea
          className="detail-textarea"
          rows={compact ? 2 : 3}
          placeholder={copy.task.notesPlaceholder}
          value={task.notes}
          onChange={(e) => onUpdateTask(task.id, { notes: e.target.value })}
        />
      </div>

      <div className="detail-section">
        <span className="detail-label">{copy.task.logLabel}</span>
        {task.progressLog.length > 0 && (
          <div className="progress-log-list">
            {[...task.progressLog].reverse().slice(0, compact ? 3 : 8).map((entry) => (
              <div key={entry.id} className="progress-log-item">
                <span className="log-author">{entry.author}</span>
                <span className="log-text">{entry.text}</span>
                <span className="log-time">
                  {new Date(entry.timestamp).toLocaleTimeString(
                    lang === 'tr' ? 'tr-TR' : 'en-US',
                    { hour: '2-digit', minute: '2-digit', hour12: false }
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
        <form className="subtask-form" onSubmit={handleAddLog}>
          <input
            type="text"
            className="subtask-input"
            placeholder={copy.task.logPlaceholder}
            value={logText}
            onChange={(e) => setLogText(e.target.value)}
          />
          <button type="submit" className="btn-xs-ghost" disabled={!logText.trim()}>
            {copy.task.logAddButton}
          </button>
        </form>
      </div>
    </div>
  );
}
