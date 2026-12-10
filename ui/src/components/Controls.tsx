import { HelpCircle } from 'lucide-react';
import { motion } from 'motion/react';
import { useId } from 'react';
import { SPRING_SWITCH } from '../motion';

interface ToggleSwitchProps {
  checked: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next: boolean) => void;
}

export function ToggleSwitch({ checked, disabled, ariaLabel, onChange }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`sota-switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <motion.span
        layout
        transition={SPRING_SWITCH}
        className="sota-switch-thumb"
      />
    </button>
  );
}

interface SettingLabelProps {
  label: string;
  tip: string;
}

export function SettingLabel({ label, tip }: SettingLabelProps) {
  const tipId = useId();
  return (
    <span className="setting-label-wrap">
      <span>{label}</span>
      <span className="tip-trigger" tabIndex={0} aria-describedby={tipId}>
        <HelpCircle size={13} aria-hidden="true" />
        <span id={tipId} role="tooltip" className="sota-tooltip">
          {tip}
        </span>
      </span>
    </span>
  );
}

interface RangeSliderProps {
  min: number;
  max: number;
  value: number;
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next: number) => void;
}

export function RangeSlider({ min, max, value, disabled, ariaLabel, onChange }: RangeSliderProps) {
  const pct = ((value - min) / Math.max(1, max - min)) * 100;
  return (
    <div className="sota-range-wrap">
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        className="sota-range"
        style={{ '--range-pct': `${pct}%` } as React.CSSProperties}
        onChange={e => onChange(Number(e.target.value))}
      />
    </div>
  );
}
