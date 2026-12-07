"""Build the landing-page hero frames.

The hero sweeps a real photo through four operations. Those frames used to be
computed in JavaScript when the landing page loaded. They are now produced
once, here, with the same Python code the studio runs, and shipped as images,
so the landing page never downloads Pyodide.

    python python/build_hero_frames.py

Writes assets/hero/{original,gray,edges,poster,split}.jpg at 480 x 576.

The grayscale frame is the studio's own operation 1 (rendered from
python/op_code.json, method="luminance"). Sobel edges, the 4-level Bayer
posterise and the RGB channel split are the hero's own effects: they are not
among the 19 studio operations, so their few lines live here.
"""
import os
import sys

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import pl_code  # noqa: E402

BUFFER_W, BUFFER_H = 480, 576
QUALITY = 90

BAYER4 = np.array([
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
], dtype=np.float32)


def cover_crop(image, width, height):
    """Scale to cover, then centre-crop, exactly like the canvas did."""
    src_h, src_w = image.shape[:2]
    scale = max(width / src_w, height / src_h)
    resized = cv2.resize(image, (max(width, int(round(src_w * scale))), max(height, int(round(src_h * scale)))),
                         interpolation=cv2.INTER_AREA)
    rh, rw = resized.shape[:2]
    x0 = (rw - width) // 2
    y0 = (rh - height) // 2
    return resized[y0:y0 + height, x0:x0 + width]


def run_studio_code(op_id, image, params, variant=None):
    """Execute one shared snippet the way the browser executes it."""
    code = pl_code.render(op_id, params, variant)
    scope = {"img": image.copy()}
    exec(compile(code, "<pixel-lab>", "exec"), scope)
    return scope["result"]


def edges_frame(image):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3, borderType=cv2.BORDER_REPLICATE)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3, borderType=cv2.BORDER_REPLICATE)
    # a faint ghost of the photo keeps the subject readable, the gradient sits on top
    value = np.clip(gray * 0.17 + (np.abs(gx) + np.abs(gy)) * 1.35, 0, 255)
    return cv2.cvtColor(value.astype(np.uint8), cv2.COLOR_GRAY2BGR)


def poster_frame(image):
    height, width = image.shape[:2]
    step = 85.0                                    # 4 levels: 0, 85, 170, 255
    tile = np.tile(BAYER4, (height // 4 + 1, width // 4 + 1))[:height, :width]
    offset = (tile / 16.0 - 0.47) * step
    value = np.round((image.astype(np.float32) + offset[:, :, None]) / step) * step
    return np.clip(value, 0, 255).astype(np.uint8)


def split_frame(image):
    height, width = image.shape[:2]
    off = max(3, int(round(width * 0.010)))
    xs = np.arange(width)
    red_from = np.minimum(xs + off, width - 1)     # red pulled left
    blue_from = np.maximum(xs - off, 0)            # blue pushed right
    out = image.copy()
    out[:, :, 2] = image[:, red_from, 2]
    out[:, :, 0] = image[:, blue_from, 0]
    return out


def main():
    photo = os.path.join(ROOT, "assets", "demo-photo.jpg")
    out_dir = os.path.join(ROOT, "assets", "hero")
    image = cv2.imread(photo)
    if image is None:
        print("Could not read", photo)
        return 1
    base = cover_crop(image, BUFFER_W, BUFFER_H)

    frames = {
        "original": base,
        "gray": run_studio_code("grayscale", base, {"method": "luminance"}, "luminance"),
        "edges": edges_frame(base),
        "poster": poster_frame(base),
        "split": split_frame(base),
    }

    os.makedirs(out_dir, exist_ok=True)
    total = 0
    for name, frame in frames.items():
        path = os.path.join(out_dir, name + ".jpg")
        cv2.imwrite(path, frame, [cv2.IMWRITE_JPEG_QUALITY, QUALITY])
        size = os.path.getsize(path)
        total += size
        print(f"{name:9s} {frame.shape[1]}x{frame.shape[0]}  {size / 1024:6.1f} KB")
    print(f"total {total / 1024:.1f} KB in {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
