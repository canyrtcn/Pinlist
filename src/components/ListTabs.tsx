import { useState } from 'react';
import type { Copy } from '../i18n/copy';
import { ALL_LISTS_ID, type ListColor, type TaskItem, type TaskList } from '../types/models';
import { CloseIcon, PlusIcon } from './Icons';

const LIST_COLORS: ListColor[] = ['amber', 'emerald', 'sky', 'violet', 'rose'];

interface ListTabsProps {
  copy: Copy;
  lists: TaskList[];
  tasks: TaskItem[];
  activeListId: string;
  onSelectList: (id: string) => void;
  onCreateList: (name: string, color: ListColor) => void;
  onDeleteList: (id: string) => void;
}

export function ListTabs({
  copy,
  lists,
  tasks,
  activeListId,
  onSelectList,
  onCreateList,
  onDeleteList,
}: ListTabsProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<ListColor>('amber');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreateList(trimmed, color);
    setName('');
    setCreating(false);
  };

  const totalActiveCount = tasks.filter((t) => !t.completed).length;
  const isAllActive = activeListId === ALL_LISTS_ID;

  return (
    <nav className="list-bar" aria-label="Task Lists">
      <div className="list-tabs-scroll">
        <div className={`list-pill list-pill-all ${isAllActive ? 'is-active' : ''}`}>
          <button
            type="button"
            className="list-pill-btn"
            onClick={() => onSelectList(ALL_LISTS_ID)}
          >
            <span className="list-dot list-dot-all" />
            <span>{copy.lists.allListsLabel}</span>
            <span className="list-pill-count">{totalActiveCount}</span>
          </button>
        </div>

        {lists.map((list) => {
          const activeCount = tasks.filter((t) => t.listId === list.id && !t.completed).length;
          const isActive = list.id === activeListId;
          return (
            <div key={list.id} className={`list-pill ${isActive ? 'is-active' : ''}`}>
              <button
                type="button"
                className="list-pill-btn"
                onClick={() => onSelectList(list.id)}
              >
                <span className={`list-dot color-${list.color}`} />
                <span>{list.name}</span>
                <span className="list-pill-count">{activeCount}</span>
              </button>
              {lists.length > 1 && isActive && (
                <button
                  type="button"
                  className="list-pill-delete"
                  onClick={() => {
                    if (window.confirm(copy.lists.deleteConfirm)) {
                      onDeleteList(list.id);
                    }
                  }}
                  title={copy.lists.deleteTooltip}
                  aria-label={copy.lists.deleteTooltip}
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          className="list-add-trigger"
          onClick={() => setCreating((prev) => !prev)}
        >
          <PlusIcon size={12} />
          <span>{copy.lists.newListButton}</span>
        </button>
      </div>

      {creating && (
        <form className="new-list-form" onSubmit={handleSubmit}>
          <div className="color-picker">
            {LIST_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`color-swatch color-${c} ${color === c ? 'is-picked' : ''}`}
                onClick={() => setColor(c)}
                aria-label={c}
              />
            ))}
          </div>
          <input
            type="text"
            className="new-list-input"
            placeholder={copy.lists.newListPlaceholder}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          <button type="submit" className="btn-xs-primary" disabled={!name.trim()}>
            {copy.lists.createAction}
          </button>
          <button
            type="button"
            className="btn-xs-ghost"
            onClick={() => {
              setCreating(false);
              setName('');
            }}
          >
            {copy.lists.cancelAction}
          </button>
        </form>
      )}
    </nav>
  );
}
