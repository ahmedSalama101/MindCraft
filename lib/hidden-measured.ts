/** The thresholds measured on this device, one per embedding model.
 *
 *  Kept apart from the numbers the app ships with (lib/hidden-links.ts) because they mean different things: a
 *  shipped number was measured by the repo's own calibration, a stored one was measured by this person, on
 *  this device, with this key. Both are measurements, which is the only thing that makes a link drawable.
 */
const KEY = "mindcraft:hidden-measured:v1";

export type MeasuredMap = Record<string, number>;

const store = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export function readMeasured(map: Storage | null = store()): MeasuredMap {
  if (!map) return {};
  try {
    const raw = map.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: MeasuredMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeMeasured(key: string, min: number, map: Storage | null = store()): MeasuredMap {
  const next = { ...readMeasured(map), [key]: min };
  try {
    map?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* A full or blocked store is not a reason to fail the measurement: the lines work for this session. */
  }
  return next;
}

/** How a measured threshold is keyed: the provider and the model, because the same model on two providers can
 *  be quantised differently and a threshold belongs to the vectors it was measured on. */
export const measuredKey = (provider: string, model: string) => `${provider}:${model}`;
