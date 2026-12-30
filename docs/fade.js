const GAMMA = 2.2;

export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Perceived level (0-1) at a phase (0-1): a smooth low -> high -> low wave. */
export function levelAt(phase, low, high) {
  const lo = Math.min(low, high);
  return lo + (high - lo) * (1 - Math.cos(2 * Math.PI * phase)) / 2;
}

/**
 * Scale a colour to a perceived level. Eyes are far more sensitive at the dim
 * end, so the level is gamma-corrected into LED output. Any level above zero
 * keeps the strongest channel lit, so the strip never blinks off mid-fade.
 */
export function scaleColor(rgb, level) {
  const k = Math.max(0, Math.min(1, level)) ** GAMMA;
  const out = rgb.map((c) => Math.round(c * k));
  const max = Math.max(...rgb);
  if (level > 0 && max > 0 && Math.max(...out) === 0) out[rgb.indexOf(max)] = 1;
  return out;
}
