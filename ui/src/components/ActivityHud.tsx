import { Lock, PauseCircle, PlayCircle, Unlock, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SPRING_DRAWER, SPRING_MICRO } from '../motion';
import type { ActivityEntry, StudioInfo } from '../types';

interface ActivityHudProps {
  studios: StudioInfo[];
  agentsPaused: boolean;
  activity: ActivityEntry[];
  onClose: () => void;
  onTogglePause: () => void;
  onReleaseStudio: (studioId: string) => void;
  onReleaseAll: () => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function ActivityHud({
  studios,
  agentsPaused,
  activity,
  onClose,
  onTogglePause,
  onReleaseStudio,
  onReleaseAll
}: ActivityHudProps) {
  const leasedStudios = studios.filter(s => s.leasedByAll.length > 0);
  const recent = [...activity].reverse();

  return (
    <motion.aside
      initial={{ width: 0, opacity: 0, x: 22, marginLeft: 0 }}
      animate={{ width: 296, opacity: 1, x: 0, marginLeft: 8 }}
      exit={{ width: 0, opacity: 0, x: 22, marginLeft: 0 }}
      transition={SPRING_DRAWER}
      className="hud-shell"
      aria-label="Activity"
    >
      <div className="hud-inner">
        <div className="hud-header">
          <div className="hud-title">
            <span className={`hud-status-dot ${agentsPaused ? 'paused' : 'live'}`} />
            <strong>Activity</strong>
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            className="tool-btn"
            onClick={onClose}
            aria-label="Close Activity"
          >
            <X size={13.5} />
          </motion.button>
        </div>

        <div className="hud-controls">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            className={`hud-action-btn ${agentsPaused ? 'primary' : 'danger'}`}
            onClick={onTogglePause}
          >
            {agentsPaused ? <PlayCircle size={13} /> : <PauseCircle size={13} />}
            <span>{agentsPaused ? 'Resume' : 'Pause'}</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            className="hud-action-btn"
            disabled={!leasedStudios.length}
            onClick={onReleaseAll}
          >
            <Unlock size={12} />
            <span>Release all</span>
          </motion.button>
        </div>

        <AnimatePresence initial={false}>
          {leasedStudios.length > 0 && (
            <motion.section
              key="leases"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={SPRING_MICRO}
              className="hud-section"
            >
              <div className="hud-section-head">
                <span>Active leases</span>
                <span className="hud-count">{leasedStudios.length}</span>
              </div>
              <div className="lease-list">
                {leasedStudios.map(studio => (
                  <motion.div
                    key={studio.id}
                    layout
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={SPRING_MICRO}
                    className="lease-card"
                  >
                    <div className="lease-info">
                      <Lock size={11.5} className="lease-icon" />
                      <div className="lease-text">
                        <strong>{studio.name}</strong>
                        <small>
                          {studio.leasedByAll.join(', ')} · {studio.leaseSeconds}s
                        </small>
                      </div>
                    </div>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      className="release-btn"
                      onClick={() => onReleaseStudio(studio.id)}
                    >
                      Release
                    </motion.button>
                  </motion.div>
                ))}
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        <section className="hud-section hud-feed-section">
          <div className="hud-section-head">
            <span>Timeline</span>
            <span className="hud-count">{recent.length}</span>
          </div>
          {!recent.length ? (
            <p className="hud-empty">No recent events</p>
          ) : (
            <div className="activity-feed">
              {recent.map((entry, idx) =>
                idx < 10 ? (
                  <motion.div
                    key={entry.id}
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ ...SPRING_MICRO, delay: idx * 0.015 }}
                    className={`activity-row ${entry.ok ? 'ok' : 'err'}`}
                  >
                    <span className="activity-dot" aria-hidden="true" />
                    <div className="activity-body">
                      <div className="activity-top">
                        <span className="activity-cmd">{entry.command}</span>
                        <span className="activity-ms">{entry.ms}ms</span>
                      </div>
                      <div className="activity-sub">
                        <span>
                          {entry.studio}
                          {entry.owner ? ` · ${entry.owner}` : ''}
                        </span>
                        <span className="activity-time">{formatTime(entry.ts)}</span>
                      </div>
                      {entry.error && <div className="activity-err">{entry.error}</div>}
                    </div>
                  </motion.div>
                ) : (
                  <div key={entry.id} className={`activity-row ${entry.ok ? 'ok' : 'err'}`}>
                    <span className="activity-dot" aria-hidden="true" />
                    <div className="activity-body">
                      <div className="activity-top">
                        <span className="activity-cmd">{entry.command}</span>
                        <span className="activity-ms">{entry.ms}ms</span>
                      </div>
                      <div className="activity-sub">
                        <span>
                          {entry.studio}
                          {entry.owner ? ` · ${entry.owner}` : ''}
                        </span>
                        <span className="activity-time">{formatTime(entry.ts)}</span>
                      </div>
                      {entry.error && <div className="activity-err">{entry.error}</div>}
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </section>
      </div>
    </motion.aside>
  );
}
