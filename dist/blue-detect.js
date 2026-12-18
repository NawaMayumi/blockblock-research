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
// represents:
//  - If the blob's shape is roughly square (within `squareAspectTolerance`,
//    allowing for some camera-angle/lens distortion) AND (we have no
//    calibration yet, or the blob's size is within ~1.5x a single cube's
//    registered size), treat it as exactly one cube.
//  - Otherwise — either the shape is clearly not square, or the area says
//    it's too big to be one cube — it's touching/merged cubes. Two
//    independent splitting signals are tried, in order:
//      1. detectTouchingGrid (app.js's / detect-core.js's shadow-density
//         peak detector, reused as-is).
//      2. detectTouchingGridByEdges (edge-detect.js) — a matrix/convolution
//         (Sobel) edge-magnitude version of the same idea, tried only if
//         (1) didn't confirm. The color-change signal at a seam is often
//         sharper than the raw density dip, so this catches real seams the
//         density method misses, without weakening the rule below.
//    A split is only ever accepted when its box count roughly matches the
//    area-based estimate too (or, without calibration, at least produces a
//    plausible small count) — agreement between signals, never a single
//    area division or shape guess alone, is what's allowed to become a
//    confirmed count. Otherwise the blob is reported as indeterminate and
//    must NOT be guessed at — including never just accepting an
//    obviously-rectangular blob as "one (stretched) cube".
function resolveBlob(mask, width, height, blob, unitArea, getEdgeMag, squareAspectTolerance) {
  const expectedCount = unitArea ? blob.matched / unitArea : 1;
  const looksSquare = longShortRatio(blob) <= squareAspectTolerance;
  if (looksSquare && (!unitArea || expectedCount <= 1.5)) {
    return { boxes: [blob], indeterminate: false, method: 'single' };
  }
  const region = { x0: blob.x, y0: blob.y, x1: blob.x + blob.w, y1: blob.y + blob.h };
  const byDensity = detectTouchingGrid(mask, width, height, region);
  if (byDensity && byDensity.boxes.length >= 2 && Math.abs(byDensity.boxes.length - expectedCount) <= 1) {
    return { boxes: byDensity.boxes, indeterminate: false, method: 'density' };
  }
  if (getEdgeMag) {
    const byEdges = detectTouchingGridByEdges(getEdgeMag(), mask, width, height, region);
    if (byEdges && byEdges.boxes.length >= 2 && Math.abs(byEdges.boxes.length - expectedCount) <= 1) {
      return { boxes: byEdges.boxes, indeterminate: false, method: 'edge' };
    }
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
    squareAspectTolerance = 1.35, minSaturation = 0.12, maxBoxAspect = 2.5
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

  const resolvedList = blobs.map(blob => ({
    blob,
    resolved: resolveBlob(mask, width, height, blob, unitArea, getEdgeMag, squareAspectTolerance)
  }));

  // Short sides of blobs already confidently read as one cube: the yardstick
  // for telling a real cube from a sliver (e.g. a cube's side face seen
  // edge-on, which is far thinner than any top face in the same frame).
  const singleShorts = resolvedList
    .filter(r => !r.resolved.indeterminate && r.resolved.method === 'single')
    .map(r => Math.min(r.blob.w, r.blob.h))
    .sort((a, b) => a - b);
  // With no confident single cube in view (e.g. only a sliver is left in a
  // zone), fall back on the calibrated cube size if there is one.
  const typicalShort = singleShorts.length
    ? singleShorts[singleShorts.length >> 1]
    : (unitArea ? Math.sqrt(unitArea) : null);

  const boxes = [];
  const methods = [];
  let reason = null;
  const isSliverBlob = blob =>
    typicalShort !== null && longShortRatio(blob) > 3 && Math.min(blob.w, blob.h) < typicalShort * 0.6;
  const indeterminateReason = '青いキューブが接触していて個数を確定できません。少し離してみてください。';
  for (const { blob, resolved } of resolvedList) {
    // A cube near the edge of the camera frame shows its side face as a thin
    // strip. That strip is far narrower than any real cube face, yet a tall
    // one can still be "split" into several square-ish boxes by the density/
    // edge splitters, so it has to be rejected BEFORE trusting any split.
    if (resolved.method !== 'single' && isSliverBlob(blob)) continue;
    if (resolved.indeterminate) {
      if (isSliverBlob(blob)) continue;
      reason = indeterminateReason;
      boxes.push(...resolved.boxes);
      methods.push({ blob, method: resolved.method, count: resolved.boxes.length });
      continue;
    }
    // A cube's top face is close to square even when viewed at an angle; an
    // extremely elongated box is a side face or a splitting artifact, not a cube.
    const kept = resolved.boxes.filter(b => longShortRatio(b) <= maxBoxAspect);
    if (kept.length < resolved.boxes.length) {
      if (isSliverBlob(blob)) continue;
      // Part of a real cluster produced garbage boxes: don't silently
      // under-count, report it as undeterminable instead.
      reason = indeterminateReason;
      boxes.push(blob);
      methods.push({ blob, method: 'none', count: 1 });
      continue;
    }
    boxes.push(...kept);
    methods.push({ blob, method: resolved.method, count: kept.length });
  }

  if (boxes.length === 0 && !reason) {
    return { status: 'none', count: 0, boxes: [], reason: null };
  }

  if (reason) {
    return { status: 'indeterminate', count: null, boxes, reason, methods };
  }
  return { status: 'counted', count: boxes.length, boxes, reason: null, methods };
}
