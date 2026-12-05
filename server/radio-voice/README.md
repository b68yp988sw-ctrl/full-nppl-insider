# Radio sim voice clips (v64)

Offline tools that recorded `audio/radio/v1/` (male pilot `bm_george`, female controller `bf_emma`, Kokoro-82M v1.0, Apache-2.0, via kokoro-onnx).

1. `node corpus.cjs 70 1500,2000,2500,3000` – every radio line the app makes on AIP-to-AIP routes up to 70 NM, plus every other airfield to and from its 4 nearest AIP airfields (`lines.json`).
2. `MINC=20 node dict.cjs` – the phrase set per voice (`dict.json`): common phrases whole, rarer ones cut at place names, frequencies and distances, plus every word, digit and phonetic letter.
3. `python render.py dict.json out p,c [part nparts]` – records each phrase (resumable), FLAC master and 24 kbit/s AAC `.m4a`, file name = FNV-1a hash of the phrase.
4. `python publish.py dict.json out <repo>` – copies the clips and writes `audio/radio/manifest.json`.
5. `node cover.cjs <manifest>` – coverage on random routes; `samples.cjs` + `mix.py` + `stt.py` make listen-check samples and transcribe them with faster-whisper.

Paths in the scripts are absolute to the box they were made on.

## v65–v67 notes

- `data.cjs` loads the app's data the way the browser does (chart data, `uk-runways.js`, `uk-circuits.js`, and the OpenStreetMap-only strips merged into `UK_CHART.apt`); every script here requires it.
- The script's runway, circuit direction, wind and QFE examples come from the UK AIP (`data/uk-runways.js`, `data/uk-circuits.js`). Where the AIP gives nothing the text says `[... : Check with airfield]` and `radio-voice-text.js` leaves it out of the speech.
- `dict.cjs` also records every AIP runway designator as `runway <digits> [left|right|centre]` and `<heading> degrees`, so any airfield's example is a single clip.
- `LEX` in `render.py` holds the place-name respellings (Wycombe "wickum", Odiham "ohdium", Shoreham "shorum" and so on). Delete a clip's `.m4a` and `.flac` to re-record it after changing a respelling.
- After `publish.py`, remove clips that are no longer in `manifest.json` (`git rm`).
