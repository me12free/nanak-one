# OCR engine files

Served locally so document reading works on a closed network. Nothing is fetched from a CDN.

| File | Source | Version | Licence |
|---|---|---|---|
| worker.min.js | npm `tesseract.js` (dist/worker.min.js) | 7.0.0 | Apache-2.0 |
| tesseract-core-*lstm.js, .wasm, .wasm.js | npm `tesseract.js-core` | 7.0.0 | Apache-2.0 |
| eng.traineddata.gz | npm `@tesseract.js-data/eng` (4.0.0_best_int), model data from the Tesseract OCR project tessdata_best set | 1.0.0 | Apache-2.0 (model data), MIT (npm wrapper) |

MRZ parsing and check digits use npm `mrz` (MIT), bundled with the app.

To refresh after an upgrade, copy the same files from `node_modules` into this folder.
