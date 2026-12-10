import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  Code2,
  Globe,
  Lock,
  Maximize2,
  Minus,
  PlayCircle,
  Plus,
  RotateCw,
  Search,
  X
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { SPRING_MICRO, SPRING_TAB } from '../motion';
import type { AutomatoState, StudioInfo, TabInfo } from '../types';
import { AutomatoMark } from './AutomatoMark';
import { ActivityPulseIcon, GearIcon, NotesDrawerIcon, ShelfDrawerIcon, SleepMoonIcon } from './ChromeIcons';
import { StudioIcon } from './StudioIcon';

interface TopBarProps {
  state: AutomatoState;
  sidebarOpen: boolean;
  bottomOpen: boolean;
  hudOpen: boolean;
  activeStudioInfo?: StudioInfo;
  selectedTab?: TabInfo;
  focusUrlSignal: number;
  onToggleSidebar: () => void;
  onToggleBottom: () => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onNavigate: (url: string) => void;
  onToggleDevtools: () => void;
  onSwitch: (studioId: string) => void;
  onSuspend: (studioId: string, studioName: string) => void;
  onAddStudio: () => void;
  onToggleHud: () => void;
  onOpenPalette: () => void;
  onOpenSettings: (tab?: string) => void;
  onTogglePause: () => void;
  onWindowAction: (action: 'minimize' | 'maximize' | 'close') => void;
}

function parseDomain(raw: string): { host: string; secure: boolean } {
  if (!raw) return { host: '', secure: false };
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return { host: u.hostname.replace(/^www\./, ''), secure: u.protocol === 'https:' };
    }
    if (u.protocol === 'file:') {
      const parts = u.pathname.split('/').filter(Boolean);
      return { host: parts[parts.length - 1] || raw, secure: false };
    }
  } catch {}
  return { host: raw, secure: false };
}

