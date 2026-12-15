// Standalone detection-experiment page. Independent of app.js/index.html —
// loads only the pure detection code (detect-core.js, edge-detect.js,
// blue-detect.js) plus this page's own UI wiring, so it can be used to
// tune and visualize the blue-cube detector without the full game app.
(function () {
  const imageInput = document.querySelector('#imageInput');
  const fileNote = document.querySelector('#fileNote');
  const startCameraButton = document.querySelector('#startCameraButton');
  const stopCameraButton = document.querySelector('#stopCameraButton');
  const cameraSelect = document.querySelector('#cameraSelect');
  const torchEnabledInput = document.querySelector('#torchEnabled');
  const torchStatusEl = document.querySelector('#torchStatus');

  const strengthInput = document.querySelector('#strength');
  const minAreaInput = document.querySelector('#minArea');
  const bridgeInput = document.querySelector('#bridge');
  const strengthOutput = document.querySelector('#strengthOutput');
  const minAreaOutput = document.querySelector('#minAreaOutput');
  const bridgeOutput = document.querySelector('#bridgeOutput');
  const useEdgeSplitInput = document.querySelector('#useEdgeSplit');
  const squareToleranceInput = document.querySelector('#squareTolerance');
  const squareToleranceOutput = document.querySelector('#squareToleranceOutput');
  const saturationInput = document.querySelector('#saturation');
  const saturationOutput = document.querySelector('#saturationOutput');
  const calibrateButton = document.querySelector('#calibrateButton');
  const calibrateOutput = document.querySelector('#calibrateOutput');

  const sourceCanvas = document.querySelector('#sourceCanvas');
  const maskCanvas = document.querySelector('#maskCanvas');
  const edgeCanvas = document.querySelector('#edgeCanvas');
  const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const maskCtx = maskCanvas.getContext('2d');
  const edgeCtx = edgeCanvas.getContext('2d');

  const statusEl = document.querySelector('#status');
  const methodsListEl = document.querySelector('#methodsList');

  const video = document.createElement('video');
  video.playsInline = true;
  video.muted = true;

  let sourceImage = null; // HTMLImageElement, when in "uploaded photo" mode
  let cameraStream = null;
  let rafId = null;
  let unitArea = null;
  let lastReading = null;

  function updateLabels() {
    strengthOutput.value = strengthInput.value;
    minAreaOutput.value = `${(Number(minAreaInput.value) / 1000).toFixed(3)}%`;
    bridgeOutput.value = bridgeInput.value;
    squareToleranceOutput.value = (Number(squareToleranceInput.value) / 100).toFixed(2);
    saturationOutput.value = (Number(saturationInput.value) / 100).toFixed(2);
  }
  [strengthInput, minAreaInput, bridgeInput, squareToleranceInput, saturationInput].forEach(el => el.addEventListener('input', () => {
    updateLabels();
    if (sourceImage) analyzeStill();
  }));
  useEdgeSplitInput.addEventListener('change', () => { if (sourceImage) analyzeStill(); });
  updateLabels();

  function detectionOptions() {
    return {
      strength: Number(strengthInput.value),
      minAreaFraction: Number(minAreaInput.value) / 100000,
      bridgeRadius: Number(bridgeInput.value),
      unitArea,
      region: null,
      useEdgeSplit: useEdgeSplitInput.checked,
      squareAspectTolerance: Number(squareToleranceInput.value) / 100,
      minSaturation: Number(saturationInput.value) / 100
    };
  }

  function sizeCanvases(w, h) {
    [sourceCanvas, maskCanvas, edgeCanvas].forEach(c => {
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    });
  }

  function drawMask(imageData, width, height, strength) {
    const out = maskCtx.createImageData(width, height);
    for (let p = 0, i = 0; p < width * height; p++, i += 4) {
      const isBlue = bluePixel(imageData.data[i], imageData.data[i + 1], imageData.data[i + 2], strength);
      const v = isBlue ? 255 : 20;
      out.data[i] = isBlue ? 20 : v; out.data[i + 1] = isBlue ? 120 : v; out.data[i + 2] = isBlue ? 255 : v;
      out.data[i + 3] = 255;
    }
    maskCtx.putImageData(out, 0, 0);
  }

  function drawEdgeMap(imageData, width, height) {
    const mag = sobelEdgeMagnitude(imageData, width, height);
    let maxVal = 1;
    for (let p = 0; p < mag.length; p++) if (mag[p] > maxVal) maxVal = mag[p];
    const out = edgeCtx.createImageData(width, height);
    for (let p = 0, i = 0; p < mag.length; p++, i += 4) {
      const v = Math.min(255, Math.round((mag[p] / maxVal) * 255));
      out.data[i] = v; out.data[i + 1] = v; out.data[i + 2] = v; out.data[i + 3] = 255;
    }
    edgeCtx.putImageData(out, 0, 0);
  }

  function describeStatus(reading) {
    if (reading.status === 'none') return { text: '検知なし：青いキューブが見つかりません', cls: 'state-none' };
    if (reading.status === 'indeterminate') return { text: `判定困難：${reading.reason}`, cls: 'state-indeterminate' };
    return { text: `確定：${reading.count} 個`, cls: 'state-confirmed' };
  }

  function drawBoxesOverlay(reading) {
    const line = Math.max(2, sourceCanvas.width / 300);
    sourceCtx.lineWidth = line;
    sourceCtx.font = `700 ${Math.max(12, sourceCanvas.width / 60)}px sans-serif`;
    (reading.boxes || []).forEach((box, i) => {
      sourceCtx.strokeStyle = reading.status === 'confirmed' || reading.status === 'counted' ? '#00e278'
        : reading.status === 'indeterminate' ? '#ffb020' : '#3ba0ff';
      sourceCtx.strokeRect(box.x, box.y, box.w, box.h);
      sourceCtx.fillStyle = sourceCtx.strokeStyle;
      sourceCtx.fillText(String(i + 1), box.x + 2, box.y + 14);
    });
  }

  function runDetectionAndRender(imageData, width, height) {
    drawMask(imageData, width, height, Number(strengthInput.value));
    drawEdgeMap(imageData, width, height);
    const reading = detectBlueCubes(imageData, width, height, detectionOptions());
    lastReading = reading;
    drawBoxesOverlay(reading);
    const { text, cls } = describeStatus(reading);
    statusEl.textContent = text;
    statusEl.className = cls;
    const methodLabel = { single: '単独', density: '濃度(影)で分割', edge: '行列エッジで分割', none: '分割不可' };
    methodsListEl.textContent = (reading.methods || [])
      .map((m, i) => `ブロブ${i + 1}: ${methodLabel[m.method] || m.method} → ${m.count}個`)
      .join('\n') || '(ブロブなし)';
  }

  function analyzeStill() {
    if (!sourceImage) return;
    const scale = Math.min(1, 1100 / sourceImage.naturalWidth);
    const w = Math.round(sourceImage.naturalWidth * scale);
    const h = Math.round(sourceImage.naturalHeight * scale);
    sizeCanvases(w, h);
    sourceCtx.drawImage(sourceImage, 0, 0, w, h);
    const imageData = sourceCtx.getImageData(0, 0, w, h);
    runDetectionAndRender(imageData, w, h);
  }

  imageInput.addEventListener('change', () => {
    const file = imageInput.files && imageInput.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    stopCamera();
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      sourceImage = img;
      fileNote.textContent = file.name;
      analyzeStill();
    };
    img.src = url;
  });

  calibrateButton.addEventListener('click', () => {
    if (!lastReading || !lastReading.boxes || !lastReading.boxes.length) {
      calibrateOutput.textContent = '青いキューブが見つかりません。1個だけ映してから押してください。';
      return;
    }
    const area = calibrateUnitArea(lastReading.boxes);
    if (area) {
      unitArea = area;
      calibrateOutput.textContent = `登録しました（約 ${Math.round(area)} px²）`;
      if (sourceImage) analyzeStill();
    }
  });

  // --- Camera mode --------------------------------------------------------

  async function populateCameraSelect() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      cameraSelect.innerHTML = '';
      videoInputs.forEach((d, i) => {
        const option = document.createElement('option');
        option.value = d.deviceId;
        option.textContent = d.label || `カメラ ${i + 1}`;
        cameraSelect.appendChild(option);
      });
    } catch (e) { /* enumerateDevices needs a permission grant first on some browsers; ignore */ }
  }

  async function startCamera(deviceId) {
    if (!window.isSecureContext) {
      fileNote.textContent = 'カメラにはHTTPSまたはlocalhostでの表示が必要です。';
      return;
    }
    try {
      const constraints = deviceId
        ? { video: { deviceId: { exact: deviceId } }, audio: false }
        : { video: { facingMode: { ideal: 'environment' } }, audio: false };
      cameraStream = await navigator.mediaDevices.getUserMedia(constraints);
      video.srcObject = cameraStream;
      await video.play();
      sourceImage = null;
      startCameraButton.disabled = true;
      stopCameraButton.disabled = false;
      populateCameraSelect();
      enableTorchIfSupported(cameraStream);
      cameraTick();
    } catch (err) {
      fileNote.textContent = `カメラを開始できませんでした: ${err.message || err.name}`;
    }
  }

  function stopCamera() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (cameraStream) { cameraStream.getTracks().forEach(t => t.stop()); cameraStream = null; }
    video.srcObject = null;
    startCameraButton.disabled = false;
    stopCameraButton.disabled = true;
    setTorchStatus(null);
  }

  // --- Torch (flashlight) --------------------------------------------
  // Same approach as app.js's own torch toggle: a best-effort
  // MediaStreamTrack.applyConstraints({torch}) call. Whether this actually
  // lights up the iPhone's flash depends on the camera path in use — a
  // phone's own Safari page accessing its camera directly is far more
  // likely to expose this capability than a virtual camera device (e.g.
  // Continuity Camera on a Mac), where the `torch` constraint may simply
  // not be exposed at all. Either way this never fails silently: the
  // status line always says ON / OFF / not supported.
  function setTorchStatus(state) {
    if (state === 'on') { torchStatusEl.textContent = 'ライト ON'; }
    else if (state === 'off') { torchStatusEl.textContent = 'ライト OFF'; }
    else if (state === 'unsupported') { torchStatusEl.textContent = 'このカメラはライトに対応していません'; }
    else { torchStatusEl.textContent = ''; }
  }

  async function applyTorch(stream, enabled) {
    const track = stream && stream.getVideoTracks()[0];
    const capabilities = track && track.getCapabilities ? track.getCapabilities() : null;
    if (!capabilities || !capabilities.torch) {
      setTorchStatus('unsupported');
      return;
    }
    try {
      await track.applyConstraints({ advanced: [{ torch: enabled }] });
      setTorchStatus(enabled ? 'on' : 'off');
    } catch (e) {
      setTorchStatus('unsupported');
    }
  }

  function enableTorchIfSupported(stream) {
    if (!torchEnabledInput.checked) { setTorchStatus(null); return; }
    applyTorch(stream, true);
  }

  torchEnabledInput.addEventListener('change', () => {
    if (!cameraStream) return;
    applyTorch(cameraStream, torchEnabledInput.checked);
  });

  let lastCameraAnalysis = 0;
  function cameraTick(timestamp) {
    if (!cameraStream) return;
    rafId = requestAnimationFrame(cameraTick);
    if (!video.videoWidth) return;
    const scale = Math.min(1, 1100 / video.videoWidth);
    const w = Math.round(video.videoWidth * scale);
    const h = Math.round(video.videoHeight * scale);
    sizeCanvases(w, h);
    sourceCtx.drawImage(video, 0, 0, w, h);
    if (!timestamp || timestamp - lastCameraAnalysis >= 200) {
      lastCameraAnalysis = timestamp || 0;
      const imageData = sourceCtx.getImageData(0, 0, w, h);
      runDetectionAndRender(imageData, w, h);
    }
  }

  startCameraButton.addEventListener('click', () => startCamera(cameraSelect.value || undefined));
  stopCameraButton.addEventListener('click', stopCamera);
  cameraSelect.addEventListener('change', () => { if (cameraStream) startCamera(cameraSelect.value); });
})();
