import { motion } from 'motion/react';
import { SPRING_MICRO } from '../motion';

export function EmptyMediaGraphic({ active = false }: { active?: boolean }) {
  return (
    <motion.div
      className="empty-media-art"
      animate={active ? { scale: 1.06 } : { scale: 1 }}
      transition={SPRING_MICRO}
      aria-hidden="true"
    >
      <svg viewBox="0 0 96 72" width={82} height={62} fill="none">
        {/* Back left card */}
        <motion.g
          style={{ originX: '48px', originY: '54px' }}
          animate={{ rotate: active ? -16 : -9, x: active ? -6 : -2 }}
          transition={SPRING_MICRO}
        >
          <rect
            x="24"
            y="14"
            width="44"
            height="42"
            rx="8"
            fill="var(--surface-raised)"
            stroke="var(--line-strong)"
            strokeWidth="1.2"
          />
          <circle cx="36" cy="27" r="4" fill="var(--red)" fillOpacity="0.65" />
          <path d="M29 47l10-10 7 6 6-5 11 9H29Z" fill="var(--muted)" fillOpacity="0.25" />
        </motion.g>

        {/* Back right card */}
        <motion.g
          style={{ originX: '48px', originY: '54px' }}
          animate={{ rotate: active ? 16 : 9, x: active ? 6 : 2 }}
          transition={SPRING_MICRO}
        >
          <rect
            x="28"
            y="14"
            width="44"
            height="42"
            rx="8"
            fill="var(--surface-raised)"
            stroke="var(--line-strong)"
            strokeWidth="1.2"
          />
          <polygon points="46,28 57,34.5 46,41" fill="var(--muted)" fillOpacity="0.45" />
        </motion.g>

        {/* Front center card */}
        <motion.g animate={{ y: active ? -3 : 0 }} transition={SPRING_MICRO}>
          <rect
            x="26"
            y="16"
            width="44"
            height="42"
            rx="9"
            fill="var(--surface)"
            stroke="var(--line-strong)"
            strokeWidth="1.3"
          />
          <path
            d="M48 29v16M40 37h16"
            stroke="var(--red)"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </motion.g>
      </svg>
    </motion.div>
  );
}
