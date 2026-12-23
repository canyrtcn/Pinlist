import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { Copy } from '../i18n/copy';
import { ALL_LISTS_ID, type ListColor, type TaskItem, type TaskList } from '../types/models';
import { AllListsIcon, ChevronIcon, ChevronLeftIcon, CloseIcon, PlusIcon } from './Icons';

const LIST_COLORS: ListColor[] = ['amber', 'emerald', 'sky', 'violet', 'rose'];

interface ListTabsProps {
  copy: Copy;
  lists: TaskList[];
  tasks: TaskItem[];
  activeListId: string;
  showHidden?: boolean;
  onSelectList: (id: string) => void;
  onCreateList: (name: string, color: ListColor) => void;
  onDeleteList: (id: string) => void;
  onCreatingChange?: (creating: boolean) => void;
}

export const ListTabs = memo(function ListTabs({
  copy,
  lists,
  tasks,
  activeListId,
  showHidden = false,
  onSelectList,
  onCreateList,
  onDeleteList,
  onCreatingChange,
}: ListTabsProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<ListColor>('amber');
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll > 2 && el.scrollLeft < maxScroll - 2);
  }, []);

  useEffect(() => {
    onCreatingChange?.(creating);
  }, [creating, onCreatingChange]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    updateScrollState();

    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      e.preventDefault();
      el.scrollLeft += delta;
      updateScrollState();
    };

    el.addEventListener('wheel', onWheel, { passive: false });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateScrollState());
      ro.observe(el);
    }
    window.addEventListener('resize', updateScrollState);

    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', updateScrollState);
      ro?.disconnect();
    };
  }, [updateScrollState]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      updateScrollState();
      const activeNode = tabRefs.current.get(activeListId);
      activeNode?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [lists, activeListId, updateScrollState]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => updateScrollState());
    return () => window.cancelAnimationFrame(raf);
  }, [tasks, showHidden, updateScrollState]);

  const scrollTabs = (delta: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreateList(trimmed, color);
    setName('');
    setCreating(false);
  };

  const countFor = (predicate: (t: TaskItem) => boolean) =>
    tasks.filter((t) => !t.completed && (showHidden || !t.hidden) && predicate(t)).length;

  const totalActiveCount = countFor(() => true);
  const isAllActive = activeListId === ALL_LISTS_ID;

  return (
    <nav className="list-bar" aria-label="Task Lists">
      <div className="list-tabs-row">
        <div className="list-tabs-viewport">
          {canScrollLeft && (
            <button
              type="button"
              className="list-scroll-btn is-left"
              onClick={() => scrollTabs(-140)}
              title={copy.lists.scrollLeftTooltip}
              aria-label={copy.lists.scrollLeftTooltip}
            >
              <ChevronLeftIcon size={12} />
            </button>
          )}

          <div
            ref={scrollRef}
            className={`list-tabs-scroll ${canScrollLeft ? 'has-fade-left' : ''} ${
              canScrollRight ? 'has-fade-right' : ''
            }`}
            onScroll={updateScrollState}
          >
            <div
              ref={(node) => {
                if (node) tabRefs.current.set(ALL_LISTS_ID, node);
                else tabRefs.current.delete(ALL_LISTS_ID);
              }}
              className={`list-pill list-pill-all ${isAllActive ? 'is-active' : ''}`}
            >
              <button
                type="button"
                className="list-pill-btn"
                onClick={() => onSelectList(ALL_LISTS_ID)}
              >
                <AllListsIcon size={11} className="list-all-icon" />
                <span>{copy.lists.allListsLabel}</span>
                <span className="list-pill-count">{totalActiveCount}</span>
              </button>
            </div>

            {lists.map((list) => {
              const activeCount = countFor((t) => t.listId === list.id);
              const isActive = list.id === activeListId;
              return (
                <div
                  key={list.id}
                  ref={(node) => {
                    if (node) tabRefs.current.set(list.id, node);
                    else tabRefs.current.delete(list.id);
                  }}
                  className={`list-pill ${isActive ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="list-pill-btn"
                    onClick={() => onSelectList(list.id)}
                  >
                    <span className={`list-dot color-${list.color}`} />
                    <span className="list-pill-name">{list.name}</span>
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
          </div>

          {canScrollRight && (
            <button
              type="button"
              className="list-scroll-btn is-right"
              onClick={() => scrollTabs(140)}
              title={copy.lists.scrollRightTooltip}
              aria-label={copy.lists.scrollRightTooltip}
            >
              <ChevronIcon size={12} />
            </button>
          )}
        </div>

        <button
          type="button"
          className={`list-add-icon-btn ${creating ? 'is-open' : ''}`}
          onClick={() => setCreating((prev) => !prev)}
          title={copy.lists.newListButton}
          aria-label={copy.lists.newListButton}
        >
          <PlusIcon size={13} />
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
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setCreating(false);
                setName('');
              }
            }}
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
});
