import { motion } from 'motion/react';
import { useState } from 'react';
import { SPRING_SWITCH } from '../motion';

interface AutomatoMarkProps {
  size?: number;
  active?: boolean;
  ambient?: boolean;
}

export function AutomatoMark({ size = 22, active = false, ambient = false }: AutomatoMarkProps) {
  const [hovered, setHovered] = useState(false);
  const eyeRight = active || hovered;

  return (
    <motion.span
      className="automato-mark-wrap"
      style={{ width: size, height: size }}
      onHoverStart={() => setHovered(true)}
      onHoverEnd={() => setHovered(false)}
      animate={ambient ? { y: [0, -3, 0] } : undefined}
      transition={ambient ? { duration: 3.4, repeat: Infinity, ease: 'easeInOut' } : undefined}
      whileTap={{ scale: 0.92 }}
    >
      <svg viewBox="0 0 40 40" width={size} height={size} fill="none" aria-hidden="true">
        <defs>
          <radialGradient id="am-body" cx="38%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#ff6847" />
            <stop offset="55%" stopColor="#f03d26" />
            <stop offset="100%" stopColor="#c42214" />
          </radialGradient>
          <linearGradient id="am-leaf" x1="12" y1="4" x2="28" y2="14" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3ad189" />
            <stop offset="100%" stopColor="#0f5c39" />
          </linearGradient>
          <linearGradient id="am-gloss" x1="10" y1="10" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Organic leaf crown */}
        <path
          d="M20 12.2C17.2 8.2 12.6 8.8 11.4 10.6C13.8 12.4 16.8 13.1 20 13.4C23.2 13.1 26.2 12.4 28.6 10.6C27.4 8.8 22.8 8.2 20 12.2Z"
          fill="url(#am-leaf)"
        />
        <path
          d="M20 12.6C19.6 8.4 20.4 5.8 22.2 4.8C23.2 6.8 22.4 9.8 20.8 12.6Z"
          fill="#22a566"
        />

        {/* Glossy tomato body */}
        <path
          d="M20 11.8C10.8 11.8 4.8 16.8 4.8 24.4C4.8 31.8 11.1 36.2 20 36.2C28.9 36.2 35.2 31.8 35.2 24.4C35.2 16.8 29.2 11.8 20 11.8Z"
          fill="url(#am-body)"
        />

        {/* Specular highlight arc */}
        <ellipse cx="14.5" cy="17.2" rx="6.5" ry="3.1" transform="rotate(-14 14.5 17.2)" fill="url(#am-gloss)" />

        {/* Cream pill toggle visor */}
        <rect x="10.2" y="19.6" width="19.6" height="9.4" rx="4.7" fill="#fff7ec" />
        <rect x="10.2" y="19.6" width="19.6" height="9.4" rx="4.7" stroke="rgba(0,0,0,0.08)" strokeWidth="0.7" />

        {/* Subtle dash indicator */}
        <rect x="13.4" y="23.5" width="4.4" height="1.7" rx="0.85" fill="#f03d26" opacity="0.85" />

        {/* Animated sliding toggle pupil */}
        <motion.circle
          cy={24.3}
          r={3.25}
          fill="#0f5c39"
          animate={{ cx: eyeRight ? 25.2 : 23.6 }}
          transition={SPRING_SWITCH}
        />
        <motion.circle
          cy={23.3}
          r={0.85}
          fill="#7cf5b6"
          animate={{ cx: eyeRight ? 26.0 : 24.4 }}
          transition={SPRING_SWITCH}
        />
      </svg>
    </motion.span>
  );
}
