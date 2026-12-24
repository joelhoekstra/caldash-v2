# Workouts companion

This is a separate mobile web app under /caldash-v2/workouts/. It reads the existing prescription schedule without changing it. Its token is stored separately on each device, and it uses the V2 Apps Script URL.

## Deploy
1. Back up the **V2** Apps Script code. Do not edit V1.
2. Replace V2 Code.gs with the repository's backend/Code.gs. Keep the existing script properties and permissions.
3. Deploy > Manage deployments > edit the existing web-app deployment > New version > Deploy. The /exec URL stays the same.
4. Open the Workouts page and enter the existing V2 token.
5. Check the displayed plan, log a real working set and exercise/session notes, then explicitly tap Save workout to sheet. Check the new Workout Results tab. It is created only on the first save. No test records are shipped.

## Data
One result row per date in the original spreadsheet, separate from the prescribed workout. A readable performance summary and session notes are supplied for a coach or agent; detailed sets live in Result JSON. Existing rows are updated only when the saved revision matches; concurrent changes require explicit conflict resolution. Warm-ups and prescription notes are read-only. A checked set means completed, and the editable weight and reps/time fields describe actual performance. Unrecognized plan syntax is shown verbatim with one editable set; add more sets as needed.

Local drafts survive reloads on the same device as long as browser storage survives. Offline entries are not sent automatically: reconnect, refresh and save explicitly. Do not clear website data before syncing. Rest timer is a visual countdown, not a background iOS alarm. Previous performance matches exercise names exactly (case insensitive); renamed exercises are treated separately. If the existing API is not upgraded yet, read-only schedule access and local drafts are available, but server writes are disabled.

Exercise history is available from the clock icon beside each lift, including collapsed exercises. It uses earlier confirmed sets from Workout Results, with 5/10/20 entries, session filters and expandable notes. Lift names match case-insensitively; renamed exercises are not merged automatically. The docked rest timer follows the page, with 1m/90s/2m/3m/5m presets, per-lift preferences and optional Auto start on checked working sets for today. Timer state uses the device clock; it does not promise background alerts.
