import { useEffect, useState } from "react";
import { type Href, router, useLocalSearchParams } from "expo-router";
import { Link } from "@/components/web-link";
import { useQuery, useLazyQuery, useMutation } from "@apollo/client";
import { MapContainer, TileLayer, Polyline, CircleMarker, Popup, useMap } from "react-leaflet";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  ResponsiveContainer,
  ReferenceArea,
  ReferenceLine,
  ReferenceDot,
} from "recharts";
import {
  GET_ACTIVITY,
  UPDATE_ACTIVITY_TITLE,
  UPDATE_ACTIVITY_NOTES,
  UPDATE_ACTIVITY_TYPE,
  TRIM_ACTIVITY,
  RESTORE_ACTIVITY_ORIGINAL,
  GET_ACTIVITY_OUTLIER_DIFF,
  CLEAN_ACTIVITY_OUTLIERS,
  GET_ACTIVITY_ELEVATION_FIX_DIFF,
  FIX_ACTIVITY_ELEVATION_SPIKES,
  GET_ACTIVITY_TERRAIN_ELEVATION_DIFF,
  APPLY_TERRAIN_ELEVATION,
  SEARCH_ACTIVITIES_FOR_COMPARE,
  DELETE_ACTIVITY,
  GET_PERSONAL_RECORDS,
  GET_PEOPLE,
  SET_ACTIVITY_SHARED_WITH,
  GET_IMMICH_SETTINGS,
  SCAN_ACTIVITY_MEDIA,
} from "@/graphql/queries";
import {
  useUnits,
  formatDistance,
  formatElevation,
  formatSpeed,
  distanceValue,
  elevationValue,
  distanceUnitLabel,
  elevationUnitLabel,
} from "@/utils/units";
import { ACTIVITY_TYPES } from "@/utils/activity-types";
import { activityTypeIcon, activityTypeLabel } from "@/utils/activity-type-icons";
import { apiOrigin } from "@/lib/apollo";
import { ManualActivityForm } from "@/screens/web/manual-activity-form";
import { usePersonHref } from "@/lib/person";

