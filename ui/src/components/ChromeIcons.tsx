import { motion } from 'motion/react';
import { SPRING_MICRO, SPRING_SWITCH } from '../motion';

export function ShelfDrawerIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 18 18" width={15} height={15} fill="none" aria-hidden="true">
      <rect x="2.2" y="3" width="13.6" height="12" rx="2.6" stroke="currentColor" strokeWidth="1.45" />
      <motion.rect
        y="4.8"
        height="8.4"
        rx="1.2"
        fill="currentColor"
        initial={false}
        animate={{
          x: open ? 4 : 3.8,
          width: open ? 3.8 : 1.4,
          opacity: open ? 0.92 : 0.45
        }}
        transition={SPRING_SWITCH}
      />
    </svg>
  );
}

export function NotesDrawerIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 18 18" width={15} height={15} fill="none" aria-hidden="true">
      <rect x="2.2" y="3" width="13.6" height="12" rx="2.6" stroke="currentColor" strokeWidth="1.45" />
      <motion.rect
        x="4"
        width="10"
        rx="1.2"
        fill="currentColor"
        initial={false}
        animate={{
          y: open ? 9.8 : 12.1,
          height: open ? 3.4 : 1.3,
          opacity: open ? 0.92 : 0.45
        }}
        transition={SPRING_SWITCH}
      />
    </svg>
  );
}

export function SleepMoonIcon({ size = 12, sleeping = false }: { size?: number; sleeping?: boolean }) {
  return (
    <svg viewBox="0 0 18 18" width={size} height={size} fill="none" aria-hidden="true">
      <path
        d="M13.6 10.6a5.4 5.4 0 0 1-6.2-6.2 5.4 5.4 0 1 0 6.2 6.2Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={sleeping ? 'currentColor' : 'none'}
        fillOpacity={sleeping ? 0.28 : 0}
      />
      <motion.circle
        cx="13.4"
        cy="4.4"
        r="1"
        fill="currentColor"
        animate={sleeping ? { opacity: [0.3, 1, 0.3], y: [0, -1.2, 0] } : undefined}
        transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
      />
    </svg>
  );
}

export function ActivityPulseIcon({ live }: { live: boolean }) {
  return (
    <svg viewBox="0 0 18 18" width={15} height={15} fill="none" aria-hidden="true">
      <motion.path
        d="M2.2 9.5h3l1.8-4.5 2.6 8 2-5.2 1.4 1.7h2.8"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
        animate={live ? { pathLength: [0.65, 1, 0.65], opacity: [0.8, 1, 0.8] } : undefined}
        transition={{ duration: 1.9, repeat: Infinity, ease: 'easeInOut' }}
      />
    </svg>
  );
}

export function GearIcon() {
  return (
    <motion.svg
      viewBox="0 0 18 18"
      width={15}
      height={15}
      fill="none"
      whileHover={{ rotate: 60 }}
      transition={SPRING_MICRO}
      aria-hidden="true"
    >
      <circle cx="9" cy="9" r="2.4" stroke="currentColor" strokeWidth="1.45" />
      <path
        d="M9 2.6v1.6M9 13.8v1.6M2.6 9h1.6M13.8 9h1.6M4.45 4.45l1.15 1.15M12.4 12.4l1.15 1.15M13.55 4.45L12.4 5.6M5.6 12.4l-1.15 1.15"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </motion.svg>
  );
}
