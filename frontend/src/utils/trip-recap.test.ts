import { describe, it, expect } from "vitest";
import { groupRecapDays, recapProfile, recapTotals } from "./trip-recap";

const at = (date: string, hour: number) =>
  new Date(`${date}T${String(hour).padStart(2, "0")}:00:00`);
const p = (lat: number, elevation: number | null) => ({ lat, lon: 0, elevation });

describe("groupRecapDays", () => {
  it("groups by local start day, numbers from the first day, and keeps rest-day gaps", () => {
    const days = groupRecapDays(
      [
        { startTime: at("2026-11-12", 15).toISOString(), distanceMeters: 2000 },
        {
          startTime: at("2026-11-10", 9).toISOString(),
          distanceMeters: 10000,
          durationSeconds: 3600,
        },
        {
          startTime: at("2026-11-10", 18).toISOString(),
          distanceMeters: 1000,
          durationSeconds: 600,
        },
      ],
      "2026-11-10",
    );

    expect(days.map((d) => [d.date, d.index, d.dayNumber, d.activities.length])).toEqual([
      ["2026-11-10", 0, 1, 2],
      ["2026-11-12", 1, 3, 1],
    ]);
    expect(days[0].distanceMeters).toBe(11000);
    expect(days[0].durationSeconds).toBe(4200);
  });
});

describe("recapTotals", () => {
  it("sums distance, climbing, time and photos, and finds the high point", () => {
    expect(
      recapTotals([
        {
          startTime: 0,
          distanceMeters: 1000,
          totalElevationGain: 50,
          route: { coordinates: [p(0, 10), p(0, null), p(0, 300)] },
          media: [{}, {}],
        },
        { startTime: 0, distanceMeters: 500, totalElevationGain: null, durationSeconds: 60 },
      ]),
    ).toEqual({
      distanceMeters: 1500,
      elevationGainMeters: 50,
      durationSeconds: 60,
      mediaCount: 2,
      highPointMeters: 300,
    });
  });
});

describe("recapProfile", () => {
  it("runs distance on across activities without counting the gap between them", () => {
    const oneDegree = 111195;
    const profile = recapProfile([
      {
        index: 0,
        activities: [
          { startTime: 0, distanceMeters: 0, route: { coordinates: [p(0, 1), p(1, 2)] } },
        ],
      },
      {
        index: 1,
        activities: [
          { startTime: 0, distanceMeters: 0, route: { coordinates: [p(50, 3), p(51, 4)] } },
        ],
      },
    ]);

    expect(profile.map((pt) => pt.dayIndex)).toEqual([0, 0, 1, 1]);
    expect(profile[1].meters).toBeCloseTo(oneDegree, -1);
    expect(profile[2].meters).toBeCloseTo(oneDegree, -1);
    expect(profile[3].meters).toBeCloseTo(oneDegree * 2, -1);
  });

  it("thins long tracks but keeps the last point", () => {
    const coordinates = Array.from({ length: 1000 }, (_, i) => p(i / 1000, i));
    const profile = recapProfile(
      [{ index: 0, activities: [{ startTime: 0, distanceMeters: 0, route: { coordinates } }] }],
      100,
    );
    expect(profile.length).toBeLessThanOrEqual(101);
    expect(profile.at(-1).elevation).toBe(999);
  });
});
