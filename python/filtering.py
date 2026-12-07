import cv2
image = cv2.imread("input.jpg")
if image is None:
    raise FileNotFoundError("Put input.jpg beside this script.")
cv2.imwrite("10_average.png", cv2.blur(image, (3, 3)))
cv2.imwrite("11_gaussian.png", cv2.GaussianBlur(image, (5, 5), 1.2))