// A manual activity can have no duration, stored as zero.
function formatDuration(seconds) {
  if (!seconds) return "-";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// .gpx and .skiz activities support edits (gpx/writer.js and skiz/writer.js
// rewrite the source file; .igc has no equivalent write path yet). Only the
// owner can edit — a share recipient views it read-only.
function isEditable(activity, person) {
  if (activity.owner !== person) return false;
  if (activity.isManual) return true;
  const filename = activity.gpxFilename.toLowerCase();
  return filename.endsWith(".gpx") || filename.endsWith(".skiz");
}

// A single edit-mode flag drives every editable field on the page (title,
// activity type, and future track-editing tools like trim), so entering
// edit puts the whole activity into one consistent editable state rather
// than each field toggling independently.
// Records that this activity matches count as a "PR" badge — an activity
// only ever ties its own type's current best (never beats it, since the
// record itself is derived by MIN/MAX over all activities including this
// one), so equality is the right check rather than a > / < comparison.
export function matchedRecords(activity, record) {
  if (!record) return [];
  const matches = [];
  if (activity.distanceMeters === record.longestDistanceMeters) matches.push("Longest Distance");
  if (
    activity.totalElevationGain != null &&
    activity.totalElevationGain === record.biggestElevationGainMeters
  ) {
    matches.push("Biggest Elevation Gain");
  }
  if (activity.best1kmSeconds != null && activity.best1kmSeconds === record.best1kmSeconds) {
    matches.push("Fastest 1km");
  }
  if (activity.best5kmSeconds != null && activity.best5kmSeconds === record.best5kmSeconds) {
    matches.push("Fastest 5km");
  }
  if (activity.best10kmSeconds != null && activity.best10kmSeconds === record.best10kmSeconds) {
    matches.push("Fastest 10km");
  }
  return matches;
}

// Prev/Next links to the chronologically adjacent activity (by start_time,
// same ordering as the Dashboard's newest-first list — "next" is the more
// recent one). Each link is omitted at the ends of the activity list rather
// than rendered disabled, and the whole row disappears when there's only one
// activity total.
function ActivityNav({ activity }) {
  const href = usePersonHref();
  if (!activity.previousActivityId && !activity.nextActivityId) return null;
  return (
    <div className="activity-nav">
      {activity.previousActivityId ? (
        <Link to={href(`/activities/${activity.previousActivityId}`)} className="title-edit-button">
          ← Previous
        </Link>
      ) : (
        <span />
      )}
      {activity.nextActivityId ? (
        <Link to={href(`/activities/${activity.nextActivityId}`)} className="title-edit-button">
          Next →
        </Link>
      ) : (
        <span />
      )}
    </div>
  );
}

function ActivityHeader({ activity, person, record, editMode, onEditModeChange }) {
  const [updateTitle] = useMutation(UPDATE_ACTIVITY_TITLE);
  const [updateType] = useMutation(UPDATE_ACTIVITY_TYPE);
  const [titleDraft, setTitleDraft] = useState(activity.title);
  const [typeDraft, setTypeDraft] = useState(activity.activityType);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // A manual activity is all typed fields, so Edit opens the whole form.
  if (editMode && activity.isManual) {
    return (
      <>
        <h1>{activity.title}</h1>
        <ManualActivityForm
          activity={activity}
          onSaved={() => onEditModeChange(false)}
          onCancel={() => onEditModeChange(false)}
        />
      </>
    );
  }

  if (!editMode) {
    const records = matchedRecords(activity, record);
    return (
      <>
        <h1>
          {activity.title}{" "}
          {isEditable(activity, person) && (
            <button
              className="title-edit-button"
              onClick={() => {
                setTitleDraft(activity.title);
                setTypeDraft(activity.activityType);
                setError(null);
                onEditModeChange(true);
              }}
              aria-label="Edit activity"
            >
              Edit
            </button>
          )}
        </h1>
        {records.length > 0 && (
          <p>
            {records.map((label) => (
              <span className="activity-type-badge" key={label}>
                {label} PR
              </span>
            ))}
          </p>
        )}
        <p>
          <span className="activity-type-badge">{activityTypeLabel(activity.activityType)}</span>{" "}
          {activity.isManual && <span className="activity-manual-badge">Manual</span>}
          {activity.isManual
            ? new Date(activity.startTime).toLocaleDateString()
            : new Date(activity.startTime).toLocaleString()}
          {activity.locationName && (
            <>
              {" "}
              — <span className="activity-location">{activity.locationName}</span>
            </>
          )}{" "}
          <a
            href={`${apiOrigin()}/api/activities/${activity.id}/download`}
            className="download-link"
          >
            Download {activity.gpxFilename.split(".").pop().toUpperCase()}
          </a>
        </p>
        {activity.owner !== person && (
          <p className="activity-shared-by">Shared by {activity.owner}</p>
        )}
      </>
    );
  }

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const title = titleDraft.trim();
      if (title && title !== activity.title) {
        await updateTitle({ variables: { id: activity.id, title } });
      }
      if (typeDraft !== activity.activityType) {
        await updateType({ variables: { id: activity.id, activityType: typeDraft } });
      }
      onEditModeChange(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="title-edit-row">
      <input
        value={titleDraft}
        onChange={(e) => setTitleDraft(e.target.value)}
        autoFocus
        disabled={saving}
      />
      {activity.activityType === "Unknown" && activity.suggestedActivityTypes?.length > 0 && (
        <div className="type-suggestions">
          <span className="type-suggestions-label">Suggested:</span>
          {activity.suggestedActivityTypes.slice(0, 3).map((type) => (
            <button
              type="button"
              key={type}
              className={`type-suggestion-chip${typeDraft === type ? " selected" : ""}`}
              onClick={() => setTypeDraft(type)}
              disabled={saving}
            >
              {type}
            </button>
          ))}
        </div>
      )}
      <select value={typeDraft} onChange={(e) => setTypeDraft(e.target.value)} disabled={saving}>
        {ACTIVITY_TYPES.map((type) => (
          <option key={type} value={type}>
            {type}
          </option>
        ))}
      </select>
      <button onClick={save} disabled={saving}>
        Save
      </button>
      <button onClick={() => onEditModeChange(false)} disabled={saving}>
        Cancel
      </button>
      {error && <p className="title-edit-error">Failed to save: {error}</p>}
    </div>
  );
}

// Freeform notes are DB-only (no source-file round-trip), so this edits
// independently of the title/type/trim edit-mode flag above and works for
// every file type, including .igc which has no writer.js equivalent.
function NotesSection({ activity, readOnly }) {
  const [updateNotes] = useMutation(UPDATE_ACTIVITY_NOTES);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(activity.notes || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  if (readOnly && !activity.notes) return null;
  if (!editing) {
    return (
      <div className="notes-section">
        {activity.notes ? (
          <p className="notes-text">{activity.notes}</p>
        ) : (
          <p className="notes-text notes-empty">No notes yet.</p>
        )}
        {!readOnly && (
          <button
            className="title-edit-button"
            onClick={() => {
              setDraft(activity.notes || "");
              setError(null);
              setEditing(true);
            }}
          >
            {activity.notes ? "Edit notes" : "Add notes"}
          </button>
        )}
      </div>
    );
  }

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateNotes({ variables: { id: activity.id, notes: draft.trim() } });
      setEditing(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="notes-section">
      <textarea
        className="notes-textarea"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Route conditions, how it felt, gear used..."
        rows={4}
        autoFocus
        disabled={saving}
      />
      <div className="notes-actions">
        <button onClick={save} disabled={saving}>
          Save
        </button>
        <button onClick={() => setEditing(false)} disabled={saving}>
          Cancel
        </button>
      </div>
      {error && <p className="title-edit-error">Failed to save: {error}</p>}
    </div>
  );
}

// Taller grey pill (rather than recharts' default small circle) centered on
// the chart's vertical middle, easier to grab on a touch screen. Spreads the
// rest of the props (recharts passes onMouseDown/onTouchStart/style etc.
// through here) onto the <rect> before the explicit visual attrs below, so
// the dot itself stays draggable instead of silently swallowing touches that
// land on it (it renders isFront, on top of the invisible wide catch-line,
// so a touch landing on the dot never reaches the line's own handler).
function TrimHandleShape({ cx, cy, ...rest }) {
  return (
    <rect
      {...rest}
      x={cx - 7}
      y={cy - 18}
      width={14}
      height={36}
      rx={7}
      fill="#9ca3af"
      stroke="#fff"
      strokeWidth={2}
    />
  );
}

// Immich media map/chart helpers (see docs/TODO.md's "Immich media
// gallery" entry). Kept free of component state so they're plain,
// testable-in-principle transforms over activity.media.

// Finds the track point whose timestamp is closest to a photo/video's
// taken_at, so it can be placed at the matching spot on the map/elevation
// chart. Linear scan is fine here — tracks top out at a few thousand
// points, and this only runs once per media item, not per render frame.
export function nearestPointIndexForTimestamp(pointTimestamps, targetMs) {
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < pointTimestamps.length; i++) {
    const t = pointTimestamps[i];
    if (t == null) continue;
    const diff = Math.abs(new Date(t).getTime() - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

// Grid-snaps geotagged media into clusters so a burst of near-duplicate
// shots doesn't render one overlapping CircleMarker per photo — no
// react-leaflet-cluster dependency needed for this small a marker count.
// ~0.0004 degrees is roughly 40m at this deployment's latitude.
const MEDIA_CLUSTER_GRID_DEGREES = 0.0004;

export function clusterGeoTaggedMedia(media) {
  const groups = new Map();
  for (const m of media) {
    if (m.lat == null || m.lon == null) continue;
    const key = `${Math.round(m.lat / MEDIA_CLUSTER_GRID_DEGREES)}:${Math.round(m.lon / MEDIA_CLUSTER_GRID_DEGREES)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  return [...groups.values()].map((items) => ({
    lat: items.reduce((sum, m) => sum + m.lat, 0) / items.length,
    lon: items.reduce((sum, m) => sum + m.lon, 0) / items.length,
    items,
  }));
}

// Small "taller pill" marker matching TrimHandleShape's existing visual
// language, reused here for a photo/video's position on the elevation
// chart rather than inventing a new marker style.
function MediaPillShape({ cx, cy, isVideo, onEnter, onLeave }) {
  return (
    <g
      style={{ cursor: "pointer" }}
      onMouseEnter={() => onEnter?.(cx, cy)}
      onMouseLeave={() => onLeave?.()}
    >
      <rect
        x={cx - 7}
        y={cy - 18}
        width={14}
        height={36}
        rx={7}
        fill={isVideo ? "#f97316" : "#22c55e"}
        stroke="#fff"
        strokeWidth={2}
      />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize={11}>
        {isVideo ? "\u{1F3AC}" : "\u{1F4F7}"}
      </text>
    </g>
  );
}

export function MediaThumbnail({ activityId, assetId, alt = "" }) {
  return (
    <img
      src={`${apiOrigin()}/api/activities/${activityId}/media/${assetId}/thumbnail`}
      alt={alt || ""}
      loading="lazy"
      // An asset deleted from Immich after the scan 404s; show the empty tile
      // instead of a broken-image icon.
      onError={(e) => (e.currentTarget.style.visibility = "hidden")}
    />
  );
}

// Thumbnail grid + click-to-expand lightbox (image or video playback) for
// every matched Immich asset, regardless of whether it carries GPS.
export function MediaGallery({ activity, title = "Photos & Videos" }) {
  const { unit } = useUnits();
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [touchStartX, setTouchStartX] = useState(null);
  const media = activity.media;

  if (!media || media.length === 0) return null;

  const close = () => setLightboxIndex(null);
  const current = lightboxIndex != null ? media[lightboxIndex] : null;
  const go = (index) => {
    if (index >= 0 && index < media.length) setLightboxIndex(index);
  };

  // Photos carry EXIF GPS but no altitude, so altitude (and the position,
  // when the photo has none) comes from the track point closest in time.
  let location = null;
  if (current) {
    const points = activity.route.coordinates;
    const point =
      points[
        nearestPointIndexForTimestamp(
          points.map((p) => p.timestamp ?? null),
          new Date(current.takenAt).getTime(),
        )
      ];
    const lat = current.lat ?? point?.lat;
    const lon = current.lon ?? point?.lon;
    location = {
      coords: lat != null && lon != null ? `${lat.toFixed(5)}, ${lon.toFixed(5)}` : null,
      altitude: point?.elevation != null ? formatElevation(point.elevation, unit) : null,
    };
  }

  return (
    <>
      {title && <h2>{title}</h2>}
      <div className="media-gallery-grid">
        {media.map((m, i) => (
          <button
            key={m.id}
            type="button"
            className="media-gallery-thumb"
            onClick={() => setLightboxIndex(i)}
          >
            <MediaThumbnail activityId={activity.id} assetId={m.immichAssetId} />
            {m.assetType === "VIDEO" && <span className="media-gallery-video-badge">▶</span>}
          </button>
        ))}
      </div>
      {current && (
        <div
          className="media-lightbox-backdrop"
          onClick={close}
          onTouchStart={(e) => setTouchStartX(e.touches[0].clientX)}
          onTouchEnd={(e) => {
            const dx = e.changedTouches[0].clientX - (touchStartX ?? e.changedTouches[0].clientX);
            if (Math.abs(dx) > 50) go(lightboxIndex + (dx < 0 ? 1 : -1));
            setTouchStartX(null);
          }}
        >
          <div className="media-lightbox-content" onClick={(e) => e.stopPropagation()}>
            {current.assetType === "VIDEO" ? (
              <video
                src={`${apiOrigin()}/api/activities/${activity.id}/media/${current.immichAssetId}`}
                controls
                autoPlay
              />
            ) : (
              <img
                src={`${apiOrigin()}/api/activities/${activity.id}/media/${current.immichAssetId}`}
                alt=""
              />
            )}
            {(location.coords || location.altitude) && (
              <div className="media-lightbox-info">
                {location.coords && <div>{location.coords}</div>}
                {location.altitude && <div>Altitude {location.altitude}</div>}
              </div>
            )}
            <button type="button" className="media-lightbox-close" onClick={close}>
              ✕
            </button>
            {lightboxIndex > 0 && (
              <button
                type="button"
                className="media-lightbox-nav media-lightbox-prev"
                onClick={() => go(lightboxIndex - 1)}
              >
                ‹
              </button>
            )}
            {lightboxIndex < media.length - 1 && (
              <button
                type="button"
                className="media-lightbox-nav media-lightbox-next"
                onClick={() => go(lightboxIndex + 1)}
              >
                ›
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

const REST_SPEED_THRESHOLD_MPS = 0.3;

function speedColor(normalizedSpeed) {
  const hue = 220 * normalizedSpeed;
  return `hsl(${hue}, 70%, 50%)`;
}

// Recharts has no built-in per-segment line coloring, so the "gradient by
// speed" line is faked with an SVG linearGradient whose stops are spread
// evenly along the line (matching the chart's category-based x-axis, which
// already spaces points by index rather than true distance).
function buildSpeedGradientStops(elevationData, maxSpeedMps) {
  const maxSpeed = maxSpeedMps || Math.max(1, ...elevationData.map((p) => p.speedMps || 0));
  const stopCount = Math.min(elevationData.length, 60);
  const step = Math.max(1, Math.floor(elevationData.length / stopCount));
  const stops = [];
  for (let i = 0; i < elevationData.length; i += step) {
    const point = elevationData[i];
    const normalizedSpeed = Math.min(1, (point.speedMps ?? 0) / maxSpeed);
    stops.push({
      offset: `${(i / (elevationData.length - 1 || 1)) * 100}%`,
      color: speedColor(normalizedSpeed),
    });
  }
  const last = elevationData[elevationData.length - 1];
  stops.push({
    offset: "100%",
    color: speedColor(Math.min(1, (last?.speedMps ?? 0) / maxSpeed)),
  });
  return stops;
}

// Leaflet has no per-segment line coloring either, so the route is rendered
// as many short Polylines, each colored by that stretch's average speed
// (same speedColor scale as the elevation chart's gradient, for a
// consistent read between the two). Points are grouped into chunks rather
// than one Polyline per point pair — routes can have thousands of points,
// and thousands of individual Polyline components pans/zooms noticeably
// worse than a bounded number of chunked segments. Consecutive chunks share
// their boundary point so the rendered line stays visually continuous.
const MAX_SPEED_MAP_SEGMENTS = 150;

function buildSpeedMapSegments(positions, elevationData, maxSpeedMps) {
  const n = positions.length;
  if (n < 2) return [];
  const maxSpeed = maxSpeedMps || Math.max(1, ...elevationData.map((p) => p.speedMps || 0));
  const chunkSize = Math.max(1, Math.ceil((n - 1) / MAX_SPEED_MAP_SEGMENTS));
  const segments = [];
  for (let start = 0; start < n - 1; start += chunkSize) {
    const end = Math.min(n - 1, start + chunkSize);
    const chunkSpeeds = elevationData.slice(start, end + 1).map((p) => p.speedMps ?? 0);
    const avgSpeed = chunkSpeeds.reduce((sum, s) => sum + s, 0) / chunkSpeeds.length;
    segments.push({
      positions: positions.slice(start, end + 1),
      color: speedColor(Math.min(1, avgSpeed / maxSpeed)),
    });
  }
  return segments;
}

function buildRestBands(elevationData) {
  const bands = [];
  let start = null;
  elevationData.forEach((point, i) => {
    const resting = (point.speedMps ?? 0) < REST_SPEED_THRESHOLD_MPS;
    if (resting && start === null) {
      start = i;
    } else if (!resting && start !== null) {
      if (i - start > 1) bands.push([start, i - 1]);
      start = null;
    }
  });
  if (start !== null && elevationData.length - start > 1) {
    bands.push([start, elevationData.length - 1]);
  }
  return bands;
}

// A few still points aren't meaningful (GPS jitter can dip under the speed
// threshold for a point or two even while moving) - only pre-crop a
// lead-in/trailing stretch if it lasted at least this long. Measured via
// point timestamps rather than a point count since recording interval
// varies by device.
const MIN_STILLNESS_DURATION_SECONDS = 30;

// Pre-positions the trim handles by walking in from each end while points
// are below REST_SPEED_THRESHOLD_MPS (the same threshold buildRestBands
// uses), then only committing to that crop if the stillness it found lasted
// long enough to be worth trimming. Falls back to the full track when
// there's nothing meaningful to crop at either end.
function suggestTrimRange(elevationData, coordinates) {
  const lastIdx = elevationData.length - 1;
  if (lastIdx < 1) return [0, lastIdx];

  let start = 0;
  while (start < lastIdx && (elevationData[start].speedMps ?? 0) < REST_SPEED_THRESHOLD_MPS) {
    start++;
  }
  const startStillSeconds =
    coordinates[0]?.timestamp != null && coordinates[start]?.timestamp != null
      ? (coordinates[start].timestamp - coordinates[0].timestamp) / 1000
      : 0;
  const suggestedStart = startStillSeconds >= MIN_STILLNESS_DURATION_SECONDS ? start : 0;

  let end = lastIdx;
  while (end > 0 && (elevationData[end].speedMps ?? 0) < REST_SPEED_THRESHOLD_MPS) {
    end--;
  }
  const endStillSeconds =
    coordinates[end]?.timestamp != null && coordinates[lastIdx]?.timestamp != null
      ? (coordinates[lastIdx].timestamp - coordinates[end].timestamp) / 1000
      : 0;
  const suggestedEnd = endStillSeconds >= MIN_STILLNESS_DURATION_SECONDS ? end : lastIdx;

  if (suggestedStart >= suggestedEnd) return [0, lastIdx];
  return [suggestedStart, suggestedEnd];
}

const MAX_GRADE_FRACTION = 0.45; // clamp: Minetti's model is only fit over roughly this range
const MIN_GRADE_WINDOW_METERS = 10; // aggregate this much horizontal distance before computing a grade

// Metabolic cost of running on a grade, normalized to flat-ground cost (1.0
// at grade 0), per Minetti et al. 2002 ("Energy cost of walking and running
// at extreme uphill and downhill slopes", J. Appl. Physiol. 93(3)). Actual
// speed * this multiplier gives the equivalent flat-ground speed for the
// same effort — the basis of grade-adjusted pace (GAP).
const FLAT_RUNNING_COST_J_PER_KG_PER_M = 3.6; // Minetti's C(0), used to normalize the polynomial to a ratio

function gradeCostMultiplier(grade) {
  const g = Math.max(-MAX_GRADE_FRACTION, Math.min(MAX_GRADE_FRACTION, grade));
  const costJPerKgPerM =
    155.4 * g ** 5 - 30.4 * g ** 4 - 43.3 * g ** 3 + 46.3 * g ** 2 + 19.5 * g + 3.6;
  return costJPerKgPerM / FLAT_RUNNING_COST_J_PER_KG_PER_M;
}

// Time-weighted average of the equivalent-flat-ground speed across the
// track, so climbs (which get a pace credit) and descents (a penalty, past
// a certain steepness) don't skew raw avg speed. Consecutive points in
// elevationProfile can be under a meter apart (dense recordings), far too
// close together for a stable grade — elevation noise of a meter or two
// would swing point-to-point grade wildly — so points are accumulated into
// windows of at least MIN_GRADE_WINDOW_METERS before grade is computed,
// while per-step time is still summed exactly within each window.
function computeGradeAdjustedSpeedMps(elevationProfile) {
  let weightedSpeedTime = 0;
  let totalTime = 0;
  let windowStart = 0;
  let windowDt = 0;
  for (let i = 1; i < elevationProfile.length; i++) {
    const prev = elevationProfile[i - 1];
    const curr = elevationProfile[i];
    const stepDist = curr.distanceMeters - prev.distanceMeters;
    const speedMps = curr.speedMps;
    if (!(stepDist > 0) || !(speedMps > 0)) continue;
    windowDt += stepDist / speedMps;

    const windowDist = curr.distanceMeters - elevationProfile[windowStart].distanceMeters;
    const isLastPoint = i === elevationProfile.length - 1;
    if (windowDist < MIN_GRADE_WINDOW_METERS && !isLastPoint) continue;
    if (!(windowDist > 0) || !(windowDt > 0)) {
      windowStart = i;
      windowDt = 0;
      continue;
    }

    const grade = (curr.elevation - elevationProfile[windowStart].elevation) / windowDist;
    const avgSpeedMps = windowDist / windowDt;
    const adjustedSpeedMps = avgSpeedMps * gradeCostMultiplier(grade);
    weightedSpeedTime += adjustedSpeedMps * windowDt;
    totalTime += windowDt;
    windowStart = i;
    windowDt = 0;
  }
  return totalTime > 0 ? weightedSpeedTime / totalTime : null;
}

// Saves the range set by the two draggable ReferenceLine handles on the
// elevation chart (see ActivityDetail below). Destructive-action
// confirmation since trimActivity permanently deletes GPX track points.
function TrimControls({ activity, pointCount, trimRange, onSaved }) {
  const [trimActivity] = useMutation(TRIM_ACTIVITY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [start, end] = trimRange;
  const trimmed = start > 0 || end < pointCount - 1;

  const save = async () => {
    if (
      !window.confirm(
        "Trimming removes the track points outside the handles from the file. The original stays saved on the server, and you can restore it from this page. Continue?",
      )
    ) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await trimActivity({ variables: { id: activity.id, startIndex: start, endIndex: end } });
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="trim-controls">
      <p className="chart-hint">
        Drag the two vertical handles on the chart above to set the trim range.
      </p>
      <button onClick={save} disabled={saving || !trimmed}>
        Trim &amp; Save
      </button>
      {error && <p className="title-edit-error">Failed to save: {error}</p>}
    </div>
  );
}

// Surfaces the backend's outlier detector (track/outliers.js) for this one
// activity: shows original vs. cleaned track on a map plus a stats diff, and
// lets the user opt in to permanently rewriting the source file to drop the
// flagged points. Self-hides when the activity has no flagged points, so it
// costs nothing to always render on the page. Unlike title/type/trim
// editing, this supports .igc as well (igc/writer.js can drop B-records).
function OutlierCleanup({ activity }) {
  const { unit } = useUnits();
  const { data, loading, error, refetch } = useQuery(GET_ACTIVITY_OUTLIER_DIFF, {
    variables: { id: activity.id },
  });
  const [cleanOutliers, { loading: cleaning }] = useMutation(CLEAN_ACTIVITY_OUTLIERS);
  const [saveError, setSaveError] = useState(null);

  if (loading || error || !data?.activityOutlierDiff) return null;
  const diff = data.activityOutlierDiff;
  if (diff.outlierPoints.length === 0) return null;

  const removedSet = new Set(diff.outlierPoints.map((p) => p.index));
  const originalPositions = activity.route.coordinates.map((p) => [p.lat, p.lon]);
  const cleanedPositions = originalPositions.filter((_, i) => !removedSet.has(i));
  const outlierPositions = diff.outlierPoints.map((p) => [p.lat, p.lon]);

  const save = async () => {
    if (
      !window.confirm(
        `Remove ${diff.outlierPoints.length} flagged GPS point(s) from the source file? The original stays saved on the server, and you can restore it from this page.`,
      )
    ) {
      return;
    }
    setSaveError(null);
    try {
      await cleanOutliers({ variables: { id: activity.id } });
      await refetch();
    } catch (e) {
      setSaveError(e.message);
    }
  };

  return (
    <div className="outlier-cleanup">
      <h2>⚠️ GPS Anomalies ({diff.outlierPoints.length})</h2>
      <p className="chart-hint">
        These points imply an implausible speed jump (device jitter or a GPS teleport glitch). Grey
        is the original track, blue is the track with the flagged points removed; red markers are
        the flagged points themselves.
      </p>
      <div className="stats-table-wrap">
        <table className="stats-table">
          <thead>
            <tr>
              <th></th>
              <th>Original</th>
              <th>Cleaned</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Max Speed</td>
              <td>{formatSpeed(diff.originalMaxSpeedMps, unit)}</td>
              <td>{formatSpeed(diff.cleanedMaxSpeedMps, unit)}</td>
            </tr>
            <tr>
              <td>Distance</td>
              <td>{formatDistance(diff.originalDistanceMeters, unit)}</td>
              <td>{formatDistance(diff.cleanedDistanceMeters, unit)}</td>
            </tr>
            <tr>
              <td>Points</td>
              <td>{diff.originalPointCount}</td>
              <td>{diff.cleanedPointCount}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {originalPositions.length > 0 && (
        <MapContainer
          bounds={originalPositions}
          boundsOptions={{ padding: [20, 20] }}
          className="activity-map"
        >
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <Polyline positions={originalPositions} pathOptions={{ color: "#9ca3af", weight: 2 }} />
          <Polyline positions={cleanedPositions} pathOptions={{ color: "#2563eb", weight: 3 }} />
          {outlierPositions.map((pos, i) => (
            <CircleMarker
              key={i}
              center={pos}
              radius={7}
              pathOptions={{ color: "#fff", weight: 2, fillColor: "#ef4444", fillOpacity: 1 }}
            />
          ))}
        </MapContainer>
      )}
      <div className="trim-controls">
        <button onClick={save} disabled={cleaning}>
          Clean &amp; Save
        </button>
        {saveError && <p className="title-edit-error">Failed to save: {saveError}</p>}
      </div>
    </div>
  );
}

// Turns a flat list of flagged point indices into contiguous [start, end]
// ranges, same grouping style as buildRestBands above — used to shade the
// flagged stretches on the before/after elevation chart below.
function groupConsecutiveIndices(indices) {
  const sorted = [...indices].sort((a, b) => a - b);
  const runs = [];
  let start = null;
  let prev = null;
  for (const i of sorted) {
    if (start === null) {
      start = i;
    } else if (i !== prev + 1) {
      runs.push([start, prev]);
      start = i;
    }
    prev = i;
  }
  if (start !== null) runs.push([start, prev]);
  return runs;
}

function ElevationFixTool({ activity }) {
  const { unit } = useUnits();
  const { data, loading, error, refetch } = useQuery(GET_ACTIVITY_ELEVATION_FIX_DIFF, {
    variables: { id: activity.id },
  });
  const [fixElevationSpikes, { loading: fixing }] = useMutation(FIX_ACTIVITY_ELEVATION_SPIKES);
  const [saveError, setSaveError] = useState(null);

  if (loading || error || !data?.activityElevationFixDiff) return null;
  const diff = data.activityElevationFixDiff;
  if (diff.spikePoints.length === 0) return null;

  const correctedByIndex = new Map(diff.spikePoints.map((p) => [p.index, p.correctedElevation]));
  const chartData = activity.route.elevationProfile.map((p, i) => ({
    idx: i,
    original: elevationValue(p.elevation, unit),
    corrected: elevationValue(
      correctedByIndex.has(i) ? correctedByIndex.get(i) : p.elevation,
      unit,
    ),
  }));
  const spikeBands = groupConsecutiveIndices(diff.spikePoints.map((p) => p.index));
  const correctedElevations = chartData.map((p) => p.corrected);
  const elevationPadding = unit === "imperial" ? 30 : 10;
  const spikeElevationDomain = [
    Math.floor(Math.min(...correctedElevations) - elevationPadding),
    Math.ceil(Math.max(...correctedElevations) + elevationPadding),
  ];

  const save = async () => {
    if (
      !window.confirm(
        `Normalize ${diff.spikePoints.length} flagged elevation point(s) in the source file? The original stays saved on the server, and you can restore it from this page.`,
      )
    ) {
      return;
    }
    setSaveError(null);
    try {
      await fixElevationSpikes({ variables: { id: activity.id } });
      await refetch();
    } catch (e) {
      setSaveError(e.message);
    }
  };

  return (
    <div className="outlier-cleanup">
      <h2>⚠️ Elevation Spikes ({diff.spikePoints.length})</h2>
      <p className="chart-hint">
        These points imply a sudden elevation jump that doesn&apos;t match a GPS teleport or real
        terrain — a bad altitude reading. Grey is the original elevation profile, blue is the
        profile with the flagged stretches normalized by interpolating between their nearest good
        neighbors.
      </p>
      <div className="stats-table-wrap">
        <table className="stats-table">
          <thead>
            <tr>
              <th></th>
              <th>Original</th>
              <th>Normalized</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Elevation Gain</td>
              <td>{formatElevation(diff.originalElevationGain, unit)}</td>
              <td>{formatElevation(diff.correctedElevationGain, unit)}</td>
            </tr>
            <tr>
              <td>Elevation Loss</td>
              <td>{formatElevation(diff.originalElevationLoss, unit)}</td>
              <td>{formatElevation(diff.correctedElevationLoss, unit)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ResponsiveContainer width="100%" height={250} className="elevation-chart">
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="idx" hide />
          <YAxis
            domain={spikeElevationDomain}
            tickFormatter={(v) => String(Math.round(v))}
            label={{
              value: `Elevation (${elevationUnitLabel(unit)})`,
              angle: -90,
              position: "insideLeft",
            }}
          />
          <Tooltip
            contentStyle={{ background: "rgba(17, 24, 39, 0.92)", border: "none", borderRadius: 6 }}
            labelStyle={{ color: "#e5e7eb" }}
            itemStyle={{ color: "#e5e7eb" }}
          />
          <Legend />
          {spikeBands.map(([start, end]) => (
            <ReferenceArea
              key={`${start}-${end}`}
              x1={start}
              x2={end}
              fill="#ef4444"
              fillOpacity={0.15}
              strokeOpacity={0}
            />
          ))}
          <Line
            type="monotone"
            dataKey="original"
            name="Original"
            stroke="#9ca3af"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="corrected"
            name="Normalized"
            stroke="#2563eb"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
      <div className="trim-controls">
        <button onClick={save} disabled={fixing}>
          Normalize &amp; Save
        </button>
        {saveError && <p className="title-edit-error">Failed to save: {saveError}</p>}
      </div>
    </div>
  );
}

// Replaces the recorded elevation with ground elevation from a terrain model
// (backend/src/track/terrain.ts), for a track whose positions are good but
// whose altitude is not. Loads only on request: the preview makes the server
// download terrain data.
function TerrainElevationTool({ activity, onApplied }) {
  const { unit } = useUnits();
  const [loadDiff, { data, loading, error }] = useLazyQuery(GET_ACTIVITY_TERRAIN_ELEVATION_DIFF, {
    variables: { id: activity.id },
    fetchPolicy: "network-only",
  });
  const [applyTerrain, { loading: applying }] = useMutation(APPLY_TERRAIN_ELEVATION);
  const [saveError, setSaveError] = useState(null);

  const diff = data?.activityTerrainElevationDiff;
  const chartData =
    diff &&
    activity.route.elevationProfile.map((p, i) => ({
      idx: i,
      original: elevationValue(p.elevation, unit),
      corrected: elevationValue(diff.elevations[i], unit),
    }));

  const save = async () => {
    if (
      !window.confirm(
        "Replace every elevation in the source file with the terrain elevation? The original stays saved on the server, and you can restore it from this page.",
      )
    ) {
      return;
    }
    setSaveError(null);
    try {
      await applyTerrain({ variables: { id: activity.id } });
      await onApplied();
    } catch (e) {
      setSaveError(e.message);
    }
  };

  return (
    <div className="outlier-cleanup">
      <h2>Terrain Elevation</h2>
      <p className="chart-hint">
        If the recorded altitude is wrong but the route on the map is right, replace the altitude
        with the ground elevation under each point.
      </p>
      {!diff && (
        <div className="trim-controls">
          <button onClick={() => loadDiff()} disabled={loading}>
            {loading ? "Loading terrain…" : "Preview Terrain Elevation"}
          </button>
          {error && <p className="title-edit-error">Failed to load: {error.message}</p>}
        </div>
      )}
      {diff && (
        <>
          <div className="stats-table-wrap">
            <table className="stats-table">
              <thead>
                <tr>
                  <th></th>
                  <th>Recorded</th>
                  <th>Terrain</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Elevation Gain</td>
                  <td>{formatElevation(diff.originalElevationGain, unit)}</td>
                  <td>{formatElevation(diff.correctedElevationGain, unit)}</td>
                </tr>
                <tr>
                  <td>Elevation Loss</td>
                  <td>{formatElevation(diff.originalElevationLoss, unit)}</td>
                  <td>{formatElevation(diff.correctedElevationLoss, unit)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <ResponsiveContainer width="100%" height={250} className="elevation-chart">
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="idx" hide />
              <YAxis
                domain={["auto", "auto"]}
                tickFormatter={(v) => String(Math.round(v))}
                label={{
                  value: `Elevation (${elevationUnitLabel(unit)})`,
                  angle: -90,
                  position: "insideLeft",
                }}
              />
              <Tooltip
                contentStyle={{
                  background: "rgba(17, 24, 39, 0.92)",
                  border: "none",
                  borderRadius: 6,
                }}
                labelStyle={{ color: "#e5e7eb" }}
                itemStyle={{ color: "#e5e7eb" }}
              />
              <Legend />
              <Line
                type="monotone"
                dataKey="original"
                name="Recorded"
                stroke="#9ca3af"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="corrected"
                name="Terrain"
                stroke="#2563eb"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
          <div className="trim-controls">
            <button onClick={save} disabled={applying}>
              Replace &amp; Save
            </button>
            {saveError && <p className="title-edit-error">Failed to save: {saveError}</p>}
          </div>
        </>
      )}
    </div>
  );
}

// Resets pan/zoom back to the track bounds.
function ResetViewControl({ positions }) {
  const map = useMap();
  return (
    <button
      type="button"
      className="map-reset-btn"
      aria-label="Reset map view"
      title="Reset view"
      onClick={() => map.fitBounds(positions, { padding: [20, 20] })}
    >
      ⟲
    </button>
  );
}

// Lightweight search-by-title picker for choosing a second activity to
// compare against. Mirrors Dashboard's debounced search-input pattern
// rather than introducing a new one, backed by the same `activities(search)`
// query with a trimmed field selection (SEARCH_ACTIVITIES_FOR_COMPARE).
function ActivityPicker({ excludeId, onSelect, onClose }) {
  const { unit } = useUnits();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const timeout = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  const { data, loading } = useQuery(SEARCH_ACTIVITIES_FOR_COMPARE, {
    variables: { search: search || undefined, limit: 8 },
  });
  const results = (data?.activities ?? []).filter((a) => a.id !== excludeId);

  return (
    <div className="compare-picker">
      <input
        type="text"
        autoFocus
        placeholder="Search activities to compare..."
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
      />
      {loading && <span className="filter-loading">Searching…</span>}
      {search && !loading && results.length === 0 && (
        <p className="chart-hint">No matching activities.</p>
      )}
      {results.length > 0 && (
        <ul className="compare-picker-results">
          {results.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => onSelect(a.id)}>
                <span className="activity-list-title">{a.title}</span>
                <span className="activity-list-meta">
                  <span className="activity-type-badge">{activityTypeLabel(a.activityType)}</span>{" "}
                  {new Date(a.startTime).toLocaleDateString()} ·{" "}
                  {formatDistance(a.distanceMeters, unit)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="title-edit-button" onClick={onClose}>
        Cancel
      </button>
    </div>
  );
}

// Delta cell for the compare stats table: signs the difference and formats
// it with the same formatter used for the raw value (formatDuration takes
// no unit arg, so the extra `unit` argument is simply ignored there).
function diffLabel(primary, compare, formatFn, unit = undefined) {
  if (primary == null || compare == null) return "—";
  const delta = compare - primary;
  const sign = delta > 0 ? "+" : delta < 0 ? "−" : "±";
  return `${sign}${formatFn(Math.abs(delta), unit)}`;
}

// Additive comparison view: doesn't touch the primary elevation chart above
// (still index-based, per its own big comment on why "dist" can't key
// Reference* components). This chart uses its own two-Line overlay keyed by
// percent-of-distance-covered instead of point index, since the two
// activities being compared can have very different point counts/lengths
// and raw index alignment would badly misrepresent them.
function ComparisonSection({ activity }) {
  const href = usePersonHref();
  const { unit } = useUnits();
  const [compareId, setCompareId] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { data } = useQuery(GET_ACTIVITY, { variables: { id: compareId }, skip: !compareId });
  const compareActivity = data?.activity;

  if (!compareId) {
    return (
      <div className="comparison-section">
        {pickerOpen ? (
          <ActivityPicker
            excludeId={activity.id}
            onSelect={(id) => {
              setCompareId(id);
              setPickerOpen(false);
            }}
            onClose={() => setPickerOpen(false)}
          />
        ) : (
          <button type="button" className="title-edit-button" onClick={() => setPickerOpen(true)}>
            Compare with another activity
          </button>
        )}
      </div>
    );
  }

  if (!compareActivity) {
    return (
      <div className="comparison-section">
        <p>Loading comparison…</p>
      </div>
    );
  }

  const totalPrimaryDist = activity.distanceMeters || 1;
  const primarySeries = activity.route.elevationProfile.map((p) => ({
    pct: (p.distanceMeters / totalPrimaryDist) * 100,
    elevation: elevationValue(p.elevation, unit),
  }));
  const totalCompareDist = compareActivity.distanceMeters || 1;
  const compareSeries = compareActivity.route.elevationProfile.map((p) => ({
    pct: (p.distanceMeters / totalCompareDist) * 100,
    elevation: elevationValue(p.elevation, unit),
  }));
  const combinedElevations = [...primarySeries, ...compareSeries].map((p) => p.elevation);
  const comparePadding = unit === "imperial" ? 30 : 10;
  const compareElevationDomain: (number | string)[] =
    combinedElevations.length > 0
      ? [
          Math.floor(Math.min(...combinedElevations) - comparePadding),
          Math.ceil(Math.max(...combinedElevations) + comparePadding),
        ]
      : [0, "auto"];

  const rows = [
    [
      "Distance",
      formatDistance(activity.distanceMeters, unit),
      formatDistance(compareActivity.distanceMeters, unit),
      diffLabel(activity.distanceMeters, compareActivity.distanceMeters, formatDistance, unit),
    ],
    [
      "Duration",
      formatDuration(activity.durationSeconds),
      formatDuration(compareActivity.durationSeconds),
      diffLabel(activity.durationSeconds, compareActivity.durationSeconds, formatDuration),
    ],
    [
      "Elevation Gain",
      formatElevation(activity.totalElevationGain, unit),
      formatElevation(compareActivity.totalElevationGain, unit),
      diffLabel(
        activity.totalElevationGain,
        compareActivity.totalElevationGain,
        formatElevation,
        unit,
      ),
    ],
    [
      "Avg Speed",
      formatSpeed(activity.avgSpeedMps, unit),
      formatSpeed(compareActivity.avgSpeedMps, unit),
      diffLabel(activity.avgSpeedMps, compareActivity.avgSpeedMps, formatSpeed, unit),
    ],
  ];

  return (
    <div className="comparison-section">
      <h2>Compare</h2>
      <div className="stats-table-wrap">
        <table className="stats-table">
          <thead>
            <tr>
              <th></th>
              <th>{activity.title}</th>
              <th>{compareActivity.title}</th>
              <th>Δ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, primary, compare, delta]) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{primary}</td>
                <td>{compare}</td>
                <td>{delta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="chart-hint">
        Elevation profiles aligned by percent of distance covered (rather than point index), since
        the two tracks may have different lengths.
      </p>
      <ResponsiveContainer width="100%" height={250} className="elevation-chart">
        <LineChart>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            dataKey="pct"
            type="number"
            domain={[0, 100]}
            tickFormatter={(v) => `${Math.round(v)}%`}
            label={{ value: "Distance covered (%)", position: "insideBottom", offset: -5 }}
          />
          <YAxis
            domain={compareElevationDomain as [number, number]}
            tickFormatter={(v) => String(Math.round(v))}
            label={{
              value: `Elevation (${elevationUnitLabel(unit)})`,
              angle: -90,
              position: "insideLeft",
            }}
          />
          <Tooltip
            formatter={(v) => `${Math.round(Number(v))} ${elevationUnitLabel(unit)}`}
            labelFormatter={(v) => `${Math.round(v)}%`}
            contentStyle={{ background: "rgba(17, 24, 39, 0.92)", border: "none", borderRadius: 6 }}
            labelStyle={{ color: "#e5e7eb" }}
            itemStyle={{ color: "#e5e7eb" }}
          />
          <Legend />
          <Line
            data={primarySeries}
            type="monotone"
            dataKey="elevation"
            name={activity.title}
            stroke="#2563eb"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            data={compareSeries}
            type="monotone"
            dataKey="elevation"
            name={compareActivity.title}
            stroke="#f97316"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>

      <p>
        <Link to={href(`/activities/${compareActivity.id}`)}>View {compareActivity.title}</Link>{" "}
        <button type="button" className="title-edit-button" onClick={() => setCompareId(null)}>
          Remove comparison
        </button>
      </p>
    </div>
  );
}

// "Did this with...": the owner picks who else this activity counts for.
// A shared activity shows up in the recipient's list, totals, PRs, streaks
// and heatmap exactly like their own.
function SharingSection({ activity }) {
  const { data } = useQuery(GET_PEOPLE);
  const [setSharedWith, { loading }] = useMutation(SET_ACTIVITY_SHARED_WITH);
  const [error, setError] = useState(null);
  const others = (data?.people ?? []).filter((p) => p !== activity.owner);
  if (others.length === 0) return null;

  const toggle = async (name, checked) => {
    setError(null);
    const people = checked
      ? [...activity.sharedWith, name]
      : activity.sharedWith.filter((p) => p !== name);
    try {
      await setSharedWith({ variables: { id: activity.id, people } });
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="sharing-section">
      <span>Did this with:</span>
      {others.map((name) => (
        <label key={name}>
          <input
            type="checkbox"
            checked={activity.sharedWith.includes(name)}
            onChange={(e) => toggle(name, e.target.checked)}
            disabled={loading}
          />{" "}
          {name}
        </label>
      ))}
      {error && <p className="title-edit-error">Failed to share: {error}</p>}
    </div>
  );
}

// For the owner: permanently removes both the DB row and the source
// .gpx/.igc/.skiz file (see deleteActivity resolver) — irreversible, so this
// requires the same window.confirm guard used by the other destructive
// action on this page (OutlierCleanup's "Clean & Save"). For a share
// recipient the same mutation only removes them from the share.
// Shown once the track itself has been edited (trim, cleanup, elevation fix),
// not for title or type edits: the server keeps the file as first uploaded
// (backend/src/backup.ts), and this puts it back.
function RestoreOriginal({ activity, onRestored }) {
  const [restore, { loading }] = useMutation(RESTORE_ACTIVITY_ORIGINAL);
  const [error, setError] = useState(null);

  const handleRestore = async () => {
    if (
      !window.confirm(
        "Restore the file as it was first uploaded? This undoes every trim and cleanup, and the title and type go back to the original too. Your notes stay. The current version is kept in the server's backups.",
      )
    ) {
      return;
    }
    setError(null);
    try {
      await restore({ variables: { id: activity.id } });
      await onRestored();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="trim-controls">
      <p className="chart-hint">
        The track has been edited. The original file is saved on the server.
      </p>
      <button onClick={handleRestore} disabled={loading}>
        {loading ? "Restoring…" : "Restore original"}
      </button>
      {error && <p className="title-edit-error">Failed to restore: {error}</p>}
    </div>
  );
}

// Shown only once Immich is set up in Settings; rescans just this activity.
function RescanMediaSection({ activity, onScanned }) {
  const { data } = useQuery(GET_IMMICH_SETTINGS);
  const [scanMedia, { loading: scanning }] = useMutation(SCAN_ACTIVITY_MEDIA);
  const [status, setStatus] = useState(null);

  if (!data?.immichSettings.configured) return null;

  const handleScan = async () => {
    setStatus(null);
    try {
      const { data: scanData } = await scanMedia({ variables: { activityIds: [activity.id] } });
      await onScanned();
      const matched = scanData.scanActivityMedia.matchedAssets;
      setStatus(
        `Found ${matched} photo${matched === 1 ? "" : "s"} or video${matched === 1 ? "" : "s"}.`,
      );
    } catch (e) {
      setStatus(`Scan failed: ${e.message}`);
    }
  };

  return (
    <div className="rescan-media-section">
      <button onClick={handleScan} disabled={scanning}>
        {scanning ? "Scanning Immich…" : "Rescan Immich for photos and videos"}
      </button>
      {status && <p className="chart-hint">{status}</p>}
    </div>
  );
}

function DeleteActivitySection({ activity, isOwner }) {
  const [deleteActivity, { loading: deleting }] = useMutation(DELETE_ACTIVITY);
  const [error, setError] = useState(null);
  const href = usePersonHref();

  const handleDelete = async () => {
    if (
      !window.confirm(
        isOwner
          ? `Delete "${activity.title}"? This removes the activity. A copy of its file stays in the server's backups folder, but the app can't bring it back.`
          : `Remove "${activity.title}" from your activities? ${activity.owner} keeps it.`,
      )
    ) {
      return;
    }
    setError(null);
    try {
      await deleteActivity({ variables: { id: activity.id } });
      router.push(href("") as Href);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="delete-activity-section">
      <button className="delete-activity-button" onClick={handleDelete} disabled={deleting}>
        {deleting ? "Removing…" : isOwner ? "Delete Activity" : "Remove from my activities"}
      </button>
      {error && <p className="title-edit-error">Failed to delete: {error}</p>}
    </div>
  );
}

// similarActivities comes from a resolver-side ST_HausdorffDistance spatial
// match (see backend/src/graphql/resolvers.js), already filtered/sorted/
// capped server-side — this just hides the section entirely when empty
// rather than rendering an empty heading.
function SimilarActivitiesSection({ activity }) {
  const { unit } = useUnits();
  const href = usePersonHref();
  if (activity.similarActivities.length === 0) return null;

  return (
    <section className="on-this-day">
      <h2>Similar Past Activities</h2>
      <ul className="on-this-day-list">
        {activity.similarActivities.map((match) => (
          <li key={match.id}>
            <Link to={href(`/activities/${match.id}`)}>
              {match.title} — {new Date(match.startTime).toLocaleDateString()} (
              {activityTypeLabel(match.activityType)}, {formatDistance(match.distanceMeters, unit)})
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ActivityDetail() {
  const { id, person } = useLocalSearchParams<{ id: string; person: string }>();
  const { unit } = useUnits();
  const { data, loading, error, refetch } = useQuery(GET_ACTIVITY, { variables: { id } });
  const { data: recordsData } = useQuery(GET_PERSONAL_RECORDS);
  const [editMode, setEditMode] = useState(false);
  const [trimRange, setTrimRange] = useState(null);
  const [dragging, setDragging] = useState(null); // null | "start" | "end"
  const [hoverIndex, setHoverIndex] = useState(null); // synced chart<->map hover position
  const [hoveredMedia, setHoveredMedia] = useState(null); // {media, cx, cy} while hovering a MediaPillShape

  if (loading) return <p>Loading...</p>;
  if (error) return <p>Error loading activity: {error.message}</p>;
  if (!data.activity) return <p>Activity not found.</p>;

  const activity = data.activity;
  const isOwner = activity.owner === person;
  const personalRecord = recordsData?.personalRecordsByType.find(
    (r) => r.activityType === activity.activityType,
  );
  const positions = activity.route.coordinates.map((p) => [p.lat, p.lon]);
  const pointTimestamps = activity.route.coordinates.map((p) => p.timestamp ?? null);
  const elevationData = activity.route.elevationProfile.map((p, i) => ({
    idx: i,
    dist: distanceValue(p.distanceMeters, unit).toFixed(2),
    elevation: elevationValue(p.elevation, unit),
    speedMps: p.speedMps,
    hr: p.hr ?? null,
  }));
  // Places each matched photo/video at the track index whose timestamp is
  // closest to its taken_at; a video also gets an end index from
  // durationSeconds so it renders as a short highlighted span rather than a
  // single point.
  const mediaChartMarkers = (activity.media ?? []).map((m) => {
    const takenAtMs = new Date(m.takenAt).getTime();
    const startIdx = nearestPointIndexForTimestamp(pointTimestamps, takenAtMs);
    const endIdx =
      m.assetType === "VIDEO" && m.durationSeconds
        ? nearestPointIndexForTimestamp(pointTimestamps, takenAtMs + m.durationSeconds * 1000)
        : startIdx;
    return { media: m, startIdx, endIdx: Math.max(startIdx, endIdx) };
  });
  const geoTaggedMediaClusters = clusterGeoTaggedMedia(activity.media ?? []);
  // Most of the 500+ existing activities are GPS-only tracks with no paired
  // HR strap, so the HR chart/tiles only render when this particular
  // activity's GPX actually carried <gpxtpx:hr> data (IGC/.skiz never do).
  const hasHrData = activity.avgHr != null;
  const elevations = elevationData.map((p) => p.elevation);
  const elevationPadding = unit === "imperial" ? 30 : 10;
  const elevationDomain: (number | string)[] =
    elevations.length > 0
      ? [
          Math.floor(Math.min(...elevations) - elevationPadding),
          Math.ceil(Math.max(...elevations) + elevationPadding),
        ]
      : [0, "auto"];
  const elevationMid =
    elevations.length > 0 ? (Number(elevationDomain[0]) + Number(elevationDomain[1])) / 2 : 0;
  const speedGradientStops = buildSpeedGradientStops(elevationData, activity.maxSpeedMps);
  const restBands = buildRestBands(elevationData);
  const gradeAdjustedSpeedMps = computeGradeAdjustedSpeedMps(activity.route.elevationProfile);
  const runCount = activity.route.liftSegments.filter((seg) => seg.elevationGainMeters > 0).length;

  const [trimStart, trimEnd] = trimRange ?? [0, elevationData.length - 1];
  const trimActive =
    editMode && !activity.isManual && isEditable(activity, person) && trimRange !== null;
  const visiblePositions = trimActive ? positions.slice(trimStart, trimEnd + 1) : positions;
  const visibleElevationData = trimActive
    ? elevationData.slice(trimStart, trimEnd + 1)
    : elevationData;
  const speedMapSegments = buildSpeedMapSegments(
    visiblePositions,
    visibleElevationData,
    activity.maxSpeedMps,
  );
  const movingSpeeds = visibleElevationData
    .map((p) => p.speedMps ?? 0)
    .filter((s) => s >= REST_SPEED_THRESHOLD_MPS);
  const minMovingSpeedMps = movingSpeeds.length > 0 ? Math.min(...movingSpeeds) : 0;

  // Drag handles report position via recharts' own hit-testing
  // (activeTooltipIndex, computed against the chart's real pixel scale)
  // rather than manual pixel math, so it stays accurate regardless of
  // chart margins/axis width. Same handler serves mouse and touch since
  // recharts passes the same shape of state for both.
  const handleChartDrag = (state) => {
    if (!dragging) {
      const idx = state?.activeTooltipIndex;
      setHoverIndex(idx == null ? null : idx);
      return;
    }
    const idx = state?.activeTooltipIndex;
    if (idx == null) return;
    if (dragging === "start") {
      setTrimRange([Math.max(0, Math.min(idx, trimEnd)), trimEnd]);
    } else {
      setTrimRange([trimStart, Math.min(elevationData.length - 1, Math.max(idx, trimStart))]);
    }
  };
  const endDrag = () => setDragging(null);
  const clearHover = () => setHoverIndex(null);

  // Finds the closest track point to a map mousemove event, so hovering the
  // route on the map can drive the same hoverIndex the elevation chart uses.
  // Nearest-neighbor scan over visiblePositions is fine here: single-activity
  // tracks top out at a few thousand points, no spatial index needed.
  const handleMapHover = (e) => {
    if (visiblePositions.length === 0) return;
    const { lat, lng } = e.latlng;
    let bestIdx = 0;
    let bestDist = Infinity;
    visiblePositions.forEach(([plat, plon], i) => {
      const d = (plat - lat) ** 2 + (plon - lng) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    });
    setHoverIndex(bestIdx + trimStart);
  };

  const enterEditMode = () => {
    setTrimRange(suggestTrimRange(elevationData, activity.route.coordinates));
    setEditMode(true);
  };
  const exitEditMode = () => {
    setTrimRange(null);
    setEditMode(false);
  };

  return (
    <div>
      <ActivityNav activity={activity} />

      <ActivityHeader
        activity={activity}
        person={person}
        record={personalRecord}
        editMode={editMode}
        onEditModeChange={(next) => (next ? enterEditMode() : exitEditMode())}
      />

      {isOwner && <SharingSection activity={activity} />}

      <NotesSection activity={activity} readOnly={!isOwner} />

      <div className="metrics-grid">
        <div className="metric-tile">
          <span className="metric-icon" aria-hidden="true">
            ⏱
          </span>
          <span className="metric-body">
            <span className="metric-value">{formatDuration(activity.durationSeconds)}</span>
            <span className="metric-label">Duration</span>
          </span>
        </div>
        <div className="metric-tile">
          <span className="metric-icon" aria-hidden="true">
            📏
          </span>
          <span className="metric-body">
            <span className="metric-value">{formatDistance(activity.distanceMeters, unit)}</span>
            <span className="metric-label">Distance</span>
          </span>
        </div>
        <div className="metric-tile">
          <span className="metric-icon" aria-hidden="true">
            ⚡
          </span>
          <span className="metric-body">
            <span className="metric-value">{formatSpeed(activity.avgSpeedMps, unit)}</span>
            <span className="metric-label">Avg Speed</span>
          </span>
        </div>
        {activity.movingAvgSpeedMps != null && (
          <div className="metric-tile">
            <span className="metric-icon" aria-hidden="true">
              🏃
            </span>
            <span className="metric-body">
              <span className="metric-value">{formatSpeed(activity.movingAvgSpeedMps, unit)}</span>
              <span className="metric-label">Moving Speed</span>
            </span>
          </div>
        )}
        <div className="metric-tile">
          <span className="metric-icon" aria-hidden="true">
            🚀
          </span>
          <span className="metric-body">
            <span className="metric-value">{formatSpeed(activity.maxSpeedMps, unit)}</span>
            <span className="metric-label">Max Speed</span>
          </span>
        </div>
        {hasHrData && (
          <div className="metric-tile">
            <span className="metric-icon" aria-hidden="true">
              ❤️
            </span>
            <span className="metric-body">
              <span className="metric-value">{Math.round(activity.avgHr)} bpm</span>
              <span className="metric-label">Avg Heart Rate</span>
            </span>
          </div>
        )}
        {hasHrData && (
          <div className="metric-tile">
            <span className="metric-icon" aria-hidden="true">
              💓
            </span>
            <span className="metric-body">
              <span className="metric-value">{Math.round(activity.maxHr)} bpm</span>
              <span className="metric-label">Max Heart Rate</span>
            </span>
          </div>
        )}
        {gradeAdjustedSpeedMps != null && (
          <div className="metric-tile">
            <span className="metric-icon" aria-hidden="true">
              📐
            </span>
            <span className="metric-body">
              <span className="metric-value">{formatSpeed(gradeAdjustedSpeedMps, unit)}</span>
              <span className="metric-label">Grade-Adjusted Pace</span>
            </span>
          </div>
        )}
        <div className="metric-tile">
          <span className="metric-icon" aria-hidden="true">
            ⛰️
          </span>
          <span className="metric-body">
            <span className="metric-value">
              {formatElevation(activity.totalElevationGain, unit)}
            </span>
            <span className="metric-label">Elevation Gain</span>
          </span>
        </div>
        {runCount > 0 && (
          <div className="metric-tile">
            <span className="metric-icon" aria-hidden="true">
              {activityTypeIcon(activity.activityType) ?? "🚡"}
            </span>
            <span className="metric-body">
              <span className="metric-value">{runCount}</span>
              <span className="metric-label">Runs</span>
            </span>
          </div>
        )}
        <div className="metric-tile">
          <span className="metric-icon" aria-hidden="true">
            📉
          </span>
          <span className="metric-body">
            <span className="metric-value">
              {formatElevation(activity.totalElevationLoss, unit)}
            </span>
            <span className="metric-label">Elevation Loss</span>
          </span>
        </div>
      </div>

      {visiblePositions.length > 0 && (
        <MapContainer
          bounds={visiblePositions}
          boundsOptions={{ padding: [20, 20] }}
          className="activity-map"
        >
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {speedMapSegments.map((segment, i) => (
            <Polyline
              key={i}
              positions={segment.positions}
              pathOptions={{ color: segment.color, weight: 4 }}
              eventHandlers={{
                mousemove: handleMapHover,
                mouseout: clearHover,
              }}
            />
          ))}
          <ResetViewControl positions={visiblePositions} />
          {hoverIndex != null &&
            hoverIndex >= trimStart &&
            hoverIndex <= trimEnd &&
            positions[hoverIndex] && (
              <CircleMarker
                center={positions[hoverIndex]}
                radius={6}
                pathOptions={{ color: "#fff", weight: 2, fillColor: "#2563eb", fillOpacity: 1 }}
                interactive={false}
              />
            )}
          {geoTaggedMediaClusters.map((cluster, i) => (
            <CircleMarker
              key={i}
              center={[cluster.lat, cluster.lon]}
              radius={9}
              pathOptions={{
                color: "#fff",
                weight: 2,
                fillColor: cluster.items.some((m) => m.assetType === "VIDEO")
                  ? "#f97316"
                  : "#22c55e",
                fillOpacity: 0.9,
              }}
            >
              <Popup>
                <div className="media-map-popup">
                  <MediaThumbnail
                    activityId={activity.id}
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
      )}
      {speedMapSegments.length > 0 && (
        <div className="speed-map-legend">
          <span>{formatSpeed(minMovingSpeedMps, unit)}</span>
          <span className="speed-map-legend-bar" aria-hidden="true" />
          <span>{formatSpeed(activity.maxSpeedMps, unit)}</span>
        </div>
      )}

      {!activity.isManual && (
        <>
          <h2>Elevation Profile</h2>
          <p className="chart-hint">
            Line color shows speed (blue = fast, red = slow); gray bands mark rest stops, purple
            bands mark suspected lift rides.
          </p>
          <div className="elevation-chart-wrap">
            <ResponsiveContainer width="100%" height={250} className="elevation-chart">
              <LineChart
                data={elevationData}
                onMouseMove={handleChartDrag}
                onMouseUp={endDrag}
                onMouseLeave={() => {
                  endDrag();
                  clearHover();
                }}
                {...({ onTouchMove: handleChartDrag, onTouchEnd: endDrag } as any)}
              >
                <defs>
                  <linearGradient id="speedGradient" x1="0" y1="0" x2="1" y2="0">
                    {speedGradientStops.map((stop, i) => (
                      <stop key={i} offset={stop.offset} stopColor={stop.color} />
                    ))}
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="dist"
                  label={{
                    value: `Distance (${distanceUnitLabel(unit)})`,
                    position: "insideBottom",
                    offset: -5,
                  }}
                />
                {/* Hidden axis keyed by point index rather than "dist": recharts'
              category-axis Reference* lookup silently fails to render at all
              once the axis key has duplicate values, which "dist" (rounded
              to 2 decimals) does constantly on real tracks — index is always
              unique, so Reference* components below target this axis instead. */}
                <XAxis dataKey="idx" xAxisId="idx" hide allowDuplicatedCategory={false} />
                <YAxis
                  domain={elevationDomain as [number, number]}
                  tickFormatter={(value) => String(Math.round(value))}
                  label={{
                    value: `Elevation (${elevationUnitLabel(unit)})`,
                    angle: -90,
                    position: "insideLeft",
                  }}
                />
                <Tooltip
                  contentStyle={{
                    background: "rgba(17, 24, 39, 0.92)",
                    border: "none",
                    borderRadius: 6,
                  }}
                  labelStyle={{ color: "#e5e7eb" }}
                  itemStyle={{ color: "#e5e7eb" }}
                />
                {restBands.map(([start, end]) => (
                  <ReferenceArea
                    key={`${start}-${end}`}
                    xAxisId="idx"
                    x1={start}
                    x2={end}
                    fill="#94a3b8"
                    fillOpacity={0.2}
                    strokeOpacity={0}
                  />
                ))}
                {activity.route.liftSegments.map((seg) => (
                  <ReferenceArea
                    key={`lift-${seg.startIndex}-${seg.endIndex}`}
                    xAxisId="idx"
                    x1={seg.startIndex}
                    x2={seg.endIndex}
                    fill="#a855f7"
                    fillOpacity={0.25}
                    strokeOpacity={0}
                  />
                ))}
                {trimActive && trimStart > 0 && (
                  <ReferenceArea
                    xAxisId="idx"
                    x1={0}
                    x2={trimStart}
                    fill="#ef4444"
                    fillOpacity={0.4}
                    strokeOpacity={0}
                  />
                )}
                {trimActive && trimEnd < elevationData.length - 1 && (
                  <ReferenceArea
                    xAxisId="idx"
                    x1={trimEnd}
                    x2={elevationData.length - 1}
                    fill="#ef4444"
                    fillOpacity={0.4}
                    strokeOpacity={0}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="elevation"
                  stroke="url(#speedGradient)"
                  strokeWidth={2}
                  dot={false}
                />
                {/* Recharts only recognizes Reference* components as direct chart
              children, not ones nested inside a Fragment/wrapper — each must
              be its own top-level conditional expression here. */}
                {trimActive && (
                  <ReferenceLine
                    xAxisId="idx"
                    x={trimStart}
                    stroke="#9ca3af"
                    strokeWidth={2}
                    isFront
                  />
                )}
                {trimActive && (
                  <ReferenceLine
                    xAxisId="idx"
                    x={trimStart}
                    stroke="transparent"
                    strokeWidth={24}
                    isFront
                    style={{ cursor: "ew-resize" }}
                    onMouseDown={() => setDragging("start")}
                    onTouchStart={() => setDragging("start")}
                  />
                )}
                {trimActive && (
                  <ReferenceDot
                    xAxisId="idx"
                    x={trimStart}
                    y={elevationMid}
                    shape={(props) => <TrimHandleShape {...props} />}
                    isFront
                    style={{ cursor: "ew-resize" }}
                    onMouseDown={() => setDragging("start")}
                    onTouchStart={() => setDragging("start")}
                  />
                )}
                {trimActive && (
                  <ReferenceLine
                    xAxisId="idx"
                    x={trimEnd}
                    stroke="#9ca3af"
                    strokeWidth={2}
                    isFront
                  />
                )}
                {trimActive && (
                  <ReferenceLine
                    xAxisId="idx"
                    x={trimEnd}
                    stroke="transparent"
                    strokeWidth={24}
                    isFront
                    style={{ cursor: "ew-resize" }}
                    onMouseDown={() => setDragging("end")}
                    onTouchStart={() => setDragging("end")}
                  />
                )}
                {trimActive && (
                  <ReferenceDot
                    xAxisId="idx"
                    x={trimEnd}
                    y={elevationMid}
                    shape={(props) => <TrimHandleShape {...props} />}
                    isFront
                    style={{ cursor: "ew-resize" }}
                    onMouseDown={() => setDragging("end")}
                    onTouchStart={() => setDragging("end")}
                  />
                )}
                {hoverIndex != null && !dragging && elevationData[hoverIndex] && (
                  <ReferenceDot
                    xAxisId="idx"
                    x={hoverIndex}
                    y={elevationData[hoverIndex].elevation}
                    r={5}
                    fill="#2563eb"
                    stroke="#fff"
                    strokeWidth={2}
                    isFront
                    ifOverflow="visible"
                  />
                )}
                {mediaChartMarkers.map(({ media, startIdx, endIdx }) =>
                  endIdx > startIdx ? (
                    <ReferenceArea
                      key={media.id}
                      xAxisId="idx"
                      x1={startIdx}
                      x2={endIdx}
                      fill="#f97316"
                      fillOpacity={0.25}
                      strokeOpacity={0}
                    />
                  ) : null,
                )}
                {mediaChartMarkers.map(({ media, startIdx }) => (
                  <ReferenceDot
                    key={media.id}
                    xAxisId="idx"
                    x={startIdx}
                    y={elevationMid}
                    shape={(props) => (
                      <MediaPillShape
                        {...props}
                        isVideo={media.assetType === "VIDEO"}
                        onEnter={(cx, cy) => setHoveredMedia({ media, cx, cy })}
                        onLeave={() => setHoveredMedia(null)}
                      />
                    )}
                    isFront
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
            {hoveredMedia && (
              <div
                className="media-hover-preview"
                style={{ left: hoveredMedia.cx, top: hoveredMedia.cy - 18 }}
              >
                <MediaThumbnail
                  activityId={activity.id}
                  assetId={hoveredMedia.media.immichAssetId}
                  alt=""
                />
                {hoveredMedia.media.assetType === "VIDEO" && (
                  <span className="media-gallery-video-badge">▶</span>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {trimActive && (
        <TrimControls
          activity={activity}
          pointCount={elevationData.length}
          trimRange={trimRange}
          onSaved={async () => {
            await refetch();
            exitEditMode();
          }}
        />
      )}

      {isOwner && activity.trackEdited && !trimActive && (
        <RestoreOriginal activity={activity} onRestored={refetch} />
      )}

      {hasHrData && (
        <>
          <h2>Heart Rate</h2>
          <ResponsiveContainer width="100%" height={200} className="elevation-chart">
            <LineChart
              data={elevationData}
              onMouseMove={handleChartDrag}
              onMouseUp={endDrag}
              onMouseLeave={() => {
                endDrag();
                clearHover();
              }}
              {...({ onTouchMove: handleChartDrag, onTouchEnd: endDrag } as any)}
            >
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis
                dataKey="dist"
                label={{
                  value: `Distance (${distanceUnitLabel(unit)})`,
                  position: "insideBottom",
                  offset: -5,
                }}
              />
              <XAxis dataKey="idx" xAxisId="idx" hide allowDuplicatedCategory={false} />
              <YAxis
                domain={["dataMin - 10", "dataMax + 10"]}
                tickFormatter={(value) => String(Math.round(value))}
                label={{ value: "Heart Rate (bpm)", angle: -90, position: "insideLeft" }}
              />
              <Tooltip
                contentStyle={{
                  background: "rgba(17, 24, 39, 0.92)",
                  border: "none",
                  borderRadius: 6,
                }}
                labelStyle={{ color: "#e5e7eb" }}
                itemStyle={{ color: "#e5e7eb" }}
              />
              <Line
                type="monotone"
                dataKey="hr"
                name="Heart Rate"
                stroke="#ef4444"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
              {hoverIndex != null && !dragging && elevationData[hoverIndex]?.hr != null && (
                <ReferenceDot
                  xAxisId="idx"
                  x={hoverIndex}
                  y={elevationData[hoverIndex].hr}
                  r={5}
                  fill="#ef4444"
                  stroke="#fff"
                  strokeWidth={2}
                  isFront
                  ifOverflow="visible"
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </>
      )}

      <MediaGallery activity={activity} />

      {isOwner && <OutlierCleanup activity={activity} />}

      {isOwner && <ElevationFixTool activity={activity} />}

      {isOwner && !activity.isManual && activity.activityType !== "Paragliding" && (
        <TerrainElevationTool activity={activity} onApplied={refetch} />
      )}

      {!activity.isManual && <ComparisonSection activity={activity} />}

      {!activity.isManual && <SimilarActivitiesSection activity={activity} />}

      {isOwner && <RescanMediaSection activity={activity} onScanned={refetch} />}

      <DeleteActivitySection activity={activity} isOwner={isOwner} />
    </div>
  );
}
