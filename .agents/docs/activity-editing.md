# Activity Analysis and Editing

## Purpose

This domain covers the web analysis of activities and the edits that change an activity. Edits change the source file, so reanalysis keeps them.

## Analysis

- The dashboard shows totals, trends, activities from the same date in earlier years, and the activity list with route thumbnails.
- The activity detail shows metrics, a map, an elevation profile, the personal records that the activity matches, and matched photos and videos.
- The stats page shows streaks, year-over-year comparison, training load, and personal records by activity type.
- The heatmap shows all visible routes together.

## Edits

- Title, activity type, and trim rewrite the source file. They work for GPX and Ski Tracks files, not for IGC files.
- A manual activity has no track. Its owner can change every field (date, distance, duration, elevation gain, type, title, note) from its page. Trim and the cleanup tools do not apply to it.
- A manual activity counts in totals, streaks, and trips. It never sets a personal record.
- The database is the only storage for notes.
- Before an edit rewrites a file, the edit keeps a backup copy of the original file beside it. Ingestion ignores these backup copies.
- The page offers to restore the original only when the track's points differ from it (a trim, outlier cleanup, elevation fix, or terrain elevation). Title and type edits keep a backup but do not show the offer.
- Only the owner can edit an activity.

## Cleanup Tools

- The cleanup tools are optional. They show a preview of the result before they save. The settings page lists the activities that each detector flags.
- **GPS outlier cleanup** removes points that imply an impossible jump in position. The preview parses a scratch copy with the real parser, so the preview statistics match the saved result. It works for all three formats.
- **Elevation spike fix** replaces short, sharp elevation errors with values interpolated between the nearest good points. It changes only elevation and keeps every point.
- **Terrain elevation** replaces every recorded elevation with the ground elevation from a terrain model. It is for a track with good positions and bad altitude. The preview loads only on request. It does not apply to flights.
- **Lift detection** finds chairlift and gondola rides from the shape of the track. A ride down counts only when it retraces a ride up. Ingestion stores the detected segments alongside the route and uses them to leave lift rides out of the stored distance and elevation totals. Activity detail and Settings reuse those segments, with live detection for routes without a current result.

## Delete

- For the owner, delete permanently removes the source file and the activity. The web app asks for confirmation first.
- For a share recipient, delete removes only their share.
