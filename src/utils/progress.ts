import type { Language, Priority, Recurrence, TaskItem } from '../types/models';

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function computeTaskProgress(task: TaskItem): number {
  if (task.subtasks.length > 0) {
    const done = task.subtasks.filter((s) => s.completed).length;
    return Math.round((done / task.subtasks.length) * 100);
  }
  if (task.completed) {
    return 100;
  }
  return Math.max(0, Math.min(100, Math.round(task.progress)));
}

export function computeListSummary(tasks: TaskItem[]): {
  completedCount: number;
  activeCount: number;
  totalCount: number;
  percent: number;
  overdueCount: number;
  aiCount: number;
} {
  const totalCount = tasks.length;
  if (totalCount === 0) {
    return { completedCount: 0, activeCount: 0, totalCount: 0, percent: 0, overdueCount: 0, aiCount: 0 };
  }
  const now = Date.now();
  const completedCount = tasks.filter((t) => t.completed).length;
  const activeCount = totalCount - completedCount;
  const overdueCount = tasks.filter((t) => !t.completed && t.dueAt !== null && t.dueAt < now).length;
  const aiCount = tasks.filter((t) => !t.completed && t.source !== 'user' && t.source !== 'calendar' && t.source !== 'obsidian').length;
  const progressSum = tasks.reduce((acc, task) => acc + computeTaskProgress(task), 0);
  const percent = Math.round(progressSum / totalCount);
  return { completedCount, activeCount, totalCount, percent, overdueCount, aiCount };
}

export function priorityRank(priority: Priority): number {
  switch (priority) {
    case 'urgent': return 4;
    case 'high': return 3;
    case 'normal': return 2;
    case 'low': return 1;
  }
}

export function advanceTimestamp(baseMs: number, recurrence: Recurrence): number {
  const dt = new Date(baseMs);
  if (recurrence === 'daily') {
    dt.setDate(dt.getDate() + 1);
  } else if (recurrence === 'weekly') {
    dt.setDate(dt.getDate() + 7);
  } else if (recurrence === 'monthly') {
    dt.setMonth(dt.getMonth() + 1);
  }
  return dt.getTime();
}

export function formatDueBadge(ms: number | null, lang: Language): { label: string; tone: 'normal' | 'soon' | 'overdue' } | null {
  if (!ms) return null;
  const now = new Date();
  const target = new Date(ms);
  const diffMs = ms - now.getTime();
  const timeStr = target.toLocaleTimeString(lang === 'tr' ? 'tr-TR' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);

  let dayLabel: string;
  if (sameDay(target, now)) {
    dayLabel = lang === 'tr' ? `Bugün ${timeStr}` : `Today ${timeStr}`;
  } else if (sameDay(target, tomorrow)) {
    dayLabel = lang === 'tr' ? `Yarın ${timeStr}` : `Tomorrow ${timeStr}`;
  } else {
    const datePart = target.toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', {
      day: 'numeric',
      month: 'short',
    });
    dayLabel = `${datePart} ${timeStr}`;
  }

  let tone: 'normal' | 'soon' | 'overdue' = 'normal';
  if (diffMs < 0) {
    tone = 'overdue';
  } else if (diffMs < 3 * 3600 * 1000) {
    tone = 'soon';
  }
  return { label: dayLabel, tone };
}

export function toDatetimeLocalValue(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocalValue(val: string): number | null {
  if (!val.trim()) return null;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? null : parsed;
}

export function playReminderChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [587.33, 880];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.45);
    });
    window.setTimeout(() => {
      void ctx.close();
    }, 1000);
  } catch {
    // Ignore audio context restrictions
  }
}
