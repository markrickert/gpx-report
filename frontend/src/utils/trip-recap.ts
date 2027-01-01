import { haversineMeters } from "@/utils/geo";
import { localDate } from "@/utils/trip-pace";

/** One color per day of a trip, repeating after the last. */
export const RECAP_DAY_COLORS = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#9333ea",
  "#ea580c",
  "#0891b2",
  "#db2777",
  "#65a30d",
];

export function recapDayColor(dayIndex: number) {
  return RECAP_DAY_COLORS[dayIndex % RECAP_DAY_COLORS.length];
}

type RecapPoint = { lat: number; lon: number; elevation?: number | null };

type RecapActivity = {
  startTime: string | number;
  distanceMeters: number;
  totalElevationGain?: number | null;
  durationSeconds?: number | null;
  route?: { coordinates: RecapPoint[] } | null;
  media?: unknown[] | null;
};

/**
 * Groups activities by the local calendar day they started on, oldest first.
 * `dayNumber` counts from the trip's first day, so a rest day leaves a gap
 * (Day 1, Day 3) rather than renumbering.
 */
export function groupRecapDays<T extends RecapActivity>(activities: T[], firstDay: string) {
  const days = new Map<string, T[]>();
  for (const a of [...activities].sort(
    (x, y) => new Date(x.startTime).getTime() - new Date(y.startTime).getTime(),
  )) {
    const date = localDate(new Date(a.startTime));
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(a);
  }
  const first = new Date(`${firstDay}T00:00:00`).getTime();
  return [...days.entries()].map(([date, dayActivities], index) => ({
    date,
    index,
    dayNumber: Math.round((new Date(`${date}T00:00:00`).getTime() - first) / 86400000) + 1,
    activities: dayActivities,
    ...recapTotals(dayActivities),
  }));
}

export function recapTotals(activities: RecapActivity[]) {
  let highPointMeters = null;
  for (const a of activities) {
    for (const p of a.route?.coordinates ?? []) {
      if (p.elevation != null && (highPointMeters == null || p.elevation > highPointMeters)) {
        highPointMeters = p.elevation;
      }
    }
  }
  return {
    distanceMeters: activities.reduce((sum, a) => sum + a.distanceMeters, 0),
    elevationGainMeters: activities.reduce((sum, a) => sum + (a.totalElevationGain ?? 0), 0),
    durationSeconds: activities.reduce((sum, a) => sum + (a.durationSeconds ?? 0), 0),
    mediaCount: activities.reduce((sum, a) => sum + (a.media?.length ?? 0), 0),
    highPointMeters,
  };
}

/**
 * The whole trip as one elevation profile: distance runs on from one
 * activity to the next, without counting the jump between them (the drive
 * to the next trailhead). Thinned to about `maxPoints` for the chart.
 */
export function recapProfile(
  days: { index: number; activities: RecapActivity[] }[],
  maxPoints = 800,
) {
  const points: { meters: number; elevation: number; dayIndex: number }[] = [];
  let meters = 0;
  for (const day of days) {
    for (const a of day.activities) {
      const coords = a.route?.coordinates ?? [];
      for (let i = 0; i < coords.length; i++) {
        if (i > 0) meters += haversineMeters(coords[i - 1], coords[i]);
        if (coords[i].elevation != null) {
          points.push({ meters, elevation: coords[i].elevation, dayIndex: day.index });
        }
      }
    }
  }
  const stride = Math.max(1, Math.ceil(points.length / maxPoints));
  return points.filter((_, i) => i % stride === 0 || i === points.length - 1);
}
