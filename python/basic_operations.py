import cv2
import numpy as np

image = cv2.imread("input.jpg")
if image is None:
    raise FileNotFoundError("Put input.jpg beside this script.")

gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
brightness = np.clip(image.astype(np.int16) + 30, 0, 255).astype(np.uint8)
scaled = np.clip(image.astype(np.float32) * 1.2, 0, 255).astype(np.uint8)
negative = 255 - image
solarized = np.where(image > 128, 255 - image, image).astype(np.uint8)

cv2.imwrite("01_grayscale.png", gray)
cv2.imwrite("02_brightness.png", brightness)
cv2.imwrite("03_multiply.png", scaled)
cv2.imwrite("04_negative.png", negative)
cv2.imwrite("05_solarization.png", solarized)
