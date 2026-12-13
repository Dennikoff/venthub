/**
 * The electric heater is driven in on/off pulses, so the instantaneous output is 0 or 100 %.
 * The real power is the share of time it is on: a time‑weighted average over a window.
 */
export interface Sample {
  t: number;
  v: number;
}

export const HEATER_WINDOW_MS = 60_000;

/** Adds a sample and drops those older than the window (keeps one before it for weighting). */
export function pushSample(samples: Sample[], s: Sample, windowMs = HEATER_WINDOW_MS): Sample[] {
  const next = [...samples, s];
  const from = s.t - windowMs;
  let k = 0;
  while (k + 1 < next.length && next[k + 1].t <= from) k++;
  return next.slice(k);
}

/** Time‑weighted mean of a step signal over [now − window, now]; null without enough data. */
export function timeAverage(samples: Sample[], now: number, windowMs = HEATER_WINDOW_MS): number | null {
  if (samples.length < 2) return null;
  const from = Math.max(now - windowMs, samples[0].t);
  if (now - from < 5_000) return null;
  let area = 0;
  for (let k = 0; k < samples.length; k++) {
    const start = Math.max(samples[k].t, from);
    const end = k + 1 < samples.length ? samples[k + 1].t : now;
    if (end > start) area += samples[k].v * (end - start);
  }
  return Math.round(area / (now - from));
}
