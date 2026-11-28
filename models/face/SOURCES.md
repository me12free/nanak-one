# Face models

Both files come from the OpenCV model zoo (https://github.com/opencv/opencv_zoo) and are used unmodified, as data only. They run offline on the hospital's server through ONNX Runtime. The server checks each file's SHA-256 before loading it (`src/lib/face/runtime.ts`).

| File | Purpose | Source path | Licence | SHA-256 |
|---|---|---|---|---|
| `face_detection_yunet_2023mar.onnx` | Face detection with 5 landmarks (YuNet) | `models/face_detection_yunet/` | MIT, copyright (c) 2020 Shiqi Yu (`LICENSE-yunet.txt`) | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` |
| `face_recognition_sface_2021dec.onnx` | Face recognition, 128-number template (SFace) | `models/face_recognition_sface/` | Apache License 2.0 (`LICENSE-sface.txt`) | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |

SFace reference: Zhong et al., "SFace: Sigmoid-Constrained Hypersphere Loss for Robust Face Recognition", IEEE TIP 2021 (https://arxiv.org/abs/2205.12010).

To refresh the files, download them again from the paths above, compare the SHA-256 values, and update `MODEL_SHA256` in `src/lib/face/runtime.ts` and this table together.
