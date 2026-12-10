import { Check, Copy, Trash2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import { SPRING_DRAWER } from '../motion';

interface NotesPanelProps {
  height: number;
  resizing: boolean;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onStartResize: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onResetResize: () => void;
}

export function NotesPanel({
  height,
  resizing,
  value,
  onChange,
  onClose,
  onStartResize,
  onResetResize
}: NotesPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {}
  };

  return (
    <motion.section
      id="bottomPanel"
      initial={{ height: 0, opacity: 0, y: 16, marginTop: 0 }}
      animate={{ height, opacity: 1, y: 0, marginTop: 8 }}
      exit={{ height: 0, opacity: 0, y: 16, marginTop: 0 }}
      transition={resizing ? { duration: 0 } : SPRING_DRAWER}
      className="notes-card"
      aria-label="Notes"
    >
      <div
        className="resize-handle horizontal top-edge"
        data-resize="bottomHeight"
        role="separator"
        aria-label="Resize notes panel"
        aria-orientation="horizontal"
        onPointerDown={onStartResize}
        onDoubleClick={onResetResize}
      />

      <div className="notes-inner" style={{ height }}>
        <div className="notes-head">
          <div className="notes-title">
            <strong>Notes</strong>
            {value.length > 0 && <span className="notes-count">{value.length}</span>}
          </div>
          <div className="notes-actions">
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              className="notes-btn"
              disabled={!value.trim()}
              onClick={() => void handleCopy()}
              title="Copy notes"
            >
              {copied ? <Check size={11.5} /> : <Copy size={11.5} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              className="tool-btn"
              disabled={!value.length}
              onClick={() => onChange('')}
              title="Clear notes"
              aria-label="Clear notes"
            >
              <Trash2 size={12.5} />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              className="tool-btn"
              onClick={onClose}
              title="Close notes (Ctrl+J)"
              aria-label="Close notes"
            >
              <X size={13} />
            </motion.button>
          </div>
        </div>

        <textarea
          id="prompt"
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="Scratchpad for prompts, shot lists, and captions…"
          aria-label="Notes and prompts"
        />
      </div>
    </motion.section>
  );
}
