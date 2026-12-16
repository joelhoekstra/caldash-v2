# CalDash V2
Experimental standalone dashboard. Keep V1 running until parity is verified.

1. Create a NEW standalone Apps Script project and paste backend/Code.gs.
2. In Project Settings > Script properties add SHEET_ID (original spreadsheet ID) and API_TOKEN (new long random secret). Never commit these.
3. Deploy as Web app, execute as yourself, access Anyone. Authorize and copy /exec URL.
4. In repository Settings > Pages select Deploy from a branch, main, / (root).
5. Open https://joelhoekstra.github.io/caldash-v2/setup.html and enter the token (deployment URL is built into api.js). Configure separately in the installed iOS app if necessary.
6. Copy existing target history Script Properties from V1 to V2 using the exact property names in Code.gs. Do not change V1.
7. Compare live values and test airplane mode before relying on V2.

Limitations: cross-origin Apps Script POST and redirects require live testing. Chart.js still uses a pinned CDN, cached when available. System font replaces external font. LocalStorage holds credentials and cached private data on this device; clear using Sign out. No offline writes. SVG icon may need PNG for iOS. Settings are isolated in the new script. No credentials or actual health records are committed.
