import cv2
image = cv2.imread("input.jpg", cv2.IMREAD_GRAYSCALE)
if image is None:
    raise FileNotFoundError("Put input.jpg beside this script.")
kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
cv2.imwrite("14_dilation.png", cv2.dilate(image, kernel))
cv2.imwrite("15_erosion.png", cv2.erode(image, kernel))
cv2.imwrite("16_opening.png", cv2.morphologyEx(image, cv2.MORPH_OPEN, kernel))
cv2.imwrite("17_closing.png", cv2.morphologyEx(image, cv2.MORPH_CLOSE, kernel))
