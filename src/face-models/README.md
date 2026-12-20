# Face search models

Face search (Settings, Face search) runs two small open models on the server with ONNX Runtime. No photo or face print leaves the machine.

| File | What it does | Licence | Source |
|---|---|---|---|
| `face_detection_yunet_2023mar_dynamic.onnx` (in the repository) | Finds faces and their five landmarks | MIT, Copyright (c) 2020 Shiqi Yu | [opencv_zoo YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) |
| `face_recognition_sface_2021dec.onnx` (downloaded by the Dockerfile, 37 MB, checksum pinned) | Makes a 128-number face print | Apache 2.0 | [opencv_zoo SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface) |

The YuNet file is the upstream `face_detection_yunet_2023mar.onnx` with one change: its input size is marked as free (height and width) instead of fixed at 640 x 640, so photos are read at their own shape, as OpenCV does. The weights are untouched. Made with:

```python
import onnx
m = onnx.load("face_detection_yunet_2023mar.onnx")
d = m.graph.input[0].type.tensor_type.shape.dim; d[2].dim_param = "height"; d[3].dim_param = "width"
for o in m.graph.output: o.type.tensor_type.shape.dim[1].dim_param = "anchors"
del m.graph.value_info[:]
onnx.save(m, "face_detection_yunet_2023mar_dynamic.onnx")
```

To run face search outside the container, put both files in one folder and point `FACE_MODELS_DIR` at it (default: `face-models` beside the app).
