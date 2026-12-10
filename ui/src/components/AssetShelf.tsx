import {
  FileText,
  Film,
  FolderOpen,
  LayoutGrid,
  List,
  Music,
  Paperclip,
  Plus,
  Search,
  UploadCloud
} from 'lucide-react';
import { motion } from 'motion/react';
import { useMemo, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { SPRING_DRAWER, SPRING_MICRO, SPRING_TAB } from '../motion';
import type { AssetItem } from '../types';
import { EmptyMediaGraphic } from './EmptyMediaGraphic';

interface AssetShelfProps {
  width: number;
  resizing: boolean;
  items: AssetItem[];
  source: 'assets' | 'downloads';
  onSourceChange: (src: 'assets' | 'downloads') => void;
  onAddAssets: () => void;
  onImportPaths: (paths: string[]) => void;
  onAttach: (filePath: string, name: string) => void;
  onOpenFolder: (source: 'assets' | 'downloads') => void;
  onStartResize: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onResetResize: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AssetShelf({
  width,
  resizing,
  items,
  source,
  onSourceChange,
  onAddAssets,
  onImportPaths,
  onAttach,
  onOpenFolder,
  onStartResize,
  onResetResize
}: AssetShelfProps) {
  const [search, setSearch] = useState('');
  const [studioFilter, setStudioFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [dragOver, setDragOver] = useState(false);

  const sourceItems = useMemo(() => items.filter(i => i.source === source), [items, source]);

  const studiosInDownloads = useMemo(() => {
    if (source !== 'downloads') return [];
    const set = new Set<string>();
    for (const item of sourceItems) if (item.studio) set.add(item.studio);
    return [...set];
  }, [source, sourceItems]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sourceItems.filter(item => {
      if (source === 'downloads' && studioFilter !== 'all' && item.studio !== studioFilter) return false;
      if (q && !`${item.name} ${item.studio || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sourceItems, source, studioFilter, search]);

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files.map(f => window.automato.getFilePath(f)).filter(Boolean);
    if (paths.length) onImportPaths(paths);
  };

  return (
    <motion.aside
      id="library"
      initial={{ width: 0, opacity: 0, x: -20, marginRight: 0 }}
      animate={{ width, opacity: 1, x: 0, marginRight: 8 }}
      exit={{ width: 0, opacity: 0, x: -20, marginRight: 0 }}
      transition={resizing ? { duration: 0 } : SPRING_DRAWER}
      className={`shelf-shell ${dragOver ? 'is-dragover' : ''}`}
      onDragOver={e => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <div className="shelf-inner" style={{ width }}>
        <div className="shelf-head">
          <div className="segmented compact" role="tablist" aria-label="Library">
            {(['assets', 'downloads'] as const).map(tabKey => (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={source === tabKey}
                className={source === tabKey ? 'active' : ''}
                onClick={() => {
                  onSourceChange(tabKey);
                  if (tabKey === 'assets') setStudioFilter('all');
                }}
              >
                {source === tabKey && (
                  <motion.span
                    layoutId="shelf-source-pill"
                    className="segmented-pill-bg"
                    transition={SPRING_TAB}
                    aria-hidden="true"
                  />
                )}
                <span className="segmented-label">{tabKey === 'assets' ? 'Assets' : 'Downloads'}</span>
              </button>
            ))}
          </div>

          <div className="shelf-head-actions">
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              className="tool-btn"
              onClick={() => setViewMode(m => (m === 'grid' ? 'list' : 'grid'))}
              title={viewMode === 'grid' ? 'List view' : 'Grid view'}
              aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            >
              {viewMode === 'grid' ? <List size={13.5} /> : <LayoutGrid size={13.5} />}
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              className="tool-btn"
              onClick={onAddAssets}
              title="Add files"
              aria-label="Add files"
            >
              <Plus size={14} />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              className="tool-btn"
              onClick={() => onOpenFolder(source)}
              title="Open folder"
              aria-label="Open folder"
            >
              <FolderOpen size={13.5} />
            </motion.button>
          </div>
        </div>

        <div className="shelf-search">
          <Search size={12.5} />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search"
            aria-label="Search files"
          />
        </div>

        {source === 'downloads' && studiosInDownloads.length > 1 && (
          <div className="filter-chips">
            <button
              type="button"
              className={`chip ${studioFilter === 'all' ? 'active' : ''}`}
              onClick={() => setStudioFilter('all')}
            >
              All
            </button>
            {studiosInDownloads.map(st => (
              <button
                key={st}
                type="button"
                className={`chip ${studioFilter === st ? 'active' : ''}`}
                onClick={() => setStudioFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>
        )}

        <div id="files" className={`file-list ${viewMode === 'grid' ? 'is-grid' : 'is-list'}`}>
          {dragOver && (
            <div className="drop-hint">
              <UploadCloud size={16} />
              <span>Drop to import</span>
            </div>
          )}
          {!filtered.length ? (
            <div className="empty-well">
              <EmptyMediaGraphic active={dragOver} />
              {source === 'downloads' || search ? (
                <span className="empty-label">
                  {search ? 'No matches' : 'No downloads yet'}
                </span>
              ) : (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.96 }}
                  className="empty-add-btn"
                  onClick={onAddAssets}
                >
                  <Plus size={14} />
                  <span>Add files</span>
                </motion.button>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            filtered.map((file, idx) => (
              <motion.button
                key={file.path}
                initial={{ opacity: 0, y: 8, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ ...SPRING_MICRO, delay: Math.min(idx * 0.02, 0.16) }}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
                type="button"
                className="media-tile"
                title={`Attach ${file.name}`}
                onClick={() => onAttach(file.path, file.name)}
              >
                <div className={`media-preview ${file.kind === 'image' ? 'is-image' : ''}`}>
                  {file.kind === 'image' ? (
                    <img src={file.url} alt="" loading="lazy" decoding="async" />
                  ) : file.kind === 'video' ? (
                    <div className="media-glyph video">
                      <Film size={18} />
                      <span>{file.ext.toUpperCase()}</span>
                    </div>
                  ) : file.kind === 'audio' ? (
                    <div className="media-glyph">
                      <Music size={18} />
                      <span>{file.ext.toUpperCase()}</span>
                    </div>
                  ) : (
                    <div className="media-glyph">
                      <FileText size={17} />
                      <span>{(file.ext || 'FILE').slice(0, 4).toUpperCase()}</span>
                    </div>
                  )}
                  <span className="media-attach-badge" aria-hidden="true">
                    <Paperclip size={11} />
                  </span>
                </div>
                <div className="media-meta">
                  <strong>{file.name}</strong>
                  <small>
                    {formatBytes(file.size)}
                    {file.studio ? ` · ${file.studio}` : ''}
                  </small>
                </div>
              </motion.button>
            ))
          ) : (
            filtered.map((file, idx) => (
              <motion.button
                key={file.path}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ ...SPRING_MICRO, delay: Math.min(idx * 0.018, 0.14) }}
                whileTap={{ scale: 0.985 }}
                type="button"
                className="file-card"
                title={`Attach ${file.name}`}
                onClick={() => onAttach(file.path, file.name)}
              >
                <div className="file-thumb">
                  {file.kind === 'image' ? (
                    <img src={file.url} alt="" loading="lazy" decoding="async" />
                  ) : file.kind === 'video' ? (
                    <div className="file-badge video">
                      <Film size={14} />
                      <span>{file.ext.toUpperCase()}</span>
                    </div>
                  ) : file.kind === 'audio' ? (
                    <div className="file-badge">
                      <Music size={14} />
                      <span>{file.ext.toUpperCase()}</span>
                    </div>
                  ) : (
                    <div className="file-badge">
                      <FileText size={13} />
                      <span>{(file.ext || 'FILE').slice(0, 4).toUpperCase()}</span>
                    </div>
                  )}
                </div>
                <div className="file-label">
                  <strong>{file.name}</strong>
                  <small>
                    {formatBytes(file.size)}
                    {file.studio ? ` · ${file.studio}` : ''}
                  </small>
                </div>
              </motion.button>
            ))
          )}
        </div>
      </div>

      <div
        className="resize-handle vertical"
        data-resize="sidebarWidth"
        role="separator"
        aria-label="Resize shelf"
        aria-orientation="vertical"
        onPointerDown={onStartResize}
        onDoubleClick={onResetResize}
      />
    </motion.aside>
  );
}
