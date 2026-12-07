import cv2
import numpy as np
image = cv2.imread("input.jpg")
if image is None:
    raise FileNotFoundError("Put input.jpg beside this script.")
density = .05
rnd = np.random.random(image.shape[:2])
noisy = image.copy()
noisy[rnd < density/2] = 0
noisy[(rnd >= density/2) & (rnd < density)] = 255
cv2.imwrite("12_salt_pepper.png", noisy)
cv2.imwrite("13_median.png", cv2.medianBlur(noisy, 3))
