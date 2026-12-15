// Development-time detection heatmap (requested by the supervising teacher so
// it is visible *how* each pixel is being judged, not just the final boxes).
//
// Each pixel gets a "blueness" score = how far it clears the blue test's
// weakest condition, as a multiple of that condition's threshold — the same
// three conditions bluePixel() applies (b-r > strength, b-g > 0.7*strength,
// saturation > minSaturation), plus b > 40. Score > 1 means the pixel passes
// (counted as blue); the larger it is, the more comfortably it passes.
//   score < 0.4      : not drawn
//   0.4 – 1.0        : grey  — "close but under the threshold" (near miss)
//   1.0 – 3.0+       : cyan → green → yellow → red, as it passes more strongly
// So a cube face that is flickering in and out of detection shows up as a
// patch hovering around cyan/grey, which is exactly the thing to tune against.
function blueScore(r, g, b, strength, minSaturation) {
  if (b <= 40) return 0;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const saturation = max === 0 ? 0 : (max - min) / max;
  return Math.max(0, Math.min(
    (b - r) / Math.max(1, strength),
    (b - g) / Math.max(1, strength * 0.7),
    saturation / Math.max(0.01, minSaturation)
  ));
}

function heatColor(t) {
  // t in [0,1]: cyan -> green -> yellow -> red
  const stops = [[0, 220, 255], [0, 230, 90], [255, 230, 0], [255, 40, 0]];
  const x = Math.min(0.999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(x), f = x - i;
  return stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
}

function createBlueHeatmap() {
  const layer = document.createElement('canvas');
  const layerCtx = layer.getContext('2d');
  let passPixels = 0, totalPixels = 0, ready = false;

  function update(imageData, width, height, opts) {
    if (layer.width !== width || layer.height !== height) {
      layer.width = width;
      layer.height = height;
    }
    const out = layerCtx.createImageData(width, height);
    const d = imageData.data, o = out.data;
    const strength = opts.strength, minSat = opts.minSaturation == null ? 0.12 : opts.minSaturation;
    passPixels = 0;
    totalPixels = width * height;
    for (let p = 0, i = 0; p < totalPixels; p++, i += 4) {
      const score = blueScore(d[i], d[i + 1], d[i + 2], strength, minSat);
      if (score < 0.4) continue;
      if (score <= 1) {
        o[i] = 150; o[i + 1] = 150; o[i + 2] = 150; o[i + 3] = 95;
      } else {
        passPixels++;
        const [r, g, b] = heatColor((Math.min(score, 3) - 1) / 2);
        o[i] = r; o[i + 1] = g; o[i + 2] = b; o[i + 3] = 150;
      }
    }
    layerCtx.putImageData(out, 0, 0);
    ready = true;
  }

  function draw(targetCtx, width, height) {
    if (!ready) return;
    targetCtx.drawImage(layer, 0, 0, width, height);
    drawLegend(targetCtx, width, height);
  }

  function drawLegend(targetCtx, width, height) {
    const fs = Math.max(12, width / 64);
    const pad = fs * 0.7;
    const barW = fs * 11, barH = fs * 0.9;
    const boxW = barW + pad * 2, boxH = fs * 6.4;
    // Sits at the left edge, mid-low: the canvases are shown with object-fit:cover,
    // so the very corners can be cropped off on screens with a different aspect.
    const x = width * 0.02, y = Math.min(height - boxH - pad, height * 0.6);
    targetCtx.save();
    targetCtx.fillStyle = 'rgba(17,24,20,.78)';
    targetCtx.beginPath();
    targetCtx.roundRect(x, y, boxW, boxH, fs * 0.6);
    targetCtx.fill();
    targetCtx.font = `700 ${fs}px sans-serif`;
    targetCtx.textBaseline = 'top';
    targetCtx.fillStyle = '#fff';
    targetCtx.fillText('検出ヒートマップ（青らしさ）', x + pad, y + pad * 0.8);
    const grad = targetCtx.createLinearGradient(x + pad, 0, x + pad + barW, 0);
    for (let k = 0; k <= 10; k++) {
      const [r, g, b] = heatColor(k / 10);
      grad.addColorStop(k / 10, `rgb(${r},${g},${b})`);
    }
    const barY = y + pad * 0.8 + fs * 1.5;
    targetCtx.fillStyle = grad;
    targetCtx.fillRect(x + pad, barY, barW, barH);
    targetCtx.fillStyle = '#fff';
    targetCtx.font = `600 ${fs * 0.85}px sans-serif`;
    targetCtx.fillText('ぎりぎり', x + pad, barY + barH + 2);
    targetCtx.textAlign = 'right';
    targetCtx.fillText('とても青い', x + pad + barW, barY + barH + 2);
    targetCtx.textAlign = 'left';
    targetCtx.fillStyle = 'rgb(170,170,170)';
    targetCtx.fillRect(x + pad, barY + barH + fs * 1.5, fs * 0.9, fs * 0.9);
    targetCtx.fillStyle = '#fff';
    targetCtx.fillText('灰 = 惜しい（しきい値未満）', x + pad + fs * 1.2, barY + barH + fs * 1.5);
    const pct = totalPixels ? (passPixels / totalPixels * 100).toFixed(1) : '0.0';
    targetCtx.fillText(`青と判定: ${passPixels}px（${pct}%）`, x + pad, barY + barH + fs * 2.9);
    targetCtx.restore();
  }

  return { update, draw };
}

function heatmapEnabled() {
  const el = document.querySelector('#heatmapEnabled');
  return !!(el && el.checked);
}
