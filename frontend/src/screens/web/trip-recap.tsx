import { useEffect, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { useQuery } from "@apollo/client";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Popup,
  Tooltip as MapTooltip,
} from "react-leaflet";
import "@/lib/leaflet-rotate";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
} from "recharts";
import { Link } from "@/components/web-link";
import { formatTripDate } from "@/components/trip-progress";
import { GET_TRIP_RECAP } from "@/graphql/queries";
import { usePersonHref } from "@/lib/person";
import { activityTypeIcon } from "@/utils/activity-type-icons";
import {
  useUnits,
  formatDistance,
  formatElevation,
  distanceValue,
  elevationValue,
  distanceUnitLabel,
  elevationUnitLabel,
} from "@/utils/units";
import { groupRecapDays, recapDayColor, recapProfile, recapTotals } from "@/utils/trip-recap";
import { MediaGallery, MediaThumbnail, clusterGeoTaggedMedia } from "@/screens/web/activity-detail";

function formatHours(seconds) {
  if (!seconds) return "-";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatDay(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function Tile({ value, label }) {
  return (
    <div className="summary-tile">
      <span className="summary-value">{value}</span>
      <span className="summary-label">{label}</span>
    </div>
  );
}

const MAP_PADDING: [number, number] = [20, 20];

// Every day's tracks on one map, a color per day, with photo pins. The map
// rotates (slider, Shift + mouse wheel, or two fingers), and refits the
// tracks after each turn, so a trail that runs north–south can fill a wide
// screen.
function RecapMap({ days }) {
  const [map, setMap] = useState(null);
  const [bearing, setBearing] = useState(0);
  useEffect(() => {
    if (!map) return;
    const sync = () => setBearing(Math.round(map.getBearing()));
    map.on("rotate", sync);
    return () => {
      map.off("rotate", sync);
    };
  }, [map]);
  const tracks = days.flatMap((day) =>
    day.activities
      .filter((a) => a.route.coordinates.length > 0)
      .map((a) => ({
        id: a.id,
        day,
        positions: a.route.coordinates.map((p) => [p.lat, p.lon]),
      })),
  );
  if (tracks.length === 0) return null;
  const clusters = clusterGeoTaggedMedia(
    days.flatMap((day) =>
      day.activities.flatMap((a) => (a.media ?? []).map((m) => ({ ...m, activityId: a.id }))),
    ),
  );
  const dayStarts = days
    .map((day) => ({ day, track: tracks.find((t) => t.day === day) }))
    .filter(({ track }) => track);
  const bounds = tracks.flatMap((t) => t.positions);
  const rotateTo = (degrees) => {
    map.setBearing(degrees);
    map.fitBounds(bounds, { padding: MAP_PADDING, animate: false });
  };

  return (
    <>
      <MapContainer
        ref={setMap}
        bounds={bounds}
        boundsOptions={{ padding: MAP_PADDING }}
        rotate
        touchRotate
        className="activity-map trip-recap-map"
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {tracks.map((t) => (
          <Polyline
            key={t.id}
            positions={t.positions}
            pathOptions={{ color: recapDayColor(t.day.index), weight: 4 }}
          />
        ))}
        {dayStarts.map(({ day, track }) => (
          <CircleMarker
            key={day.date}
            center={track.positions[0]}
            radius={7}
            pathOptions={{
              color: "#fff",
              weight: 2,
              fillColor: recapDayColor(day.index),
              fillOpacity: 1,
            }}
          >
            <MapTooltip permanent direction="top" offset={[0, -6]}>
              Day {day.dayNumber}
            </MapTooltip>
          </CircleMarker>
        ))}
        {clusters.map((cluster, i) => (
          <CircleMarker
            key={i}
            center={[cluster.lat, cluster.lon]}
            radius={8}
            pathOptions={{
              color: "#fff",
              weight: 2,
              fillColor: cluster.items.some((m) => m.assetType === "VIDEO") ? "#f97316" : "#22c55e",
              fillOpacity: 0.9,
            }}
          >
            <Popup>
              <div className="media-map-popup">
                <MediaThumbnail
                  activityId={cluster.items[0].activityId}
                  assetId={cluster.items[0].immichAssetId}
                />
                {cluster.items.length > 1 && (
                  <div className="media-map-popup-count">+{cluster.items.length - 1} more</div>
                )}
              </div>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
      <div className="trip-recap-rotate">
        <label>
          Rotate map
          <input
            type="range"
            min={0}
            max={359}
            value={bearing}
            disabled={!map}
            onChange={(e) => rotateTo(Number(e.target.value))}
          />
          <span>{bearing}°</span>
        </label>
        <button
          type="button"
          className="title-edit-button"
          disabled={!map || bearing === 0}
          onClick={() => rotateTo(0)}
        >
          North up
        </button>
      </div>
    </>
  );
}

// The whole trip as one profile, shaded by day.
function RecapProfile({ days }) {
  const { unit } = useUnits();
  const points = recapProfile(days).map((p) => ({
    distance: distanceValue(p.meters, unit),
    elevation: elevationValue(p.elevation, unit),
    dayIndex: p.dayIndex,
  }));
  if (points.length < 2) return null;
  // One series per day, so each fills in its own color; neighbors share the
  // boundary point so the area has no gaps.
  const series = days.map((day) => {
    const first = points.findIndex((p) => p.dayIndex === day.index);
    const last = points.findLastIndex((p) => p.dayIndex === day.index);
    return { day, data: first < 0 ? [] : points.slice(first, last + 2) };
  });

  return (
    <div className="heatmap-card">
      <h2>The whole trip</h2>
      <ResponsiveContainer width="100%" height={220}>
        <AreaChart>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            dataKey="distance"
            type="number"
            domain={[0, points.at(-1).distance]}
            tickFormatter={(v) => String(Math.round(v))}
            unit={` ${distanceUnitLabel(unit)}`}
          />
          <YAxis
            dataKey="elevation"
            tickFormatter={(v) => String(Math.round(v))}
            unit={` ${elevationUnitLabel(unit)}`}
            width={70}
          />
          <Tooltip
            contentStyle={{ background: "rgba(17, 24, 39, 0.92)", border: "none", borderRadius: 6 }}
            labelStyle={{ color: "#e5e7eb" }}
            itemStyle={{ color: "#e5e7eb" }}
            labelFormatter={(v) => `${Number(v).toFixed(1)} ${distanceUnitLabel(unit)}`}
            formatter={(v) => [`${Math.round(Number(v))} ${elevationUnitLabel(unit)}`, "Elevation"]}
          />
          {series.map(({ day, data }) => (
            <Area
              key={day.date}
              data={data}
              dataKey="elevation"
              stroke={recapDayColor(day.index)}
              fill={recapDayColor(day.index)}
              fillOpacity={0.35}
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function DayCard({ day }) {
  const { unit } = useUnits();
  const href = usePersonHref();

  return (
    <section className="trip-card trip-recap-day">
      <h2 className="trip-recap-day-title">
        <span
          className="trip-recap-swatch"
          style={{ background: recapDayColor(day.index) }}
          aria-hidden="true"
        />
        Day {day.dayNumber} · {formatDay(day.date)}
      </h2>
      <p className="trip-recap-day-stats">
        {formatDistance(day.distanceMeters, unit)} ·{" "}
        {formatElevation(day.elevationGainMeters, unit)} climbed ·{" "}
        {formatHours(day.durationSeconds)}
      </p>
      <ul className="trip-recap-activities">
        {day.activities.map((a) => (
          <li key={a.id}>
            <span aria-hidden="true">{activityTypeIcon(a.activityType)}</span>{" "}
            <Link to={href(`/activities/${a.id}`)}>{a.title}</Link>
            {a.locationName && <span className="trip-recap-muted"> · {a.locationName}</span>}
            <span className="trip-recap-muted"> · {formatDistance(a.distanceMeters, unit)}</span>
          </li>
        ))}
      </ul>
      {day.activities
        .filter((a) => a.media?.length > 0)
        .map((a) => (
          <MediaGallery key={a.id} activity={a} title={null} />
        ))}
    </section>
  );
}

export default function TripRecap() {
  const { id, person } = useLocalSearchParams<{ id: string; person: string }>();
  const href = usePersonHref();
  const { unit } = useUnits();
  const { data, error } = useQuery(GET_TRIP_RECAP, { variables: { id } });

  if (error) return <p>Error loading the recap: {error.message}</p>;
  if (!data) return <p>Loading...</p>;
  const { trip } = data;
  if (!trip) {
    return (
      <p>
        No such trip for {person}. <Link to={href("/trips")}>Back to trips</Link>
      </p>
    );
  }
  const back = <Link to={href(`/trips/${trip.id}`)}>← Back to {trip.name}</Link>;
  if (!trip.onTripStartDate) {
    return (
      <div>
        <h1>{trip.name}</h1>
        <p>Add the days you were on the trip (Edit on the trip page) to see its recap.</p>
        {back}
      </div>
    );
  }

  const days = groupRecapDays(trip.recapActivities, trip.onTripStartDate);
  const totals = recapTotals(trip.recapActivities);

  return (
    <div className="trip-recap">
      {back}
      <h1>{trip.name}</h1>
      <p className="trip-dates">
        {formatTripDate(trip.onTripStartDate)} – {formatTripDate(trip.onTripEndDate)}
      </p>
      {days.length === 0 ? (
        <p>No activities between these days.</p>
      ) : (
        <>
          <section className="summary-grid">
            <Tile value={days.length} label={days.length === 1 ? "Day out" : "Days out"} />
            <Tile value={formatDistance(totals.distanceMeters, unit)} label="Distance" />
            <Tile value={formatElevation(totals.elevationGainMeters, unit)} label="Climbed" />
            <Tile value={formatHours(totals.durationSeconds)} label="Time" />
            {totals.highPointMeters != null && (
              <Tile value={formatElevation(totals.highPointMeters, unit)} label="High point" />
            )}
            {totals.mediaCount > 0 && <Tile value={totals.mediaCount} label="Photos & videos" />}
          </section>
          <RecapMap days={days} />
          <RecapProfile days={days} />
          {days.map((day) => (
            <DayCard key={day.date} day={day} />
          ))}
        </>
      )}
    </div>
  );
}
