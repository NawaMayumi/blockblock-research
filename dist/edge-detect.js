// Matrix (convolution-kernel) based edge detection, applied to sharpen the
// blue-cube boundary between two touching cubes.
//
// This mirrors the CNN course material's own definition of a convolution:
// a small matrix ("フィルタ"/"カーネル") is slid over the image, and at each
// position its values are multiplied elementwise with the pixels under it
// and summed — exactly the 3×3 example from the lecture slides (a filter
// like [[0,0,0],[0,1,-1],[0,0,0]] turns a flat area into ~0 and a boundary
// between different colors into a large value, because "neighboring pixels
// are usually similar in color — where they suddenly aren't is an edge").
//
// Why add this: the existing touching-cube split (see blue-detect.js /
// app.js's detectTouchingGrid) looks for a dip in raw classified-pixel
// density between two cubes. That signal is weak whenever the shadow
// between the cubes is faint. A gradient/edge filter responds directly to
// the color *change* at the seam, which is a sharper, more localized
// signal — so it can find seams the density method misses, improving
// detection accuracy without weakening the existing "don't guess" rule
// (see resolveBlob in blue-detect.js: this is tried as an *additional*,
// independent check, not a replacement).
//
// Loaded standalone (no dependency on app.js), so both the main app
// (index.html) and the standalone detection-experiment page
// (experiment.html) can use it.

function toGrayscale(imageData, width, height) {
  const gray = new Float32Array(width * height);
  const data = imageData.data;
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    // Standard luma weighting (matches how brightness is perceived).
    gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return gray;
}

// Applies one 3×3 kernel matrix to `gray` — the literal "畳み込み"
// (convolution) operation from the lecture: for each pixel, multiply the
// 3×3 neighborhood by the kernel elementwise and sum.
function convolve3x3(gray, width, height, kernel) {
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let sum = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          sum += gray[(y + dy) * width + (x + dx)] * kernel[k++];
        }
      }
      out[y * width + x] = sum;
    }
  }
  return out;
}

const SOBEL_X = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
const SOBEL_Y = [-1, -2, -1, 0, 0, 0, 1, 2, 1];

// Gradient magnitude at every pixel: large where the color changes sharply
// (an edge/outline), near zero over a flat area of one color — the same
// "輪郭" signal the lecture's single-direction example showed, but using
// the standard two-direction (horizontal+vertical) Sobel kernel pair for a
// cleaner, orientation-independent edge map.
function sobelEdgeMagnitude(imageData, width, height) {
  const gray = toGrayscale(imageData, width, height);
  const gx = convolve3x3(gray, width, height, SOBEL_X);
  const gy = convolve3x3(gray, width, height, SOBEL_Y);
  const mag = new Float32Array(width * height);
  for (let p = 0; p < mag.length; p++) {
    mag[p] = Math.sqrt(gx[p] * gx[p] + gy[p] * gy[p]);
  }
  return mag;
}

