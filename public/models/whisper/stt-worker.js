import { env, pipeline } from "/models/whisper/runtime/transformers.min.js";

// Everything is served by this hospital's own server: no model hub, no CDN.
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = "/models/whisper/";
env.useWasmCache = false;
env.backends.onnx.wasm.wasmPaths = {
  mjs: "/models/whisper/runtime/ort-wasm-simd-threaded.asyncify.mjs",
  wasm: "/models/whisper/runtime/ort-wasm-simd-threaded.asyncify.wasm",
};
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

const MODEL = "onnx-community/whisper-base";
let asr = null;

async function load() {
  if (!asr) {
    asr = pipeline("automatic-speech-recognition", MODEL, {
      device: "wasm",
      dtype: { encoder_model: "q8", decoder_model_merged: "q8" },
      progress_callback: (p) => {
        if (p && p.status === "progress" && typeof p.progress === "number") {
          self.postMessage({ type: "progress", file: String(p.file || ""), progress: Math.round(p.progress) });
        }
      },
    });
    asr.catch(() => {
      asr = null;
    });
  }
  return asr;
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  try {
    if (msg.type === "load") {
      await load();
      self.postMessage({ type: "ready" });
      return;
    }
    if (msg.type === "transcribe") {
      const run = await load();
      const opts = { task: "transcribe", chunk_length_s: 30, return_timestamps: false };
      if (msg.language === "english" || msg.language === "swahili") opts.language = msg.language;
      const out = await run(msg.audio, opts);
      const text = Array.isArray(out) ? out.map((o) => o.text).join(" ") : out && out.text;
      self.postMessage({ type: "result", id: msg.id, text: typeof text === "string" ? text.trim() : "" });
    }
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: err && err.name ? String(err.name) : "Error" });
  }
};
