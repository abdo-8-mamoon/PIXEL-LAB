import cv2
import numpy as np

gray = cv2.imread("input.jpg", cv2.IMREAD_GRAYSCALE)
if gray is None:
    raise FileNotFoundError("Put input.jpg beside this script.")
threshold, otsu = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
print("Otsu threshold:", threshold)
cv2.imwrite("18_otsu.png", otsu)

# Floyd-Steinberg error diffusion
work = gray.astype(np.float32)
height, width = work.shape
for y in range(height):
    for x in range(width):
        old = work[y, x]
        new = 0 if old < 128 else 255
        error = old - new
        work[y, x] = new
        if x + 1 < width: work[y, x+1] += error * 7/16
        if y + 1 < height:
            if x > 0: work[y+1, x-1] += error * 3/16
            work[y+1, x] += error * 5/16
            if x + 1 < width: work[y+1, x+1] += error * 1/16
cv2.imwrite("19_floyd_steinberg.png", np.clip(work, 0, 255).astype(np.uint8))
