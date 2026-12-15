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
//
// minSaturation is deliberately a parameter, not a fixed constant: a cube's
// top face often catches more ambient light than its front face and reads
// as a washed-out, lower-saturation version of the same blue (seen e.g. on
// cubes with a black-tape border, where that lighter top-face strip can
// bridge otherwise-separate cube blobs into one shape detectTouchingGrid/
// detectTouchingGridByEdges then can't cleanly split). Raising this value
// excludes that kind of glare without touching the b-r/b-g dominance check
// that does the actual "is this blue at all" work.
function bluePixel(r, g, b, strength, minSaturation) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const saturation = max === 0 ? 0 : (max - min) / max;
  return b > 40 && saturation > minSaturation &&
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

// A lone cube, viewed from (nominally) straight overhead, projects as
// roughly a square — not a long-and-thin rectangle. Two cubes touching
// side by side, on the other hand, project as a shape roughly twice as
// wide as it is tall (or vice versa). So a blob's own bounding-box aspect
// ratio is a second, independent-of-calibration clue that it is NOT a
// single cube: useful especially before calibration has been done (or if
// it's off), where the area-based estimate alone can't tell "one cube" from
// "two touching cubes" at all.
function longShortRatio(blob) {
  return Math.max(blob.w, blob.h) / Math.max(1, Math.min(blob.w, blob.h));
}

// Decides, for one connected blob of blue pixels, how many cubes it
// represents.
//
// A blob's own aggregate aspect ratio ("is it roughly square?") cannot, by
// itself, tell a single big cube apart from an N×N grid of touching small
// cubes when N is the same in both directions — a 2×2 (or 3×3, …) cluster
// of touching cubes is itself roughly square, same as one cube is. So
// "looks square" is only trusted as the FIRST check when there's a
// calibrated unit size to back it up (expectedCount <= 1.5 rules out a
// multi-cube cluster independently of shape). Without calibration, a real
// internal seam is always looked for FIRST — via the two independent
// splitting signals below — and "looks square, call it one cube" is only
// the fallback once neither signal finds a seam:
//   1. detectTouchingGrid (app.js's / detect-core.js's shadow-density peak
//      detector, reused as-is).
//   2. detectTouchingGridByEdges (edge-detect.js) — a matrix/convolution
//      (Sobel) edge-magnitude version of the same idea, tried only if (1)
//      didn't confirm. The color-change signal at a seam is often sharper
//      than the raw density dip, so this catches real seams the density
//      method misses.
// A split is only ever accepted when its box count roughly matches the
// area-based estimate too (once calibrated — before that, any split of 2+
// boxes is taken, since there's nothing yet to compare it against) —
// agreement between signals, never a single area division or shape guess
// alone, is what's allowed to become a confirmed count. Otherwise the blob
// is reported as indeterminate and must NOT be guessed at — including
// never just accepting an obviously-rectangular blob as "one (stretched)
// cube".
function resolveBlob(mask, width, height, blob, unitArea, getEdgeMag, squareAspectTolerance) {
  const expectedCount = unitArea ? blob.matched / unitArea : 1;
  const looksSquare = longShortRatio(blob) <= squareAspectTolerance;

  // Calibrated AND area-consistent with "exactly one cube" is the
  // strongest signal available (it rules out a same-shaped multi-cube
  // cluster by size, not just by shape) — trust it immediately, without
  // even trying to split.
  if (unitArea && looksSquare && expectedCount <= 1.5) {
    return { boxes: [blob], indeterminate: false, method: 'single' };
  }

  const region = { x0: blob.x, y0: blob.y, x1: blob.x + blob.w, y1: blob.y + blob.h };
  const byDensity = detectTouchingGrid(mask, width, height, region);
  if (byDensity && byDensity.boxes.length >= 2 && (!unitArea || Math.abs(byDensity.boxes.length - expectedCount) <= 1)) {
    return { boxes: byDensity.boxes, indeterminate: false, method: 'density' };
  }
  if (getEdgeMag) {
    const byEdges = detectTouchingGridByEdges(getEdgeMag(), mask, width, height, region);
    if (byEdges && byEdges.boxes.length >= 2 && (!unitArea || Math.abs(byEdges.boxes.length - expectedCount) <= 1)) {
      return { boxes: byEdges.boxes, indeterminate: false, method: 'edge' };
    }
  }

  // Neither signal found an internal seam: genuinely a single cube, IF its
  // shape agrees — now the fallback, not the first guess, so an
  // uncalibrated same-color N×N cluster is never silently miscounted as
  // "one big cube" just because no one has calibrated a unit size yet.
  if (looksSquare && (!unitArea || expectedCount <= 1.5)) {
    return { boxes: [blob], indeterminate: false, method: 'single' };
  }
  return { boxes: [blob], indeterminate: true, method: 'none' };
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
  const {
    strength, minAreaFraction, bridgeRadius, unitArea, region, useEdgeSplit = true,
    squareAspectTolerance = 1.35, minSaturation = 0.12
  } = opts;
  const mask = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    if (region) {
      const x = p % width, y = (p / width) | 0;
      if (x < region.x0 || x >= region.x1 || y < region.y0 || y >= region.y1) continue;
    }
    mask[p] = bluePixel(imageData.data[i], imageData.data[i + 1], imageData.data[i + 2], strength, minSaturation) ? 1 : 0;
  }
  const joined = dilate(mask, width, height, bridgeRadius);
  const blobs = components(joined, mask, width, height, minAreaFraction);

  if (blobs.length === 0) {
    return { status: 'none', count: 0, boxes: [], reason: null };
  }

  // Computed at most once per frame, only if some blob actually turns out
  // to need the edge-based second opinion (typeof sobelEdgeMagnitude check
  // keeps this file usable even on a page that hasn't loaded edge-detect.js).
  let cachedEdgeMag = null;
  const getEdgeMag = (useEdgeSplit && typeof sobelEdgeMagnitude === 'function')
    ? () => (cachedEdgeMag || (cachedEdgeMag = sobelEdgeMagnitude(imageData, width, height)))
    : null;

  const boxes = [];
  const methods = [];
  let reason = null;
  for (const blob of blobs) {
    const resolved = resolveBlob(mask, width, height, blob, unitArea, getEdgeMag, squareAspectTolerance);
    if (resolved.indeterminate) {
      reason = '青いキューブが接触していて個数を確定できません。少し離してみてください。';
    }
    boxes.push(...resolved.boxes);
    methods.push({ blob, method: resolved.method, count: resolved.boxes.length });
  }

  if (reason) {
    return { status: 'indeterminate', count: null, boxes, reason, methods };
  }
  return { status: 'counted', count: boxes.length, boxes, reason: null, methods };
}
