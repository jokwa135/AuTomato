import {
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  Coffee,
  FolderOpen,
  Globe,
  Info,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Sliders,
  Star,
  Trash2,
  X
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SPRING_MICRO, SPRING_MODAL, SPRING_TAB } from '../motion';
import { FONTS, mixHex, THEMES, themeTokens } from '../theme';
import type { AutomatoState, StorageInfo } from '../types';
import { AutomatoMark } from './AutomatoMark';
import { RangeSlider, SettingLabel, ToggleSwitch } from './Controls';
import { StudioIcon } from './StudioIcon';

export type SettingsTab = 'appearance' | 'studios' | 'automation' | 'notifications' | 'storage' | 'about';

interface SettingsDialogProps {
  open: boolean;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  state: AutomatoState;
  systemDark: boolean;
  onClose: () => void;
  onRunCommand: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

export function SettingsDialog({
  open,
  tab,
  onTabChange,
  state,
  systemDark,
  onClose,
  onRunCommand
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [addingStudio, setAddingStudio] = useState(false);
  const [editingStudioId, setEditingStudioId] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newShareable, setNewShareable] = useState(true);

  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editShareable, setEditShareable] = useState(true);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setStatusMsg('');
      setAddingStudio(false);
      setEditingStudioId(null);
      dlg.showModal();
      requestAnimationFrame(() => dlg.focus());
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    if (open && tab === 'storage') {
      window.automato.storageInfo().then(setStorageInfo).catch(e => setStatusMsg(String(e)));
    }
  }, [open, tab]);

  const darkActive = state.appearance.mode === 'dark' || (state.appearance.mode === 'system' && systemDark);
  const tokens = themeTokens(state.appearance, systemDark);

  const saveAppearance = async (patch: Record<string, unknown>) => {
    await onRunCommand('appearance', patch);
  };

  const handleAddStudio = async (e: FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    const id = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28);
    const rawUrl = newUrl.trim();
    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    if (!id || !name || !rawUrl) {
      setStatusMsg('Enter a name and URL.');
      return;
    }
    const res = await onRunCommand('studio-save', { id, name, url, shareable: newShareable, enabled: true });
    if (res) {
      setNewName('');
      setNewUrl('');
      setAddingStudio(false);
      setStatusMsg('');
    }
  };

  const startEditStudio = (st: AutomatoState['studios'][number]) => {
    setAddingStudio(false);
    setEditingStudioId(st.id);
    setEditName(st.name);
    setEditUrl(st.url);
    setEditShareable(st.shareable !== false);
    setStatusMsg('');
  };

  const handleSaveEditStudio = async (e: FormEvent, st: AutomatoState['studios'][number]) => {
    e.preventDefault();
    const name = editName.trim();
    const rawUrl = editUrl.trim();
    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    if (!name || !rawUrl) {
      setStatusMsg('Enter a name and URL.');
      return;
    }
    const res = await onRunCommand('studio-save', {
      id: st.id,
      name,
      url,
      shareable: editShareable,
      enabled: st.enabled !== false
    });
    if (res) {
      setEditingStudioId(null);
      setStatusMsg('');
    }
  };

  const handleMoveStudio = async (index: number, delta: -1 | 1) => {
    const list = state.allStudios || state.studios;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= list.length) return;
    const order = list.map(s => s.id);
    [order[index], order[nextIdx]] = [order[nextIdx], order[index]];
    await onRunCommand('studio-reorder', { order });
  };

  const handleChangeFolder = async () => {
    try {
      const folder = await window.automato.chooseStorage();
      if (!folder) return;
      const res = await window.automato.saveStorage(folder);
      if (!res.canceled) setStatusMsg('Restarting to copy workspace…');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      await onRunCommand('check-updates', { silent: false });
    } finally {
      setCheckingUpdates(false);
    }
  };

  const navItems: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'studios', label: 'Studios', icon: Globe },
    { id: 'automation', label: 'General', icon: Sliders },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'storage', label: 'Storage', icon: FolderOpen },
    { id: 'about', label: 'About', icon: Info }
  ];

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="modal-dialog settings-dialog"
      aria-labelledby="settings-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
    >
      <motion.div
        key={open ? 'open' : 'closed'}
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={SPRING_MODAL}
        className="settings-shell"
      >
        <aside className="settings-nav">
          <h1 id="settings-title" className="settings-heading">
            Settings
          </h1>
          <nav aria-label="Settings">
            {navItems.map(item => {
              const Icon = item.icon;
              const isActive = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`settings-nav-btn ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    onTabChange(item.id);
                    setStatusMsg('');
                  }}
                >
                  {isActive && (
                    <motion.span
                      layoutId="settings-nav-pill"
                      className="settings-nav-pill"
                      transition={SPRING_TAB}
                      aria-hidden="true"
                    />
                  )}
                  <Icon size={14} className="nav-ic" />
                  <span className="nav-lbl">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="settings-main">
          <header className="settings-header">
            <h2>{navItems.find(n => n.id === tab)?.label}</h2>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              className="tool-btn"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close settings"
            >
              <X size={15} />
            </motion.button>
          </header>

          <div className="settings-body">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                className="settings-pane"
              >
                {tab === 'appearance' && (
                  <div className="settings-stack">
                    <div className="card-group">
                      <div className="setting-row">
                        <span>Mode</span>
                        <div className="segmented">
                          {(['system', 'light', 'dark'] as const).map(m => (
                            <button
                              key={m}
                              type="button"
                              className={state.appearance.mode === m ? 'active' : ''}
                              onClick={() => saveAppearance({ mode: m })}
                            >
                              {state.appearance.mode === m && (
                                <motion.span
                                  layoutId="appearance-mode-pill"
                                  className="segmented-pill-bg"
                                  transition={SPRING_TAB}
                                  aria-hidden="true"
                                />
                              )}
                              <span className="segmented-label">{m[0].toUpperCase() + m.slice(1)}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="theme-grid" role="radiogroup" aria-label="Theme">
                      {(Object.entries(THEMES) as [keyof typeof THEMES, (typeof THEMES)[keyof typeof THEMES]][]).map(
                        ([id, t]) => {
                          const [bg, ink, accent, secondary] = t[darkActive ? 'dark' : 'light'];
                          const active = state.appearance.theme === id;
                          const cardBg = darkActive ? mixHex(bg, '#ffffff', 0.08) : '#ffffff';
                          const railBg = darkActive ? mixHex(bg, accent, 0.14) : mixHex(bg, accent, 0.08);
                          return (
                            <motion.button
                              key={id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              whileHover={{ y: -2 }}
                              whileTap={{ scale: 0.96 }}
                              transition={SPRING_MICRO}
                              className={`theme-swatch ${active ? 'active' : ''}`}
                              onClick={() =>
                                saveAppearance({
                                  theme: id,
                                  accent: null,
                                  background: null,
                                  foreground: null
                                })
                              }
                            >
                              <span className="swatch-preview" style={{ background: bg, borderColor: `${ink}24` }}>
                                <span className="swatch-bar" style={{ background: railBg }}>
                                  <i style={{ background: accent }} />
                                  <i style={{ background: secondary }} />
                                  <i style={{ background: `${ink}35` }} />
                                </span>
                                <span className="swatch-body">
                                  <span className="swatch-rail" style={{ background: railBg }} />
                                  <span className="swatch-card" style={{ background: cardBg, borderColor: `${ink}16` }}>
                                    <span className="swatch-line" style={{ background: `${ink}28` }} />
                                    <span className="swatch-accent-bar" style={{ background: accent }} />
                                  </span>
                                </span>
                                {active && (
                                  <motion.span
                                    layoutId="theme-check-badge"
                                    transition={SPRING_TAB}
                                    className="swatch-check"
                                    style={{ background: accent }}
                                  >
                                    <Check size={9} strokeWidth={3} />
                                  </motion.span>
                                )}
                              </span>
                              <span className="swatch-name">{t.name}</span>
                            </motion.button>
                          );
                        }
                      )}
                    </div>

                    <div className="card-group">
                      <label className="setting-row">
                        <span>Font</span>
                        <select
                          className="sota-select"
                          value={state.appearance.font}
                          onChange={e => saveAppearance({ font: e.target.value })}
                        >
                          {FONTS.map(f => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </label>

                      {(
                        [
                          ['accent', 'Accent', '--red'],
                          ['background', 'Background', '--shell'],
                          ['foreground', 'Foreground', '--ink']
                        ] as const
                      ).map(([key, label, tok]) => (
                        <div key={key} className="setting-row">
                          <span>{label}</span>
                          <label className="color-picker-pill">
                            <span className="color-dot" style={{ background: tokens[tok] }} />
                            <input
                              type="color"
                              className="color-input-native"
                              value={tokens[tok]}
                              aria-label={label}
                              onChange={e => saveAppearance({ [key]: e.target.value })}
                            />
                            <code>{tokens[tok].toUpperCase()}</code>
                          </label>
                        </div>
                      ))}
                    </div>

                    <div className="settings-row-end">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        className="secondary-btn"
                        onClick={() => saveAppearance({ reset: true })}
                      >
                        Reset
                      </motion.button>
                    </div>
                  </div>
                )}

                {tab === 'studios' && (
                  <div className="settings-stack">
                    <div className="card-group">
                      {(state.allStudios || state.studios).map((st, idx, arr) => {
                        const isEditing = editingStudioId === st.id;
                        return (
                          <motion.div key={st.id} layout transition={SPRING_TAB} className="studio-row-block">
                            <div className="setting-row">
                              <span className="studio-list-item" title={st.url}>
                                <StudioIcon id={st.id} icon={st.icon} size="md" />
                                <span className="studio-list-name">{st.name}</span>
                              </span>
                              <div className="studio-config-actions">
                                <div className="studio-hover-tools">
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.88 }}
                                    className="tool-btn"
                                    disabled={idx === 0}
                                    title="Move up"
                                    aria-label={`Move ${st.name} up`}
                                    onClick={() => void handleMoveStudio(idx, -1)}
                                  >
                                    <ArrowUp size={12} />
                                  </motion.button>
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.88 }}
                                    className="tool-btn"
                                    disabled={idx === arr.length - 1}
                                    title="Move down"
                                    aria-label={`Move ${st.name} down`}
                                    onClick={() => void handleMoveStudio(idx, 1)}
                                  >
                                    <ArrowDown size={12} />
                                  </motion.button>
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.88 }}
                                    className={`tool-btn ${isEditing ? 'is-on' : ''}`}
                                    title={`Edit ${st.name}`}
                                    aria-label={`Edit ${st.name}`}
                                    onClick={() => (isEditing ? setEditingStudioId(null) : startEditStudio(st))}
                                  >
                                    <Pencil size={12} />
                                  </motion.button>
                                  {!st.builtin && (
                                    <motion.button
                                      type="button"
                                      whileTap={{ scale: 0.88 }}
                                      className="tool-btn"
                                      title={`Remove ${st.name}`}
                                      aria-label={`Remove ${st.name}`}
                                      onClick={() => onRunCommand('studio-remove', { id: st.id })}
                                    >
                                      <Trash2 size={12} />
                                    </motion.button>
                                  )}
                                </div>
                                <ToggleSwitch
                                  checked={st.enabled !== false}
                                  ariaLabel={`Enable ${st.name}`}
                                  onChange={checked =>
                                    onRunCommand('studio-save', {
                                      id: st.id,
                                      name: st.name,
                                      url: st.url,
                                      enabled: checked
                                    })
                                  }
                                />
                              </div>
                            </div>

                            <AnimatePresence initial={false}>
                              {isEditing && (
                                <motion.form
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={SPRING_MICRO}
                                  className="inline-edit-studio"
                                  onSubmit={e => void handleSaveEditStudio(e, st)}
                                >
                                  <div className="inline-edit-fields">
                                    <input
                                      type="text"
                                      value={editName}
                                      onChange={e => setEditName(e.target.value)}
                                      placeholder="Name"
                                      aria-label="Studio name"
                                      required
                                    />
                                    <input
                                      type="url"
                                      value={editUrl}
                                      onChange={e => setEditUrl(e.target.value)}
                                      placeholder="https://"
                                      aria-label="Studio URL"
                                      required
                                    />
                                  </div>
                                  <div className="inline-edit-foot">
                                    <label className="inline-toggle-label">
                                      <ToggleSwitch
                                        checked={editShareable}
                                        ariaLabel="Shared tabs"
                                        onChange={setEditShareable}
                                      />
                                      <span>Shared tabs</span>
                                    </label>
                                    <div className="settings-row-end">
                                      <button
                                        type="button"
                                        className="secondary-btn"
                                        onClick={() => setEditingStudioId(null)}
                                      >
                                        Cancel
                                      </button>
                                      <button type="submit" className="primary-btn">
                                        Save
                                      </button>
                                    </div>
                                  </div>
                                </motion.form>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        );
                      })}
                    </div>

                    <AnimatePresence mode="wait" initial={false}>
                      {!addingStudio ? (
                        <motion.div
                          key="add-btn"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          className="settings-row-end"
                        >
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.96 }}
                            className="secondary-btn"
                            onClick={() => setAddingStudio(true)}
                          >
                            <Plus size={13} />
                            <span>Add studio</span>
                          </motion.button>
                        </motion.div>
                      ) : (
                        <motion.form
                          key="add-form"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={SPRING_MICRO}
                          className="card-group add-studio-form"
                          onSubmit={handleAddStudio}
                        >
                          <input
                            type="text"
                            placeholder="Name"
                            value={newName}
                            onChange={e => setNewName(e.target.value)}
                            required
                          />
                          <input
                            type="url"
                            placeholder="https://"
                            value={newUrl}
                            onChange={e => setNewUrl(e.target.value)}
                            required
                          />
                          <div className="setting-row">
                            <SettingLabel
                              label="Shared tabs"
                              tip="Allow multiple agents to open separate tabs in this studio."
                            />
                            <ToggleSwitch
                              checked={newShareable}
                              ariaLabel="Shared tabs"
                              onChange={setNewShareable}
                            />
                          </div>
                          <div className="settings-row-end">
                            <button type="button" className="secondary-btn" onClick={() => setAddingStudio(false)}>
                              Cancel
                            </button>
                            <button type="submit" className="primary-btn">
                              Add
                            </button>
                          </div>
                        </motion.form>
                      )}
                    </AnimatePresence>
                  </div>
                )}

                {tab === 'automation' && (
                  <div className="settings-stack">
                    <div className="card-group">
                      <div className="setting-row">
                        <SettingLabel
                          label="Auto-suspend idle tabs"
                          tip="Unloads inactive background tabs to free memory and GPU."
                        />
                        <ToggleSwitch
                          checked={state.suspendSettings.enabled}
                          ariaLabel="Auto-suspend idle tabs"
                          onChange={enabled => onRunCommand('suspend-settings', { enabled })}
                        />
                      </div>
                      <div className="setting-row">
                        <SettingLabel
                          label="Suspend timeout"
                          tip="Minutes of inactivity before an unleased background studio suspends."
                        />
                        <div className="slider-pair">
                          <RangeSlider
                            min={2}
                            max={60}
                            value={state.suspendSettings.idleMinutes}
                            disabled={!state.suspendSettings.enabled}
                            ariaLabel="Suspend timeout"
                            onChange={idleMinutes => onRunCommand('suspend-settings', { idleMinutes })}
                          />
                          <span className="slider-val">{state.suspendSettings.idleMinutes}m</span>
                        </div>
                      </div>
                    </div>

                    <div className="card-group">
                      <div className="setting-row">
                        <SettingLabel
                          label="System tray icon"
                          tip="Show quick controls in the Windows notification area."
                        />
                        <ToggleSwitch
                          checked={state.traySettings.enabled}
                          ariaLabel="System tray icon"
                          onChange={enabled => onRunCommand('tray-settings', { enabled })}
                        />
                      </div>
                      <div className="setting-row">
                        <SettingLabel
                          label="Close to tray"
                          tip="Keep running in the background when the window is closed."
                        />
                        <ToggleSwitch
                          checked={state.traySettings.closeToTray}
                          disabled={!state.traySettings.enabled}
                          ariaLabel="Close to tray"
                          onChange={closeToTray => onRunCommand('tray-settings', { closeToTray })}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {tab === 'notifications' && (
                  <div className="settings-stack">
                    <div className="card-group">
                      {(
                        [
                          ['enabled', 'Desktop notifications', 'Enable native system notifications.'],
                          ['authAlerts', 'Sign-in alerts', 'Notify when a studio redirects to a login page.'],
                          ['crashes', 'Crash alerts', 'Notify if a studio tab crashes and reloads.'],
                          ['agentAlerts', 'Agent alerts', 'Show notifications sent by agents.'],
                          ['downloads', 'Downloads', 'Notify when a studio download completes.'],
                          ['updates', 'Updates', 'Notify when a newer version of AuTomato is available.']
                        ] as const
                      ).map(([key, label, tip]) => (
                        <div key={key} className="setting-row">
                          <SettingLabel label={label} tip={tip} />
                          <ToggleSwitch
                            checked={state.notifSettings[key]}
                            disabled={key !== 'enabled' && !state.notifSettings.enabled}
                            ariaLabel={label}
                            onChange={checked => onRunCommand('notifications-settings', { [key]: checked })}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="settings-row-end">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        className="secondary-btn"
                        onClick={() =>
                          onRunCommand('notify', {
                            title: 'AuTomato',
                            body: 'Notifications are enabled.'
                          })
                        }
                      >
                        Test notification
                      </motion.button>
                    </div>
                  </div>
                )}

                {tab === 'storage' && (
                  <div className="settings-stack">
                    <div className="card-group">
                      <div className="setting-row">
                        <SettingLabel
                          label="Data folder"
                          tip="Stores studio sessions, assets, downloads, and preferences."
                        />
                      </div>
                      <code className="folder-path">{storageInfo?.dataDir || state.dataDir}</code>
                      <div className="storage-actions">
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.96 }}
                          className="secondary-btn"
                          onClick={() => window.automato.openStorage()}
                        >
                          Open
                        </motion.button>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.96 }}
                          className="secondary-btn"
                          disabled={storageInfo?.launchOverride || storageInfo?.restartPending}
                          onClick={handleChangeFolder}
                        >
                          Change…
                        </motion.button>
                      </div>
                    </div>
                  </div>
                )}

                {tab === 'about' && (
                  <div className="about-hero">
                    <motion.span
                      initial={{ scale: 0.9, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={SPRING_MODAL}
                      className="about-logo-frame"
                    >
                      <AutomatoMark size={44} ambient />
                    </motion.span>
                    <div className="about-meta">
                      <strong>AuTomato</strong>
                      <small className="row-sub">Version {state.version}</small>
                    </div>
                    <div className="about-actions">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        className="secondary-btn"
                        disabled={checkingUpdates}
                        onClick={handleCheckUpdates}
                      >
                        <RefreshCw size={12} className={checkingUpdates ? 'spin' : ''} />
                        <span>{checkingUpdates ? 'Checking…' : 'Check for updates'}</span>
                      </motion.button>
                      {state.update?.url && state.update.updateAvailable && (
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.96 }}
                          className="primary-btn"
                          onClick={() => window.automato.openExternal(state.update!.url!)}
                        >
                          Download {state.update.latestVersion}
                        </motion.button>
                      )}
                    </div>
                    {state.update && (
                      <p className="muted-copy">
                        {state.update.error
                          ? 'Update check unavailable right now.'
                          : state.update.updateAvailable
                            ? `Version ${state.update.latestVersion} is available.`
                            : 'Up to date.'}
                      </p>
                    )}
                    <div className="about-links">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        className="secondary-btn about-link-btn"
                        onClick={() => window.automato.openExternal('https://github.com/jokwa135/AuTomato')}
                      >
                        <Star size={13} />
                        <span>Star on GitHub</span>
                      </motion.button>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        className="secondary-btn about-link-btn"
                        onClick={() => window.automato.openExternal('https://buymeacoffee.com/jokwa135')}
                      >
                        <Coffee size={13} />
                        <span>Buy Me a Coffee</span>
                      </motion.button>
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {statusMsg && (
            <footer className="settings-status" role="status">
              {statusMsg}
            </footer>
          )}
        </div>
      </motion.div>
    </dialog>
  );
}
