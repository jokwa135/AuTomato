import {
  Activity,
  ArrowUpCircle,
  Code2,
  CornerDownLeft,
  Moon,
  PanelBottom,
  PanelLeft,
  PauseCircle,
  PlayCircle,
  Search,
  Settings,
  Unlock
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SPRING_MODAL, SPRING_TAB } from '../motion';
import type { AutomatoState } from '../types';
import { StudioIcon } from './StudioIcon';

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  shortcut?: string[];
  group: string;
  icon: ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  state: AutomatoState;
  onClose: () => void;
  onSwitchStudio: (id: string) => void;
  onSuspendStudio: (id: string, name: string) => void;
  onToggleSidebar: () => void;
  onToggleBottom: () => void;
  onToggleDevtools: () => void;
  onToggleHud: () => void;
  onTogglePause: () => void;
  onReleaseAll: () => void;
  onOpenSettings: (tab?: string) => void;
  onCheckUpdates: () => void;
}

export function CommandPalette({
  open,
  state,
  onClose,
  onSwitchStudio,
  onSuspendStudio,
  onToggleSidebar,
  onToggleBottom,
  onToggleDevtools,
  onToggleHud,
  onTogglePause,
  onReleaseAll,
  onOpenSettings,
  onCheckUpdates
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  const items = useMemo<PaletteCommand[]>(() => {
    const list: PaletteCommand[] = [];
    const suspendActions: PaletteCommand[] = [];
    state.studios.forEach((st, index) => {
      list.push({
        id: `switch:${st.id}`,
        label: st.name,
        hint: st.suspended ? 'Wake' : st.leasedBy ? st.leasedBy : undefined,
        shortcut: index < 9 ? ['Ctrl', `${index + 1}`] : undefined,
        group: 'Studios',
        icon: <StudioIcon id={st.id} icon={st.icon} size="sm" />,
        run: () => onSwitchStudio(st.id)
      });
      if (st.loaded && !st.suspended && !st.leasedBy) {
        suspendActions.push({
          id: `suspend:${st.id}`,
          label: `Sleep ${st.name}`,
          group: 'Actions',
          icon: <Moon size={13} />,
          run: () => onSuspendStudio(st.id, st.name)
        });
      }
    });
    list.push(...suspendActions);
    list.push(
      {
        id: 'act:pause',
        label: state.agentsPaused ? 'Resume Agents' : 'Pause Agents',
        group: 'Actions',
        icon: state.agentsPaused ? <PlayCircle size={13} /> : <PauseCircle size={13} />,
        run: onTogglePause
      },
      {
        id: 'act:release',
        label: 'Release All Locks',
        group: 'Actions',
        icon: <Unlock size={13} />,
        run: onReleaseAll
      },
      {
        id: 'act:sidebar',
        label: 'Toggle Asset Shelf',
        shortcut: ['Ctrl', 'B'],
        group: 'View',
        icon: <PanelLeft size={13} />,
        run: onToggleSidebar
      },
      {
        id: 'act:notes',
        label: 'Toggle Notes',
        shortcut: ['Ctrl', 'J'],
        group: 'View',
        icon: <PanelBottom size={13} />,
        run: onToggleBottom
      },
      {
        id: 'act:hud',
        label: 'Toggle Activity',
        group: 'View',
        icon: <Activity size={13} />,
        run: onToggleHud
      },
      {
        id: 'act:devtools',
        label: 'Toggle DevTools',
        group: 'View',
        icon: <Code2 size={13} />,
        run: onToggleDevtools
      },
      {
        id: 'act:settings-appearance',
        label: 'Settings',
        shortcut: ['Ctrl', ','],
        group: 'Settings',
        icon: <Settings size={13} />,
        run: () => onOpenSettings('appearance')
      },
      {
        id: 'act:settings-studios',
        label: 'Manage Studios',
        group: 'Settings',
        icon: <Settings size={13} />,
        run: () => onOpenSettings('studios')
      },
      {
        id: 'act:updates',
        label: 'Check for Updates',
        group: 'Settings',
        icon: <ArrowUpCircle size={13} />,
        run: onCheckUpdates
      }
    );
    return list;
  }, [
    state.studios,
    state.agentsPaused,
    onSwitchStudio,
    onSuspendStudio,
    onToggleSidebar,
    onToggleBottom,
    onTogglePause,
    onReleaseAll,
    onToggleHud,
    onToggleDevtools,
    onOpenSettings,
    onCheckUpdates
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(i => `${i.label} ${i.hint || ''} ${i.group}`.toLowerCase().includes(q));
  }, [items, query]);

  useEffect(() => {
    setCursor(0);
  }, [query, open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setQuery('');
      dlg.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const execute = (item?: PaletteCommand) => {
    if (!item) return;
    dialogRef.current?.close();
    onClose();
    item.run();
  };

  let lastGroup = '';

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog palette-dialog"
      aria-labelledby="palette-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
    >
      <motion.div
        key={open ? 'open' : 'closed'}
        initial={{ opacity: 0, scale: 0.96, y: -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={SPRING_MODAL}
        className="palette-inner"
      >
        <h1 id="palette-title" className="sr-only">
          Command Palette
        </h1>
        <div className="palette-input-row">
          <Search size={15} />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Jump to studio or command…"
            aria-label="Search studios and commands"
            autoFocus
            onKeyDown={e => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor(c => Math.min(filtered.length - 1, c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor(c => Math.max(0, c - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[cursor]);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>

        <div className="palette-list" role="listbox">
          {!filtered.length ? (
            <p className="palette-empty">No matches</p>
          ) : (
            filtered.map((item, idx) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              const isSelected = idx === cursor;
              return (
                <div key={item.id}>
                  {showGroup && <div className="palette-group-label">{item.group}</div>}
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`palette-item ${isSelected ? 'selected' : ''}`}
                    onMouseEnter={() => setCursor(idx)}
                    onClick={() => execute(item)}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="palette-cursor"
                        className="palette-cursor-bg"
                        transition={SPRING_TAB}
                        aria-hidden="true"
                      />
                    )}
                    <span className="palette-item-left">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    <span className="palette-item-right">
                      {item.hint && <span className="palette-hint">{item.hint}</span>}
                      {item.shortcut && (
                        <span className="kbd-seq" aria-hidden="true">
                          {item.shortcut.map(k => (
                            <kbd key={k}>{k}</kbd>
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="palette-footer" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> Navigate
          </span>
          <span>
            <kbd>
              <CornerDownLeft size={9} />
            </kbd>{' '}
            Select
          </span>
        </div>
      </motion.div>
    </dialog>
  );
}
