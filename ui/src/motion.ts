import type { Transition } from 'motion/react';

export const SPRING_TAB: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.65
};

export const SPRING_DRAWER: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 36,
  mass: 0.78
};

export const SPRING_MODAL: Transition = {
  type: 'spring',
  stiffness: 480,
  damping: 35,
  mass: 0.68
};

export const SPRING_SWITCH: Transition = {
  type: 'spring',
  stiffness: 680,
  damping: 36,
  mass: 0.6
};

export const SPRING_MICRO: Transition = {
  type: 'spring',
  stiffness: 560,
  damping: 32,
  mass: 0.6
};
