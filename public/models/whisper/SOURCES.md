# Speech-to-text files

Served locally so note dictation works on a closed hospital network. The browser loads these from this server only (`allowRemoteModels = false`); nothing is fetched from a model hub or CDN. Audio stays in the browser tab: it is never uploaded or stored.

| File | Source | Version | Licence |
|---|---|---|---|
| runtime/transformers.min.js | npm `@huggingface/transformers` (dist/transformers.min.js) | 4.3.2 | Apache-2.0 (runtime/LICENSE-transformers.txt) |
| runtime/ort-wasm-simd-threaded.asyncify.mjs, .wasm | npm `onnxruntime-web` (dist) | 1.31.0-dev.20260914-8d85527a0 (the version transformers 4.3.2 pins) | MIT |
| onnx-community/whisper-base/*.json, merges.txt | Hugging Face `onnx-community/whisper-base` | main, 2026-11-29 | Apache-2.0 (ONNX conversion); weights from `openai/whisper-base`, MIT |
| onnx-community/whisper-base/onnx/encoder_model_quantized.onnx | same | sha256 5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46 | MIT (Whisper weights) |
| onnx-community/whisper-base/onnx/decoder_model_merged_quantized.onnx | same | sha256 fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b | MIT (Whisper weights) |
| stt-worker.js | this project | | Apache-2.0 (project licence) |

Model choice: Whisper base (74M parameters, multilingual, English and Kiswahili), 8-bit quantised, about 77 MB. It runs on a laptop CPU in a Web Worker, one thread. Whisper tiny is smaller but much weaker on Kiswahili. Transcripts are a draft: staff always read and correct them.

To refresh after an upgrade, copy the same files from the npm packages and the model repository into this folder and update the hashes above.
