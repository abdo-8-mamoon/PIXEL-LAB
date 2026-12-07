/* ============================================================
   PIXEL LAB — core.js
   The only shared JavaScript left in the pixel path: copying an
   ImageData and putting it on a canvas. Every operation is Python.
   ============================================================ */
window.PL = window.PL || {};

(function () {
  'use strict';

  const U = {};

  /** Copy an ImageData so the source is never mutated. */
  U.clone = function (src) {
    return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  };

  /** Draw an ImageData into a fresh canvas (for thumbnails and display). */
  U.toCanvas = function (img) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(img, 0, 0);
    return c;
  };

  /** A small square thumbnail of an ImageData, scaled to cover (display only). */
  U.thumb = function (img, size) {
    const src = U.toCanvas(img);
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    const s = Math.max(size / src.width, size / src.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, (size - src.width * s) / 2, (size - src.height * s) / 2, src.width * s, src.height * s);
    return c;
  };

  PL.util = U;
})();
