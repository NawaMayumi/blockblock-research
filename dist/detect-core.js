// Standalone copy of app.js's color-agnostic detection primitives, for use
// by pages that don't load the full game app (currently: experiment.html,
// the detection-tuning/experiment page). This file is NOT loaded by
// index.html — the main app keeps using the originals defined in app.js,
// so this copy carries no risk of changing the existing game's behavior.
// It is kept byte-for-byte in sync with the equivalent functions in
// app.js; if those are ever changed, mirror the change here too.

function dilate(mask, width, height, radius) {
  if (!radius) return mask;
  const horizontal = new Uint8Array(mask.length);
  const result = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    let active = 0;
    for (let x = 0; x < width; x++) {
      const add = x + radius;
      const remove = x - radius - 1;
      if (add < width) active += mask[y * width + add];
      if (remove >= 0) active -= mask[y * width + remove];
      horizontal[y * width + x] = active > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < width; x++) {
    let active = 0;
    for (let y = 0; y < height; y++) {
      const add = y + radius;
      const remove = y - radius - 1;
      if (add < height) active += horizontal[add * width + x];
      if (remove >= 0) active -= horizontal[remove * width + x];
      result[y * width + x] = active > 0 ? 1 : 0;
    }
  }
  return result;
}

function components(mask, originalMask, width, height, minAreaFraction) {
  const seen = new Uint8Array(mask.length);
  const found = [];
  const minPixels = width * height * minAreaFraction;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let minX = width, minY = height, maxX = 0, maxY = 0, area = 0, matched = 0;
    while (stack.length) {
      const p = stack.pop();
      const x = p % width;
      const y = (p / width) | 0;
      area++;
      matched += originalMask[p];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      const neighbors = [p - 1, p + 1, p - width, p + width];
      for (const n of neighbors) {
        if (n < 0 || n >= mask.length || seen[n] || !mask[n]) continue;
        const nx = n % width;
        if (Math.abs(nx - x) > 1) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const boxArea = w * h;
    if (boxArea >= minPixels && matched >= Math.max(12, boxArea * .015)) {
      found.push({ x: minX, y: minY, w, h, cx: minX + w / 2, cy: minY + h / 2, matched, boxArea, aspect: w / h });
    }
  }
  return found.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
}

function clusterAdaptive(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < 2) return sorted.map(v => ({ mean: v, values: [v] }));
  const gaps = [];
  for (let i = 1; i < sorted.length; i++) gaps.push(sorted[i] - sorted[i - 1]);
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  let cutIndex = -1, bestRatio = 1;
  for (let i = 1; i < sortedGaps.length; i++) {
    const ratio = (sortedGaps[i] + 1) / (sortedGaps[i - 1] + 1);
    if (ratio > bestRatio) { bestRatio = ratio; cutIndex = i; }
  }
  const threshold = cutIndex >= 0 && bestRatio > 1.8
    ? (sortedGaps[cutIndex - 1] + sortedGaps[cutIndex]) / 2
    : Infinity;
  const groups = [];
  let current = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] > threshold) { groups.push(current); current = [sorted[i]]; }
    else current.push(sorted[i]);
  }
  groups.push(current);
  return groups.map(g => ({ mean: g.reduce((a, b) => a + b, 0) / g.length, values: g }));
}

function regularity(values) {
  if (values.length < 2) return 1;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  const cv = Math.sqrt(variance) / mean;
  return Math.max(0, 1 - cv * 2);
}

const GRID_CONFIDENCE_THRESHOLD = 0.45;

function gridConfidence(boxes, rowCenters, colCenters) {
  const widths = boxes.map(b => b.w);
  const heights = boxes.map(b => b.h);
  const densities = boxes.map(b => b.matched / (b.w * b.h));
  const rowSteps = rowCenters.slice(1).map((v, i) => v - rowCenters[i]);
  const colSteps = colCenters.slice(1).map((v, i) => v - colCenters[i]);
  const sizeScore = (regularity(widths) + regularity(heights)) / 2;
  const densityUniformity = regularity(densities);
  const avgDensity = Math.min(1, densities.reduce((a, b) => a + b, 0) / densities.length);
  const spacingScore = (regularity(rowSteps) + regularity(colSteps)) / 2;
  return Math.max(0, Math.min(1,
    0.3 * spacingScore + 0.25 * sizeScore + 0.25 * densityUniformity + 0.2 * avgDensity
  ));
}

function smoothProjection(values, radius) {
  const sums = new Float64Array(values.length + 1);
  const result = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i] + values[i];
  for (let i = 0; i < values.length; i++) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(values.length - 1, i + radius);
    result[i] = (sums[hi + 1] - sums[lo]) / (hi - lo + 1);
  }
  return result;
}

function projectionPeaks(values, minDimension) {
  const smoothed = smoothProjection(values, Math.max(3, Math.round(minDimension * .025)));
  const maxValue = Math.max(...smoothed);
  const candidates = [];
  for (let i = 1; i < smoothed.length - 1; i++) {
    if (smoothed[i] >= smoothed[i - 1] && smoothed[i] > smoothed[i + 1] && smoothed[i] > maxValue * .26) {
      candidates.push(i);
    }
  }
  candidates.sort((a, b) => smoothed[b] - smoothed[a]);
  const chosen = [];
  const minDistance = Math.max(12, Math.round(minDimension * .18));
  for (const value of candidates) {
    if (chosen.every(other => Math.abs(value - other) >= minDistance)) chosen.push(value);
  }
  return chosen.sort((a, b) => a - b);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function detectTouchingGrid(mask, width, height, region) {
  const rx0 = region ? region.x0 : 0;
  const ry0 = region ? region.y0 : 0;
  const rx1 = region ? region.x1 : width;
  const ry1 = region ? region.y1 : height;
  const rw = rx1 - rx0, rh = ry1 - ry0;
  const xProjection = new Uint32Array(rw);
  const yProjection = new Uint32Array(rh);
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      if (mask[y * width + x]) { xProjection[x - rx0]++; yProjection[y - ry0]++; }
    }
  }
  const minDimension = Math.min(rw, rh);
  const localXs = projectionPeaks(xProjection, minDimension);
  const localYs = projectionPeaks(yProjection, minDimension);
  if (localXs.length < 1 || localYs.length < 1 ||
    (localXs.length < 2 && localYs.length < 2) ||
    localXs.length > 12 || localYs.length > 12) return null;
  const xs = localXs.map(x => x + rx0);
  const ys = localYs.map(y => y + ry0);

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
  const occupied = scored.filter(cell => cell.density >= maxDensity * .30);
  if (occupied.length !== xs.length * ys.length) return null;

  const boxW = stepX * .88;
  const boxH = stepY * .88;
  const confidence = gridConfidence(
    occupied.map(cell => ({ w: boxW, h: boxH, matched: cell.matched })),
    ys, xs
  );
  if (confidence < GRID_CONFIDENCE_THRESHOLD) return null;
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
