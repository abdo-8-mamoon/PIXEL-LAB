import cv2
import numpy as np
import matplotlib.pyplot as plt

image = cv2.imread("input.jpg")
second = cv2.imread("second.jpg")
if image is None:
    raise FileNotFoundError("Put input.jpg beside this script.")

for i, color in enumerate(("b", "g", "r")):
    plt.plot(cv2.calcHist([image], [i], None, [256], [0, 256]), color=color)
plt.title("RGB Histogram")
plt.xlabel("Intensity"); plt.ylabel("Pixel count")
plt.savefig("06_histogram.png"); plt.close()

if second is not None:
    second = cv2.resize(second, (image.shape[1], image.shape[0]))
    cv2.imwrite("07_blending.png", cv2.addWeighted(image, .5, second, .5, 0))
    cv2.imwrite("08_subtraction.png", cv2.absdiff(image, second))

channels = []
for channel in cv2.split(image):
    low, high = int(channel.min()), int(channel.max())
    channels.append(np.zeros_like(channel) if high == low else
                    ((channel.astype(np.float32)-low)*255/(high-low)).astype(np.uint8))
cv2.imwrite("09_histogram_stretching.png", cv2.merge(channels))
