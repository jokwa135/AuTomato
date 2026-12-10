import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ActivityHud } from './components/ActivityHud';
import { AssetShelf } from './components/AssetShelf';
import { CanvasHeader } from './components/CanvasHeader';
import { CommandPalette } from './components/CommandPalette';
import { NotesPanel } from './components/NotesPanel';
import { SettingsDialog, type SettingsTab } from './components/SettingsDialog';
import { SleepingScene } from './components/SleepingScene';
import { TopBar } from './components/TopBar';
import { SPRING_MICRO } from './motion';
import { clamp, DEFAULT_LAYOUT, sizeLimits, themeTokens } from './theme';
import type { ActivityEntry, AssetItem, AutomatoState, LayoutPrefs } from './types';

interface DragState {
  key: 'sidebarWidth' | 'bottomHeight';
  startX: number;
  startY: number;
  startValue: number;
  original: LayoutPrefs;
  token: number;
}

const NOTES_STORAGE_KEY = 'automato:notes:v1';

export function App() {
  const [state, setState] = useState<AutomatoState | null>(null);
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [source, setSource] = useState<'assets' | 'downloads'>('assets');
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [hudOpen, setHudOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [toast, setToast] = useState<string | null>(null);
  const [promptText, setPromptText] = useState(() => {
    try {
      return localStorage.getItem(NOTES_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const [resizeBg, setResizeBg] = useState('');
  const [overlayBg, setOverlayBg] = useState('');
  const [focusUrlSignal, setFocusUrlSignal] = useState(0);
  const [isResizing, setIsResizing] = useState(false);
  const [winSize, setWinSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [localLayout, setLocalLayout] = useState<LayoutPrefs>(DEFAULT_LAYOUT);

  const surfaceRef = useRef<HTMLDivElement>(null);
  const lastBoundsRef = useRef('');
  const boundsRafRef = useRef<number | null>(null);
  const drawerAnimRef = useRef<{ token: number; timer: number | null } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const nextDragTokenRef = useRef(1);
  const lastAssetsRevRef = useRef(-1);
  const toastTimerRef = useRef<number | null>(null);

  const updateNotes = useCallback((next: string) => {
    setPromptText(next);
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, next);
    } catch {}
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const run = useCallback(
    async <T = unknown>(command: string, args?: Record<string, unknown>): Promise<T | undefined> => {
      try {
        return await window.automato.command<T>(command, args);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        showToast(msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
        return undefined;
      }
    },
    [showToast]
  );

  const refreshAssets = useCallback(async () => {
    const items = await run<AssetItem[]>('assets');
    if (items) setAssets(items);
  }, [run]);

  useEffect(() => {
    const offState = window.automato.onState(next => {
      setState(next);
      if (!dragRef.current) setLocalLayout(next.layout);
      if (next.assetsRevision !== lastAssetsRevRef.current) {
        lastAssetsRevRef.current = next.assetsRevision;
        void refreshAssets();
      }
    });
    const offAct = window.automato.onActivity(entries => setActivity(entries));
    const offUi = window.automato.onUiAction(action => {
      if (action.type === 'settings') {
        setPaletteOpen(false);
        setSettingsTab((action.tab as SettingsTab) || 'appearance');
        setSettingsOpen(action.open !== false);
      } else if (action.type === 'palette') {
        setSettingsOpen(false);
        setPaletteOpen(action.open !== false);
      } else if (action.type === 'hud') {
        setHudOpen(action.open !== false);
      } else if (action.type === 'focus-url') {
        setSettingsOpen(false);
        setPaletteOpen(false);
        setFocusUrlSignal(n => n + 1);
      } else if (action.type === 'close-modals') {
        setSettingsOpen(false);
        setPaletteOpen(false);
      }
    });

    void run<AutomatoState>('status').then(s => {
      if (s) {
        setState(s);
        setLocalLayout(s.layout);
        lastAssetsRevRef.current = s.assetsRevision;
        void refreshAssets();
      }
    });
    void run<ActivityEntry[]>('activity', { limit: 60 }).then(a => {
      if (a) setActivity(a);
    });

    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => setSystemDark(mq.matches);
    const onResize = () => setWinSize({ w: window.innerWidth, h: window.innerHeight });
    mq.addEventListener('change', onScheme);
    window.addEventListener('resize', onResize);

    return () => {
      offState();
      offAct();
      offUi();
      mq.removeEventListener('change', onScheme);
      window.removeEventListener('resize', onResize);
    };
  }, [run, refreshAssets]);

  useLayoutEffect(() => {
    if (!state) return;
    const tokens = themeTokens(state.appearance, systemDark);
    for (const [k, v] of Object.entries(tokens)) {
      document.documentElement.style.setProperty(k, v);
    }
  }, [state?.appearance, systemDark]);

  const limits = useMemo(() => sizeLimits(winSize.w, winSize.h, 46), [winSize.w, winSize.h]);
  const sidebarPx = clamp(localLayout.sidebarWidth, limits.sidebarWidth);
  const bottomPx = clamp(localLayout.bottomHeight, limits.bottomHeight);

  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-width', `${sidebarPx}px`);
    document.documentElement.style.setProperty('--bottom-height', `${bottomPx}px`);
  }, [sidebarPx, bottomPx]);

  const flushBounds = useCallback(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const val = {
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height)
    };
    const sig = `${val.x},${val.y},${val.width},${val.height}`;
    if (sig !== lastBoundsRef.current) {
      lastBoundsRef.current = sig;
      window.automato.bounds(val);
    }
  }, []);

  const sendBounds = useCallback(() => {
    // During a freeze-framed drawer spring or pointer drag, defer live WebContentsView reflow until settle.
    if (drawerAnimRef.current || dragRef.current) return;
    if (boundsRafRef.current !== null) return;
    boundsRafRef.current = requestAnimationFrame(() => {
      boundsRafRef.current = null;
      flushBounds();
    });
  }, [flushBounds]);

  // Freeze-frame the native WebContentsView into a fast GPU JPEG during drawer open/close springs
  // so Framer Motion runs at locked 60-120fps without triggering 30x Chromium page reflows.
  const runSmoothDrawerToggle = useCallback(
    async (mutate: () => void) => {
      if (dragRef.current || paletteOpen || settingsOpen) {
        mutate();
        return;
      }
      if (drawerAnimRef.current?.timer) {
        window.clearTimeout(drawerAnimRef.current.timer);
      }
      const token = nextDragTokenRef.current++;
      const activeAnim = { token, timer: null as number | null };
      drawerAnimRef.current = activeAnim;
      try {
        const img = await window.automato.resize('begin', token);
        if (drawerAnimRef.current?.token !== token) {
          await window.automato.resize('end', token).catch(() => {});
          return;
        }
        if (img) {
          // Pre-decode the freeze-frame texture off the main paint path before starting the Framer Motion spring.
          try {
            const pre = new Image();
            pre.src = img;
            await pre.decode();
          } catch {}
          if (drawerAnimRef.current?.token !== token) {
            await window.automato.resize('end', token).catch(() => {});
            return;
          }
          setResizeBg(`url("${img}")`);
        }
      } catch {}

      // Wait one animation frame so the pre-decoded snapshot is painted before Framer Motion begins springing.
      requestAnimationFrame(() => {
        if (drawerAnimRef.current?.token !== token) return;
        mutate();
      });

      activeAnim.timer = window.setTimeout(async () => {
        if (drawerAnimRef.current?.token !== token) return;
        drawerAnimRef.current = null;
        flushBounds();
        await window.automato.resize('end', token).catch(() => {});
        setResizeBg('');
        requestAnimationFrame(() => flushBounds());
      }, 330);
    },
    [flushBounds, paletteOpen, settingsOpen]
  );

  const toggleSidebarSmooth = useCallback(() => {
    const next = !localLayout.sidebar;
    void runSmoothDrawerToggle(() => {
      setLocalLayout(prev => ({ ...prev, sidebar: next }));
      void run('panels', { sidebar: next });
    });
  }, [localLayout.sidebar, run, runSmoothDrawerToggle]);

  const toggleBottomSmooth = useCallback(() => {
    const next = !localLayout.bottom;
    void runSmoothDrawerToggle(() => {
      setLocalLayout(prev => ({ ...prev, bottom: next }));
      void run('panels', { bottom: next });
    });
  }, [localLayout.bottom, run, runSmoothDrawerToggle]);

  const toggleHudSmooth = useCallback(() => {
    void runSmoothDrawerToggle(() => {
      setHudOpen(v => !v);
    });
  }, [runSmoothDrawerToggle]);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const ro = new ResizeObserver(sendBounds);
    ro.observe(el);
    window.addEventListener('resize', sendBounds);
    flushBounds();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sendBounds);
      if (boundsRafRef.current !== null) {
        cancelAnimationFrame(boundsRafRef.current);
        boundsRafRef.current = null;
      }
    };
  }, [sendBounds, flushBounds, hudOpen, localLayout.sidebar, localLayout.bottom, state?.tabs.length]);

  useEffect(() => {
    const active = paletteOpen || settingsOpen;
    if (!active) setOverlayBg('');
    void run<{ active: boolean; snapshot?: string | null }>('overlay', { active }).then(res => {
      if (active && res?.snapshot) {
        setOverlayBg(`url("${res.snapshot}")`);
      } else if (!active) {
        setOverlayBg('');
      }
    });
  }, [paletteOpen, settingsOpen, run]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setSettingsOpen(false);
        setPaletteOpen(v => !v);
      } else if (e.key === ',') {
        e.preventDefault();
        setPaletteOpen(false);
        setSettingsTab('appearance');
        setSettingsOpen(true);
      } else if (key === 'l') {
        e.preventDefault();
        setFocusUrlSignal(n => n + 1);
      } else if (key === 'b') {
        e.preventDefault();
        toggleSidebarSmooth();
      } else if (key === 'j') {
        e.preventDefault();
        toggleBottomSmooth();
      } else if (key >= '1' && key <= '9' && state) {
        const target = state.studios[Number(key) - 1];
        if (target) {
          e.preventDefault();
          void run('switch', { studio: target.id });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSidebarSmooth, toggleBottomSmooth, state, run]);

  const startResize = useCallback(
    async (key: DragState['key'], e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || dragRef.current) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const token = nextDragTokenRef.current++;
      const active: DragState = {
        key,
        startX: e.clientX,
        startY: e.clientY,
        startValue: localLayout[key],
        original: { ...localLayout },
        token
      };
      dragRef.current = active;
      setIsResizing(true);
      document.body.style.setProperty('--resize-cursor', key === 'sidebarWidth' ? 'col-resize' : 'row-resize');
      document.body.classList.add('resizing');
      try {
        const img = await window.automato.resize('begin', token);
        if (dragRef.current !== active) {
          await window.automato.resize('end', token);
          return;
        }
        if (img) setResizeBg(`url("${img}")`);
      } catch {}

      const onMove = (ev: PointerEvent) => {
        if (!dragRef.current) return;
        const d = dragRef.current;
        const delta = d.key === 'sidebarWidth' ? ev.clientX - d.startX : (ev.clientY - d.startY) * -1;
        const lim = sizeLimits(window.innerWidth, window.innerHeight, 46);
        const nextVal = clamp(d.startValue + delta, lim[d.key]);
        setLocalLayout(prev => ({ ...prev, [d.key]: nextVal }));
      };

      const finish = async (cancel = false) => {
        if (!dragRef.current) return;
        const ending = dragRef.current;
        dragRef.current = null;
        setIsResizing(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('blur', onBlur);
        document.body.classList.remove('resizing');
        flushBounds();
        await window.automato.resize('end', ending.token);
        setResizeBg('');
        requestAnimationFrame(() => flushBounds());
        if (cancel) {
          setLocalLayout(ending.original);
        } else {
          setLocalLayout(curr => {
            void run('panels', curr as unknown as Record<string, unknown>);
            return curr;
          });
        }
      };

      const onUp = () => void finish(false);
      const onBlur = () => void finish(false);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('blur', onBlur);
    },
    [localLayout, run]
  );

  const resetResize = useCallback(
    (key: DragState['key']) => {
      const next = { ...localLayout, [key]: DEFAULT_LAYOUT[key] };
      setLocalLayout(next);
      void run('panels', next as unknown as Record<string, unknown>);
    },
    [localLayout, run]
  );

  const activeTabs = useMemo(
    () => (state ? state.tabs.filter(t => t.studio === state.active) : []),
    [state]
  );
  const selectedTab = useMemo(() => activeTabs.find(t => t.active), [activeTabs]);
  const activeStudioInfo = useMemo(
    () => state?.studios.find(s => s.id === state.active),
    [state]
  );

  if (!state) return null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="app-shell">
        <TopBar
          state={state}
          sidebarOpen={localLayout.sidebar}
          bottomOpen={localLayout.bottom}
          hudOpen={hudOpen}
          activeStudioInfo={activeStudioInfo}
          selectedTab={selectedTab}
          focusUrlSignal={focusUrlSignal}
          onToggleSidebar={toggleSidebarSmooth}
          onToggleBottom={toggleBottomSmooth}
          onBack={() => void run('back')}
          onForward={() => void run('forward')}
          onReload={() => void run('reload')}
          onNavigate={url => void run('navigate', { url })}
          onToggleDevtools={() => void run('devtools')}
          onSwitch={id => void run('switch', { studio: id })}
          onSuspend={(id, name) => {
            void run('suspend', { studio: id }).then(res => {
              if (res) showToast(`${name} is sleeping`);
            });
          }}
          onAddStudio={() => {
            setSettingsTab('studios');
            setSettingsOpen(true);
          }}
          onToggleHud={toggleHudSmooth}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenSettings={t => {
            setSettingsTab((t as SettingsTab) || 'appearance');
            setSettingsOpen(true);
          }}
          onTogglePause={() => {
            void run(state.agentsPaused ? 'resume-agents' : 'pause-agents').then(() =>
              showToast(state.agentsPaused ? 'Agents resumed' : 'Agents paused')
            );
          }}
          onWindowAction={action => void run('window', { action })}
        />

        <main className="main-track">
          <AnimatePresence initial={false}>
            {localLayout.sidebar && (
              <AssetShelf
                key="asset-shelf"
                width={sidebarPx}
                resizing={isResizing}
                items={assets}
                source={source}
                onSourceChange={setSource}
                onAddAssets={() => {
                  void window.automato
                    .choose()
                    .then(() => refreshAssets())
                    .catch(e => showToast(String(e)));
                }}
                onImportPaths={paths => {
                  void run('import', { files: paths }).then(res => {
                    if (res) {
                      showToast(`Added ${paths.length} ${paths.length === 1 ? 'file' : 'files'}`);
                      void refreshAssets();
                    }
                  });
                }}
                onAttach={(filePath, name) => {
                  void window.automato
                    .attach(filePath)
                    .then(() => showToast(`Attached ${name}`))
                    .catch(e => showToast(e instanceof Error ? e.message : String(e)));
                }}
                onOpenFolder={src => void window.automato.folder(src)}
                onStartResize={e => void startResize('sidebarWidth', e)}
                onResetResize={() => resetResize('sidebarWidth')}
              />
            )}
          </AnimatePresence>

          <div className="canvas-column">
            <section className={`canvas-frame ${activeStudioInfo?.leasedBy ? 'is-leased' : ''}`}>
              <CanvasHeader
                tabs={activeTabs}
                selectedTab={selectedTab}
                onReload={() => void run('reload')}
                onSelectTab={id => void run('select-tab', { id })}
                onCloseTab={id => void run('close-tab', { id })}
              />

              <div
                id="surface"
                ref={surfaceRef}
                className="surface-slot"
                style={resizeBg || overlayBg ? { backgroundImage: resizeBg || overlayBg } : undefined}
                aria-label="Website"
              >
                <AnimatePresence>
                  {!selectedTab && activeStudioInfo?.suspended && (
                    <SleepingScene
                      studioId={activeStudioInfo.id}
                      studioName={activeStudioInfo.name}
                      studioIcon={activeStudioInfo.icon}
                      onWake={() => void run('switch', { studio: activeStudioInfo.id })}
                    />
                  )}
                </AnimatePresence>
              </div>
            </section>

            <AnimatePresence initial={false}>
              {localLayout.bottom && (
                <NotesPanel
                  key="notes-panel"
                  height={bottomPx}
                  resizing={isResizing}
                  value={promptText}
                  onChange={updateNotes}
                  onClose={toggleBottomSmooth}
                  onStartResize={e => void startResize('bottomHeight', e)}
                  onResetResize={() => resetResize('bottomHeight')}
                />
              )}
            </AnimatePresence>
          </div>

          <AnimatePresence initial={false}>
            {hudOpen && (
              <ActivityHud
                key="activity-hud"
                studios={state.studios}
                agentsPaused={state.agentsPaused}
                activity={activity}
                onClose={toggleHudSmooth}
                onTogglePause={() => void run(state.agentsPaused ? 'resume-agents' : 'pause-agents')}
                onReleaseStudio={id => void run('release', { studio: id, force: true })}
                onReleaseAll={() => void run('release-all')}
              />
            )}
          </AnimatePresence>
        </main>

        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast}
              initial={{ opacity: 0, y: 14, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={SPRING_MICRO}
              className="floating-toast"
              role="status"
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>

        <CommandPalette
          open={paletteOpen}
          state={state}
          onClose={() => setPaletteOpen(false)}
          onSwitchStudio={id => void run('switch', { studio: id })}
          onSuspendStudio={(id, name) => {
            void run('suspend', { studio: id }).then(res => {
              if (res) showToast(`${name} is sleeping`);
            });
          }}
          onToggleSidebar={toggleSidebarSmooth}
          onToggleBottom={toggleBottomSmooth}
          onToggleDevtools={() => void run('devtools')}
          onToggleHud={toggleHudSmooth}
          onTogglePause={() => void run(state.agentsPaused ? 'resume-agents' : 'pause-agents')}
          onReleaseAll={() => void run('release-all')}
          onOpenSettings={t => {
            setSettingsTab((t as SettingsTab) || 'appearance');
            setSettingsOpen(true);
          }}
          onCheckUpdates={() => {
            void run('check-updates', { silent: false }).then(() => showToast('Checked for updates'));
          }}
        />

        <SettingsDialog
          open={settingsOpen}
          tab={settingsTab}
          onTabChange={setSettingsTab}
          state={state}
          systemDark={systemDark}
          onClose={() => setSettingsOpen(false)}
          onRunCommand={run}
        />
      </div>
    </MotionConfig>
  );
}
