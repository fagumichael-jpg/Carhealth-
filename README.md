# Car Health (2017 Nissan Maxima)

A phone web app that reads the car through a Bluetooth LE OBD adapter (ELM327 type:
Veepeak OBDCheck BLE/BLE+, Vgate iCar Pro BLE 4.0, OBDLink CX and similar).
Open it in Chrome on Android, or in the Bluefy app on iPhone, then "Add to Home screen".

No build step. Plain HTML, CSS and JavaScript modules.

## Folders
- `index.html`, `css/`, `fonts/`, `icons/`, `manifest.webmanifest`, `sw.js`: the app shell (works offline).
- `js/obd/`: talking to the car. `elm327.js` (adapter commands), `obd.js` (OBD-II requests and decoding),
  `nissan.js` (Nissan-only requests: CVT computer on 7E1 and tire pressures in the body computer on 745),
  `transport-ble.js` (Bluetooth), `transport-sim.js` (the practice car, same commands as a real adapter).
- `js/data/`: `codes.js` (code meanings and fixes), `health.js` (learns normal ranges, picks green/yellow/red),
  `store.js` (history on the phone), `practice-seed.js` (6 weeks of pretend history).
- `js/car.js`: connects, runs "Check my car", builds a summary of each drive.
- `js/main.js`, `js/ui/util.js`: the screens.
- `worker/`: the Cloudflare Worker for "What's wrong?" (Claude) and history backup. Not deployed yet.
- `tests/run.mjs`: protocol tests against the practice car. Run `node tests/run.mjs`.

## Try it on a computer
Any static server works, for example `npx http-server -p 8080` in this folder, then open http://localhost:8080.

## Practice mode
On by default. Settings has a "Practice problem" list (EVAP leak, misfire, overheating, weak battery,
vacuum leak, all normal) to see every screen state. Practice history is kept apart from real-car history.

## What each drive records
Cranking voltage (lowest battery voltage while starting, needs the app connected before starting the engine),
idle and driving voltage, warm-up time from a cold start, running and peak coolant temperature,
long-term fuel trims, and Mode 6 misfire counts per cylinder. After 14 days and 10 drives, each item
gets a "normal for this car" band, and drift outside it turns the card yellow.

## Transmission (CVT) and tire pressure
These aren't standard OBD, and Nissan doesn't publish the requests. Settings > "Test transmission and tires"
asks both computers a list of likely questions, shows the decoded numbers, and asks whether they match the
dashboard. Only after "Yes" does the app read them on every drive. "Copy the results" gives the raw answers
so the layouts in `nissan.js` can be fixed if this car answers differently. Each drive then records CVT fluid
temperature (normal and hottest), Nissan's fluid wear counter, slip at cruise, and each tire's cold pressure.
