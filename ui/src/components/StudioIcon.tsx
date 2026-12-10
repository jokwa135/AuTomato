import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { SPRING_MICRO } from '../motion';
import { studioIconSrc } from '../theme';

interface StudioIconProps {
  id: string;
  icon?: string | null;
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
}

const MONO_STUDIOS = new Set(['flow']);
const TRANSPARENT_MARKS = new Set(['symphony', 'shopee']);

export function StudioIcon({ id, icon, size = 'sm' }: StudioIconProps) {
  const src = studioIconSrc(id, icon);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [id, icon, src]);

  const isMono = MONO_STUDIOS.has(id);
  const isTransparentMark = TRANSPARENT_MARKS.has(id);
  const cls = [
    'studio-glyph',
    `studio-glyph-${size}`,
    `glyph-${id}`,
    isMono ? 'is-mono' : '',
    isTransparentMark ? 'is-transparent-mark' : '',
    !src || failed ? 'is-fallback' : ''
  ]
    .filter(Boolean)
    .join(' ');

  if (!src || failed) {
    return (
      <motion.span
        className={cls}
        whileHover={{ scale: 1.07 }}
        transition={SPRING_MICRO}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" width="100%" height="100%">
          <rect width="24" height="24" rx="6" fill="#232631" />
          <circle cx="12" cy="12" r="6" stroke="#d4d8e8" strokeWidth="1.6" />
          <ellipse cx="12" cy="12" rx="2.8" ry="6" stroke="#d4d8e8" strokeWidth="1.4" />
          <path d="M6.3 12h11.4" stroke="#d4d8e8" strokeWidth="1.4" />
          <rect x="0.5" y="0.5" width="23" height="23" rx="5.5" stroke="rgba(255,255,255,0.12)" />
        </svg>
      </motion.span>
    );
  }

  return (
    <motion.span
      className={cls}
      whileHover={{ scale: 1.07 }}
      transition={SPRING_MICRO}
      aria-hidden="true"
    >
      <img
        src={src}
        alt=""
        draggable={false}
        onError={() => setFailed(true)}
      />
    </motion.span>
  );
}
