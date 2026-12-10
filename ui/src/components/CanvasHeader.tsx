import { AlertTriangle, RotateCw, X } from 'lucide-react';
import type { TabInfo } from '../types';

interface CanvasHeaderProps {
  tabs: TabInfo[];
  selectedTab?: TabInfo;
  onReload: () => void;
  onSelectTab: (id: number) => void;
  onCloseTab: (id: number) => void;
}

export function CanvasHeader({
  tabs,
  selectedTab,
  onReload,
  onSelectTab,
  onCloseTab
}: CanvasHeaderProps) {
  const showBanner = Boolean(selectedTab?.crashed || selectedTab?.authState === 'signed_out');
  const showTabs = tabs.length > 1;
  const showLoading = Boolean(selectedTab?.loading);

  if (!showBanner && !showTabs && !showLoading) return null;

  return (
    <div className="canvas-overlay-top">
      {showLoading && <div className="loading-hairline" aria-hidden="true" />}

      {showBanner && (
        <div className="canvas-alert-bar" role="status">
          <span className="canvas-alert-msg">
            <AlertTriangle size={12} />
            <span>
              {selectedTab?.crashed
                ? 'This studio tab crashed.'
                : 'Sign in required to continue in this studio.'}
            </span>
          </span>
          {selectedTab?.crashed && (
            <button type="button" className="alert-action-btn" onClick={onReload}>
              <RotateCw size={11} />
              <span>Reload</span>
            </button>
          )}
        </div>
      )}

      {showTabs && (
        <nav id="tabs" className="popup-tabs" aria-label="Studio tabs">
          {tabs.map(tab => (
            <div key={tab.id} className={`popup-tab ${tab.active ? 'active' : ''}`}>
              <button type="button" className="popup-tab-label" onClick={() => onSelectTab(tab.id)}>
                {tab.owner && <span className="tab-owner">{tab.owner}</span>}
                <span>{tab.title || 'Loading…'}</span>
              </button>
              <button
                type="button"
                className="close-tab"
                aria-label={`Close ${tab.title || 'tab'}`}
                onClick={() => onCloseTab(tab.id)}
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </nav>
      )}
    </div>
  );
}
