import { motion } from 'motion/react';
import { SPRING_MICRO, SPRING_MODAL } from '../motion';
import { StudioIcon } from './StudioIcon';

interface SleepingSceneProps {
  studioId: string;
  studioName: string;
  studioIcon?: string | null;
  onWake: () => void;
}

export function SleepingScene({ studioId, studioName, studioIcon, onWake }: SleepingSceneProps) {
  return (
    <motion.div
      key={`sleep-${studioId}`}
      initial={{ opacity: 0, scale: 0.94, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: -6 }}
      transition={SPRING_MODAL}
      className="sleep-scene"
    >
      <div className="sleep-stage" aria-hidden="true">
        <div className="sleep-aura" />

        {/* Slowly rotating translucent orbital rings */}
        <motion.svg
          viewBox="0 0 180 180"
          className="sleep-rings"
          animate={{ rotate: 360 }}
          transition={{ duration: 42, repeat: Infinity, ease: 'linear' }}
        >
          <circle
            cx="90"
            cy="90"
            r="68"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.12"
            strokeWidth="1"
            strokeDasharray="4 6"
          />
          <circle
            cx="90"
            cy="90"
            r="48"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.16"
            strokeWidth="1"
          />
        </motion.svg>

        {/* Gently levitating bespoke studio squircle */}
        <motion.div
          className="sleep-emblem"
          animate={{ y: [0, -6, 0] }}
          transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
        >
          <StudioIcon id={studioId} icon={studioIcon} size="lg" />
        </motion.div>

        {/* Drifting z / star particles */}
        <motion.span
          className="sleep-z z1"
          animate={{ y: [0, -14, -22], opacity: [0, 0.85, 0], scale: [0.85, 1, 1.05] }}
          transition={{ duration: 2.8, repeat: Infinity, ease: 'easeOut' }}
        >
          z
        </motion.span>
        <motion.span
          className="sleep-z z2"
          animate={{ y: [0, -18, -28], opacity: [0, 0.7, 0], scale: [0.8, 1.05, 1.1] }}
          transition={{ duration: 2.8, repeat: Infinity, ease: 'easeOut', delay: 1.1 }}
        >
          z
        </motion.span>
      </div>

      <div className="sleep-copy">
        <strong>{studioName} is sleeping</strong>
        <motion.button
          type="button"
          whileHover={{ scale: 1.03, y: -1 }}
          whileTap={{ scale: 0.96 }}
          transition={SPRING_MICRO}
          className="primary-btn wake-btn"
          onClick={onWake}
        >
          Wake studio
        </motion.button>
      </div>
    </motion.div>
  );
}
