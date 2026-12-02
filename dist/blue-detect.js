// Blue-cube detection for the "place N cubes" practice mode.
//
// This file is additive: it reuses the color-agnostic helpers already
// defined in app.js (dilate, components, detectTouchingGrid — all of
// them operate on a precomputed pixel mask, not on any particular color),
// and adds only the blue-specific classifier plus the counting logic that
// decides, per frame, whether we have a confident count or an
// "indeterminate" cluster that must not be guessed at.
//
// app.js itself is never modified or called into from here except for
// those shared, color-agnostic utility functions (classic <script> tags
// share one global scope, so they're simply in scope already).

// Mirrors redPixel()'s shape but for a blue cube face against a white/grey
// board: blue channel must clearly lead both red and green, with enough
// saturation to reject neutral grey/white (which has near-equal R/G/B).
function bluePixel(r, g, b, strength) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const saturation = max === 0 ? 0 : (max - min) / max;
  return b > 40 && saturation > 0.12 &&
    b - r > strength && b - g > strength * 0.7;
}

// Registers the "apparent size of one cube" (in matched-pixel count, same
// unit `components()` reports as `matched`) from a frame where exactly one
// cube is expected to be in view. Takes the largest blob, on the assumption
// that anything smaller is noise/reflection, not the cube itself.
function calibrateUnitArea(blobs) {
  if (!blobs || !blobs.length) return null;
  return Math.max(...blobs.map(b => b.matched));
}

// Decides, for one connected blob of blue pixels, how many cubes it
// represents:
//  - If we have no calibration yet, or the blob's size is within ~1.5x a
//    single cube's registered size, treat it as exactly one cube (this is
//    also the only behavior available before calibration — see README/dev
//    panel: calibration is optional but improves touching-cube handling).
//  - If it's bigger than that, it's touching/merged cubes. We only accept
//    a split when detectTouchingGrid (the existing shadow-seam peak
//    detector, reused as-is) finds a grid-shaped split AND that split's
//    box count roughly matches the area-based estimate — agreement between
//    two independent signals, not a single area division, is what's
//    allowed to become a confirmed count. Otherwise this blob is reported
//    as indeterminate and must NOT be guessed at.
function resolveBlob(mask, width, height, blob, unitArea) {
  const expectedCount = unitArea ? blob.matched / unitArea : 1;
  if (!unitArea || expectedCount <= 1.5) {
    return { boxes: [blob], indeterminate: false };
  }
  const region = { x0: blob.x, y0: blob.y, x1: blob.x + blob.w, y1: blob.y + blob.h };
  const resolved = detectTouchingGrid(mask, width, height, region);
  if (resolved && resolved.boxes.length >= 2 && Math.abs(resolved.boxes.length - expectedCount) <= 1) {
    return { boxes: resolved.boxes, indeterminate: false };
  }
  return { boxes: [blob], indeterminate: true };
}

// Main entry point for one analysis frame.
//   imageData: a canvas ImageData covering (width x height)
//   opts: { strength, minAreaFraction, bridgeRadius, unitArea, region }
//     region (optional): { x0, y0, x1, y1 } in pixel coords — restricts
//     detection to a configured board area; pixels outside are ignored
//     entirely (not just excluded from boxes), so stray blue objects
//     outside the board never get counted.
// Returns { status: 'none' | 'counted' | 'indeterminate', count, boxes, reason }
function detectBlueCubes(imageData, width, height, opts) {
  const { strength, minAreaFraction, bridgeRadius, unitArea, region } = opts;
  const mask = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    if (region) {
      const x = p % width, y = (p / width) | 0;
      if (x < region.x0 || x >= region.x1 || y < region.y0 || y >= region.y1) continue;
    }
    mask[p] = bluePixel(imageData.data[i], imageData.data[i + 1], imageData.data[i + 2], strength) ? 1 : 0;
  }
  const joined = dilate(mask, width, height, bridgeRadius);
  const blobs = components(joined, mask, width, height, minAreaFraction);

  if (blobs.length === 0) {
    return { status: 'none', count: 0, boxes: [], reason: null };
  }

  const boxes = [];
  let reason = null;
  for (const blob of blobs) {
    const resolved = resolveBlob(mask, width, height, blob, unitArea);
    if (resolved.indeterminate) {
      reason = '青いキューブが接触していて個数を確定できません。少し離してみてください。';
    }
    boxes.push(...resolved.boxes);
  }

  if (reason) {
    return { status: 'indeterminate', count: null, boxes, reason };
  }
  return { status: 'counted', count: boxes.length, boxes, reason: null };
}
