"""Run all 19 PIXEL LAB operations from the command line.

This executes the same Python text the browser executes: the snippets live in
python/op_code.json and are rendered here with the studio's default control
values, so the CLI demo and the studio cannot drift apart.

    python main_demo.py photo.jpg          # writes every result into ./output
    python main_demo.py --self-test        # synthesises a test image and runs everything
"""
import os
import sys

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import pl_code  # noqa: E402

# (file name, operation id, parameters, variant) using the studio's defaults
RUNS = [
    ("01_grayscale", "grayscale", {"method": "luminance"}, "luminance"),
    ("02_brightness", "brightness", {"amount": 40}, None),
    ("03_multiply", "scale", {"mode": "multiply", "factor": 1.5}, "multiply"),
    ("04_complement", "complement", {}, None),
    ("05_solarize", "solarize", {"threshold": 128}, None),
    ("06_histogram", "histogram", {}, None),
    ("07_blend", "blend", {"alpha": 0.5}, None),
    ("08_subtract", "subtract", {"mode": "absolute"}, "absolute"),
    ("09_stretch", "stretch", {"mode": "minmax", "clip": 2.0, "hi_clip": 98.0}, "minmax"),
    ("10_average", "average", {"kernel": 3}, None),
    ("11_gaussian", "gaussian", {"kernel": 5, "sigma": 2.0}, None),
    ("12_salt_pepper", "saltpepper", {"density": 0.05, "seed": 1337}, None),
    ("13_median", "median", {"kernel": 3}, None),
    ("14_dilation", "dilation", {"size": 3, "kind": "RECT"}, None),
    ("15_erosion", "erosion", {"size": 3, "kind": "RECT"}, None),
    ("16_opening", "opening", {"size": 3, "kind": "RECT"}, None),
    ("17_closing", "closing", {"size": 3, "kind": "RECT"}, None),
    ("18_otsu", "otsu", {"flag": ""}, None),
    ("19_dither", "dither", {"serpentine": False}, None),
]


def synthetic_image():
    """A colourful test image so the demo also works without a photo."""
    img = np.zeros((360, 480, 3), np.uint8)
    for x in range(480):
        img[:, x] = (int(255 * x / 479), int(120 + 80 * np.sin(x / 40)), 200 - int(180 * x / 479))
    cv2.rectangle(img, (60, 60), (200, 200), (255, 255, 255), -1)
    cv2.circle(img, (340, 150), 70, (40, 220, 255), -1)
    cv2.putText(img, "PIXEL LAB", (70, 320), cv2.FONT_HERSHEY_SIMPLEX, 1.3, (255, 255, 255), 3)
    return img


def run_snippet(op_id, image, params, variant, second):
    """Execute one shared snippet exactly as the browser does."""
    code = pl_code.render(op_id, params, variant)
    scope = {"img": image.copy(), "second": second}
    exec(compile(code, "<pixel-lab>", "exec"), scope)
    return scope


def main():
    if len(sys.argv) > 1 and sys.argv[1] != "--self-test":
        image = cv2.imread(sys.argv[1])
        if image is None:
            print("Could not read", sys.argv[1])
            return 1
    else:
        image = synthetic_image()

    out = "output"
    os.makedirs(out, exist_ok=True)
    second = cv2.flip(image, 1)

    written = 0
    for name, op_id, params, variant in RUNS:
        scope = run_snippet(op_id, image, params, variant, second)
        result = scope.get("result")
        if result is None:
            info = scope.get("info", {})
            print(f"{op_id:14s} measurement only — grayscale range {info.get('low')}–{info.get('high')}")
            continue
        path = os.path.join(out, name + ".png")
        cv2.imwrite(path, result)
        written += 1

    print(f"Wrote {written} images into ./{out}")
    print("Every result came from the same Python source the studio runs (python/op_code.json).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