// Finds a touching-cube split using edge energy instead of color-mask
// density: sums the edge magnitude per column/row within the blob's
// region (restricted to where the blue mask says a cube face actually is,
// so background edges well outside the blob don't contribute), then looks
// for ridges (the seam) with the same projectionPeaks/median/gridConfidence
// helpers app.js's own detectTouchingGrid already uses — same algorithm
// shape, different, sharper input signal.
function detectTouchingGridByEdges(edgeMag, mask, width, height, region) {
  const rx0 = region ? region.x0 : 0;
  const ry0 = region ? region.y0 : 0;
  const rx1 = region ? region.x1 : width;
  const ry1 = region ? region.y1 : height;
  const rw = rx1 - rx0, rh = ry1 - ry0;
  if (rw < 6 || rh < 6) return null;

  // The blob's own outer silhouette (where it meets the background) is
  // itself a strong edge — by far the strongest in the region — so it must
  // be excluded or it swamps the real, interior seam we're looking for.
  // A vertical seam only shows up as a horizontal gradient, so it's found
  // by scanning columns from an inner vertical band (clear of the top/
  // bottom silhouette); symmetrically for a horizontal seam.
  const marginY = Math.max(2, Math.round(rh * 0.15));
  const marginX = Math.max(2, Math.round(rw * 0.15));
  const xProjection = new Float64Array(rw);
  const yProjection = new Float64Array(rh);
  for (let y = ry0 + marginY; y < ry1 - marginY; y++) {
    for (let x = rx0; x < rx1; x++) {
      const p = y * width + x;
      if (!mask[p]) continue; // only edges inside the cube-colored area count
      xProjection[x - rx0] += edgeMag[p];
    }
  }
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0 + marginX; x < rx1 - marginX; x++) {
      const p = y * width + x;
      if (!mask[p]) continue;
      yProjection[y - ry0] += edgeMag[p];
    }
  }

  // The blob's own outer silhouette also produces a strong response at the
  // very first/last columns (rows) of each projection — that's the cube
  // cluster's boundary against the background, not an interior seam, so
  // those entries are excluded from peak candidacy entirely rather than
  // left to compete with the (usually weaker) real seam.
  const edgeBorderX = Math.max(2, Math.round(rw * 0.08));
  const edgeBorderY = Math.max(2, Math.round(rh * 0.08));
  for (let i = 0; i < edgeBorderX && i < rw; i++) { xProjection[i] = 0; xProjection[rw - 1 - i] = 0; }
  for (let i = 0; i < edgeBorderY && i < rh; i++) { yProjection[i] = 0; yProjection[rh - 1 - i] = 0; }

  const minDimension = Math.min(rw, rh);
  const localXs = projectionPeaks(xProjection, minDimension);
  const localYs = projectionPeaks(yProjection, minDimension);
  // Unlike detectTouchingGrid's density projections (which are never truly
  // flat, so always produce at least one peak on both axes), an interior
  // seam genuinely doesn't exist on one axis for a plain single row/column
  // of cubes — e.g. two cubes side by side have zero horizontal seams, so
  // localYs is legitimately empty. Only reject when there is no seam
  // evidence on *either* axis at all.
  if ((localXs.length === 0 && localYs.length === 0) ||
    localXs.length > 12 || localYs.length > 12) return null;

  // A seam ridge sits *between* the cubes, not at their centers — so the
  // cube centers are the midpoints between consecutive ridges (and the
  // region edges), unlike detectTouchingGrid's density peaks, which sit at
  // the cube centers directly.
  function seamsToCenter(seams, lo, hi) {
    const bounds = [lo, ...seams, hi];
    const centers = [];
    for (let i = 0; i < bounds.length - 1; i++) centers.push((bounds[i] + bounds[i + 1]) / 2);
    return centers;
  }

  function evaluate(xs, ys) {
    const stepX = xs.length > 1 ? median(xs.slice(1).map((x, i) => x - xs[i])) : rw;
    const stepY = ys.length > 1 ? median(ys.slice(1).map((y, i) => y - ys[i])) : rh;
    const sampleW = Math.max(12, stepX * .68);
    const sampleH = Math.max(12, stepY * .68);
    const scored = [];
    for (const cy of ys) for (const cx of xs) {
      const x0 = Math.max(0, Math.round(cx - sampleW / 2));
      const x1 = Math.min(width, Math.round(cx + sampleW / 2));
      const y0 = Math.max(0, Math.round(cy - sampleH / 2));
      const y1 = Math.min(height, Math.round(cy + sampleH / 2));
      let matched = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) matched += mask[y * width + x];
      scored.push({ cx, cy, density: matched / ((x1 - x0) * (y1 - y0)), matched });
    }
    const maxDensity = Math.max(...scored.map(cell => cell.density));
    if (!(maxDensity > 0)) return null;
    const occupied = scored.filter(cell => cell.density >= maxDensity * .30);
    if (occupied.length !== xs.length * ys.length) return null;

    const boxW = stepX * .88;
    const boxH = stepY * .88;
    const confidence = gridConfidence(
      occupied.map(cell => ({ w: boxW, h: boxH, matched: cell.matched })),
      ys, xs
    );
    if (confidence < 0.35) return null; // slightly more lenient than the density method — this is the second-opinion check
    return {
      rows: ys.length,
      cols: xs.length,
      confidence,
      boxes: occupied.map(cell => ({
        x: cell.cx - boxW / 2, y: cell.cy - boxH / 2,
        w: boxW, h: boxH, cx: cell.cx, cy: cell.cy, matched: cell.matched
      }))
    };
  }

  const xsFromPeaks = localXs.length >= 1 ? seamsToCenter(localXs.map(x => x + rx0), rx0, rx1) : null;
  const ysFromPeaks = localYs.length >= 1 ? seamsToCenter(localYs.map(y => y + ry0), ry0, ry1) : null;
  const singleX = [rx0 + rw / 2];
  const singleY = [ry0 + rh / 2];

  // Try the simplest explanation first — a plain single row (seams on X
  // only) or single column (seams on Y only) — exactly like app.js's own
  // inferGrid prefers inferLineGrid before a full 2D grid. Only fall back
  // to combining seams from *both* axes (a genuine rows×cols cluster) when
  // neither simpler hypothesis holds, since multiplying two independently-
  // found axes together risks inventing a split that isn't really there
  // (an axis can show a faint, spurious peak that is harmless alone but
  // produces a wrong, inflated count once multiplied with the other axis).
  if (xsFromPeaks) {
    const result = evaluate(xsFromPeaks, singleY);
    if (result) return result;
  }
  if (ysFromPeaks) {
    const result = evaluate(singleX, ysFromPeaks);
    if (result) return result;
  }
  if (xsFromPeaks && ysFromPeaks) {
    return evaluate(xsFromPeaks, ysFromPeaks);
  }
  return null;
}