export function TopBar({
  state,
  sidebarOpen,
  bottomOpen,
  hudOpen,
  activeStudioInfo,
  selectedTab,
  focusUrlSignal,
  onToggleSidebar,
  onToggleBottom,
  onBack,
  onForward,
  onReload,
  onNavigate,
  onToggleDevtools,
  onSwitch,
  onSuspend,
  onAddStudio,
  onToggleHud,
  onOpenPalette,
  onOpenSettings,
  onTogglePause,
  onWindowAction
}: TopBarProps) {
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const urlInputRef = useRef<HTMLInputElement>(null);

  const liveUrl = selectedTab?.fullUrl || selectedTab?.url || activeStudioInfo?.url || '';
  const domain = useMemo(() => parseDomain(liveUrl), [liveUrl]);
  const activeLeases = state.studios.reduce((sum, s) => sum + s.leasedByAll.length, 0);
  const activeIsInStrip = state.studios.some(s => s.id === state.active);

  useEffect(() => {
    if (!editingUrl) setUrlInput(liveUrl);
  }, [liveUrl, editingUrl]);

  useEffect(() => {
    if (focusUrlSignal > 0) {
      setEditingUrl(true);
      requestAnimationFrame(() => {
        urlInputRef.current?.focus();
        urlInputRef.current?.select();
      });
    }
  }, [focusUrlSignal]);

  const openUrlEditor = () => {
    setUrlInput(liveUrl);
    setEditingUrl(true);
    requestAnimationFrame(() => {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    });
  };

  const submitUrl = (e: FormEvent) => {
    e.preventDefault();
    const raw = urlInput.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    setEditingUrl(false);
    urlInputRef.current?.blur();
    onNavigate(normalized);
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="topbar-brand" title="AuTomato">
          <AutomatoMark size={22} active={activeLeases > 0} />
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.92 }}
          className={`tool-btn ${sidebarOpen ? 'is-on' : ''}`}
          onClick={onToggleSidebar}
          title="Asset Shelf (Ctrl+B)"
          aria-label="Toggle asset shelf"
          aria-expanded={sidebarOpen}
        >
          <ShelfDrawerIcon open={sidebarOpen} />
        </motion.button>

        <span className="topbar-sep" aria-hidden="true" />

        <div className="nav-group">
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            className="tool-btn"
            onClick={onBack}
            disabled={!selectedTab?.canGoBack}
            title="Back"
            aria-label="Back"
          >
            <ArrowLeft size={14} />
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            className="tool-btn"
            onClick={onForward}
            disabled={!selectedTab?.canGoForward}
            title="Forward"
            aria-label="Forward"
          >
            <ArrowRight size={14} />
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            className={`tool-btn ${selectedTab?.loading ? 'is-spinning' : ''}`}
            onClick={onReload}
            title="Reload"
            aria-label="Reload"
          >
            <RotateCw size={13} />
          </motion.button>
        </div>

        <span className="topbar-sep" aria-hidden="true" />
      </div>

      <nav id="studios" className="tab-strip" aria-label="Studios">
        {state.studios.map(studio => {
          const isActive = studio.id === state.active;
          const canSleep = studio.loaded && !studio.suspended && !studio.leasedBy;
          const leaseLabel =
            studio.leasedByAll.length > 1
              ? `Shared by ${studio.leasedByAll.join(', ')}`
              : studio.leasedBy
                ? `In use by ${studio.leasedBy}`
                : null;
          const title = [
            studio.name,
            leaseLabel,
            studio.crashed ? 'Crashed' : null,
            studio.authState === 'signed_out' ? 'Sign-in needed' : null,
            studio.suspended ? 'Sleeping (click to wake)' : null
          ]
            .filter(Boolean)
            .join(' · ');

          return (
            <motion.div
              key={studio.id}
              layout
              transition={SPRING_TAB}
              data-studio={studio.id}
              className={[
                'studio-pill',
                isActive ? 'active' : '',
                isActive && editingUrl ? 'is-editing-url' : '',
                studio.loaded ? 'loaded' : '',
                studio.suspended ? 'suspended' : '',
                studio.leasedBy ? 'leased' : ''
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {isActive && (
                <>
                  <motion.span
                    layoutId="studio-active-bg"
                    className="studio-active-bg"
                    transition={SPRING_TAB}
                    aria-hidden="true"
                  />
                  {!editingUrl && (
                    <motion.span
                      layoutId="studio-active-line"
                      className="studio-active-line"
                      transition={SPRING_TAB}
                      aria-hidden="true"
                    />
                  )}
                </>
              )}

              <button
                type="button"
                className="studio-trigger"
                aria-pressed={isActive}
                title={title}
                onClick={() => onSwitch(studio.id)}
              >
                <StudioIcon id={studio.id} icon={studio.icon} size="sm" active={isActive} />
                <span className="studio-name">{studio.name}</span>
              </button>

              {isActive && (
                <>
                  <span className="pill-divider" aria-hidden="true" />
                  <AnimatePresence mode="wait" initial={false}>
                    {editingUrl ? (
                      <motion.form
                        key="url-input"
                        initial={{ width: 132, opacity: 0.7 }}
                        animate={{ width: 236, opacity: 1 }}
                        exit={{ width: 132, opacity: 0.7 }}
                        transition={SPRING_TAB}
                        className="inline-url-form"
                        onSubmit={submitUrl}
                      >
                        <span className="inline-url-icon" aria-hidden="true">
                          {domain.secure ? <Lock size={10} /> : <Globe size={10} />}
                        </span>
                        <input
                          ref={urlInputRef}
                          type="text"
                          value={urlInput}
                          onChange={e => setUrlInput(e.target.value)}
                          onBlur={() => setEditingUrl(false)}
                          onKeyDown={e => {
                            if (e.key === 'Escape') {
                              setEditingUrl(false);
                              setUrlInput(liveUrl);
                            }
                          }}
                          aria-label="Address"
                          spellCheck={false}
                        />
                      </motion.form>
                    ) : (
                      <motion.button
                        key="url-readout"
                        type="button"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.14 }}
                        className="inline-domain-btn"
                        onClick={openUrlEditor}
                        title={`${liveUrl} (Ctrl+L)`}
                      >
                        <span className="inline-url-icon" aria-hidden="true">
                          {domain.secure ? <Lock size={10} /> : <Globe size={10} />}
                        </span>
                        <span>{domain.host || 'Open URL'}</span>
                      </motion.button>
                    )}
                  </AnimatePresence>
                </>
              )}

              {studio.tabCount > 1 && <span className="studio-tab-count">{studio.tabCount}</span>}
              {studio.leasedBy && <span className="studio-lock" aria-hidden="true" />}
              {(studio.crashed || studio.authState === 'signed_out') && (
                <AlertTriangle size={11} className="studio-warn" aria-hidden="true" />
              )}

              <AnimatePresence initial={false}>
                {studio.suspended && (
                  <motion.span
                    key="nap"
                    initial={{ scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.6, opacity: 0 }}
                    transition={SPRING_MICRO}
                    className="studio-nap"
                    title={`${studio.name} is sleeping`}
                  >
                    <SleepMoonIcon size={12} sleeping />
                  </motion.span>
                )}
              </AnimatePresence>

              {canSleep && (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.14, rotate: -14 }}
                  whileTap={{ scale: 0.88 }}
                  transition={SPRING_MICRO}
                  className={`studio-sleep-btn ${isActive ? 'is-visible' : ''}`}
                  title={`Sleep ${studio.name}`}
                  aria-label={`Sleep ${studio.name}`}
                  onClick={e => {
                    e.stopPropagation();
                    onSuspend(studio.id, studio.name);
                  }}
                >
                  <SleepMoonIcon size={12.5} />
                </motion.button>
              )}
            </motion.div>
          );
        })}

        {!activeIsInStrip && domain.host && (
          <motion.div
            layout
            transition={SPRING_TAB}
            className={`studio-pill active ${editingUrl ? 'is-editing-url' : ''}`}
          >
            <motion.span
              layoutId="studio-active-bg"
              className="studio-active-bg"
              transition={SPRING_TAB}
              aria-hidden="true"
            />
            {!editingUrl && (
              <motion.span
                layoutId="studio-active-line"
                className="studio-active-line"
                transition={SPRING_TAB}
                aria-hidden="true"
              />
            )}
            {editingUrl ? (
              <form className="inline-url-form" onSubmit={submitUrl}>
                <span className="inline-url-icon" aria-hidden="true">
                  {domain.secure ? <Lock size={10} /> : <Globe size={10} />}
                </span>
                <input
                  ref={urlInputRef}
                  type="text"
                  value={urlInput}
                  onChange={e => setUrlInput(e.target.value)}
                  onBlur={() => setEditingUrl(false)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') {
                      setEditingUrl(false);
                      setUrlInput(liveUrl);
                    }
                  }}
                  aria-label="Address"
                  spellCheck={false}
                />
              </form>
            ) : (
              <button
                type="button"
                className="inline-domain-btn"
                onClick={openUrlEditor}
                title={liveUrl}
              >
                <span className="inline-url-icon" aria-hidden="true">
                  {domain.secure ? <Lock size={10} /> : <Globe size={10} />}
                </span>
                <span>{domain.host}</span>
              </button>
            )}
          </motion.div>
        )}

        <motion.button
          type="button"
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.92 }}
          className="tab-add-btn"
          onClick={onAddStudio}
          title="Add studio"
          aria-label="Add studio"
        >
          <Plus size={13.5} />
        </motion.button>
      </nav>

      <div className="topbar-drag-spacer" />

      <div className="topbar-actions">
        <AnimatePresence>
          {state.update?.updateAvailable && (
            <motion.button
              key="upd"
              type="button"
              initial={{ scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.85, opacity: 0 }}
              whileTap={{ scale: 0.94 }}
              className="topbar-chip update"
              onClick={() => onOpenSettings('about')}
              title={`Update available (${state.update.latestVersion})`}
            >
              <ArrowUpCircle size={12} />
              <span>Update</span>
            </motion.button>
          )}

          {state.agentsPaused && (
            <motion.button
              key="paused"
              type="button"
              initial={{ scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.85, opacity: 0 }}
              whileTap={{ scale: 0.94 }}
              className="topbar-chip paused"
              onClick={onTogglePause}
              title="Resume agents"
            >
              <PlayCircle size={12} />
              <span>Paused</span>
            </motion.button>
          )}
        </AnimatePresence>

        <div className="action-cluster">
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            className="icon-btn"
            onClick={onOpenPalette}
            title="Command Palette (Ctrl+K)"
            aria-label="Command Palette"
          >
            <Search size={14} />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            className={`icon-btn ${bottomOpen ? 'is-on' : ''}`}
            onClick={onToggleBottom}
            title="Notes (Ctrl+J)"
            aria-label="Toggle notes"
            aria-pressed={bottomOpen}
          >
            <NotesDrawerIcon open={bottomOpen} />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            className="icon-btn"
            onClick={onToggleDevtools}
            title="DevTools"
            aria-label="DevTools"
          >
            <Code2 size={14} />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            className={`icon-btn ${hudOpen ? 'is-on' : ''} ${activeLeases > 0 ? 'has-badge' : ''}`}
            onClick={onToggleHud}
            title={activeLeases > 0 ? `Activity (${activeLeases} active)` : 'Activity'}
            aria-label="Activity"
            aria-pressed={hudOpen}
          >
            <ActivityPulseIcon live={activeLeases > 0 || hudOpen} />
            {activeLeases > 0 && <span className="icon-badge-count">{activeLeases}</span>}
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            className="icon-btn"
            onClick={() => onOpenSettings('appearance')}
            title="Settings (Ctrl+,)"
            aria-label="Settings"
          >
            <GearIcon />
          </motion.button>
        </div>

        <div className="window-buttons">
          <button type="button" onClick={() => onWindowAction('minimize')} aria-label="Minimize">
            <Minus size={13} />
          </button>
          <button type="button" onClick={() => onWindowAction('maximize')} aria-label="Maximize">
            <Maximize2 size={11} />
          </button>
          <button
            type="button"
            className="win-close"
            onClick={() => onWindowAction('close')}
            aria-label="Close"
          >
            <X size={13.5} />
          </button>
        </div>
      </div>
    </header>
  );
}
