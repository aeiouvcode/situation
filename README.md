# Situation - personal situation monitor

Live: https://aeiouvcode.github.io/situation/

One self-contained file: `index.html`. Open it straight from disk or host it anywhere static. No backend, no accounts, no network calls (strict CSP: `connect-src 'none'`, no external assets).

## Your data
Format is a CSV with `year,kind,name,value`:
- `revenue` - product revenue, stacked per product per year
- `gain` - investment gains/losses (stacked at the bottom, excluded from profit margin; negative years drop below zero)
- `cost` - costs; profit margin % is computed from revenue minus cost
- `metric` - anything else (sleep score, work hours, users...). Each gets its own card with a sparkline. Names with `%`, margin or rate show as percentages.

Optional header lines: `# title=...`, `# currency=₹`, `# as_of=2026-09` (that year is year-to-date; Forecast projects it to a full year, shown hatched).

Two ways in:
1. Load CSV (or drop a file on the page). It asks for a passphrase and stores the data AES-GCM encrypted in this browser (PBKDF2-SHA256, 250k iterations). "Just this session" keeps nothing.
2. Edit the `<script type="text/csv" id="data">` block at the bottom of index.html (for a private local copy only; don't host a copy with real numbers in it).

The shipped default is invented sample data, labelled SAMPLE DATA on screen.

## Build
`python3 src/build.py` inlines style.css + app.js + sample.csv into ../dist/index.html (copy to index.html here) and computes CSP hashes.
