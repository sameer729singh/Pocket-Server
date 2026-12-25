import type { ServerStatus } from '../types/pocket';
import { getStatusMeta } from '../utils/projectDetector';

interface StatusTextProps {
  status: ServerStatus;
  size?: 'sm' | 'md';
}

/**
 * Accessible semantic server status indicator. Always pairs color with explicit label text
 * (never hue-only) and avoids decorative pulsing dots or pill capsules.
 */
export function StatusText({ status, size = 'sm' }: StatusTextProps) {
  const meta = getStatusMeta(status);
  return (
    <span
      className={`inline-flex items-center gap-2 font-medium whitespace-nowrap shrink-0 ${meta.textClass} ${
        size === 'sm' ? 'text-xs' : 'text-sm'
      }`}
    >
      <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dotClass}`} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
