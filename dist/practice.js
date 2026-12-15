// "Place N blue cubes" practice mode.
//
// Runs entirely alongside the existing app: it adds a 4th tab next to the
// ×/+/− chips, and while that tab is active it draws its own full-screen
// canvas on top of the existing one and runs its own analysis loop reading
// the same shared <video> element app.js already has open. It never calls
// into or modifies app.js's own state (operation, detection, scoring,
// celebration) — the two keep running independently, which is what keeps
// this additive rather than a rewrite of the existing red-block game.
//
// Wrapped in an IIFE so every local variable here is function-scoped and
// can never collide with app.js's own top-level `let`/`const` bindings,
// which (as classic, non-module scripts) live in the same global lexical
// scope as this file.
(function () {
  const opPracticeButton = document.querySelector('#opPracticeButton');
  const opMultiplyButtonEl = document.querySelector('#opMultiplyButton');
  const opAddButtonEl = document.querySelector('#opAddButton');
  const opSubtractButtonEl = document.querySelector('#opSubtractButton');
  // #opResearchButton (research-task-engine.js) is a 5th tab added after
  // this file — included here too so switching to it also turns this mode
  // off, the same as the other three. The only reason this file is touched
  // at all for the research-mode work; everything else about research mode
  // lives in its own files.
  const opResearchButtonEl = document.querySelector('#opResearchButton');

  const practiceCanvas = document.querySelector('#practiceCanvas');
  const practiceCtx = practiceCanvas.getContext('2d', { willReadFrequently: true });
  const practiceQuestionEl = document.querySelector('#practiceQuestion');
  const practiceStatusEl = document.querySelector('#practiceStatus');
  const practiceDoneButton = document.querySelector('#practiceDoneButton');
  const practiceNextButton = document.querySelector('#practiceNextButton');
  const practiceFeedbackEl = document.querySelector('#practiceFeedback');

  const blueStrengthInput = document.querySelector('#blueStrength');
  const blueMinAreaInput = document.querySelector('#blueMinArea');
  const blueBridgeInput = document.querySelector('#blueBridge');
  const blueStrengthOutput = document.querySelector('#blueStrengthOutput');
  const blueMinAreaOutput = document.querySelector('#blueMinAreaOutput');
  const blueBridgeOutput = document.querySelector('#blueBridgeOutput');
  const blueCalibrateButton = document.querySelector('#blueCalibrateButton');
  const blueCalibrateOutput = document.querySelector('#blueCalibrateOutput');
  const blueSquareToleranceInput = document.querySelector('#blueSquareTolerance');
  const blueSquareToleranceOutput = document.querySelector('#blueSquareToleranceOutput');
  const blueSaturationInput = document.querySelector('#blueSaturation');
  const blueSaturationOutput = document.querySelector('#blueSaturationOutput');
  const blueStabilizeMsInput = document.querySelector('#blueStabilizeMs');
  const blueStabilizeOutput = document.querySelector('#blueStabilizeOutput');
  const blueRegionSelect = document.querySelector('#blueRegionSelect');
  const blueDebugOverlayInput = document.querySelector('#blueDebugOverlay');
  const blueSpeedOutput = document.querySelector('#blueSpeedOutput');
  const blueExportJsonButton = document.querySelector('#blueExportJsonButton');
  const blueExportCsvButton = document.querySelector('#blueExportCsvButton');

  const PRACTICE_ANALYSIS_INTERVAL_MS = 130; // same ~7.7Hz target as app.js's own loop
  const QUESTION_MIN = 1, QUESTION_MAX = 12;

  let practiceModeActive = false;
  let wasRunning = false; // cameraActive && practiceModeActive, as of the previous tick
  let unitArea = null;
  let cubeStabilizer = createCubeStabilizer({ windowMs: Number(blueStabilizeMsInput.value) });
  let lastReading = { status: 'none', count: 0, boxes: [], reason: null };
  let lastStabilized = { displayState: 'none', count: null, reason: null, progress: 0, liveConfirmed: false };
  let lastPracticeAnalysisTime = 0;
  let lastFrameMs = null;

  let currentQuestion = null; // { id, target }
  let celebratedQuestionId = null; // guards against re-celebrating the same arrangement repeatedly
  let retryCount = 0;
  let lastLoggedRawStatus = null; // throttles recognition_failed logging to state *transitions*
  let lastLoggedDisplayState = null; // throttles detection_sample logging to state *transitions*

  function updateDevLabels() {
    blueStrengthOutput.value = blueStrengthInput.value;
    blueMinAreaOutput.value = `${(Number(blueMinAreaInput.value) / 1000).toFixed(3)}%`;
    blueBridgeOutput.value = blueBridgeInput.value;
    blueStabilizeOutput.value = blueStabilizeMsInput.value;
    blueSquareToleranceOutput.value = (Number(blueSquareToleranceInput.value) / 100).toFixed(2);
    blueSaturationOutput.value = (Number(blueSaturationInput.value) / 100).toFixed(2);
  }
  [blueStrengthInput, blueMinAreaInput, blueBridgeInput, blueSquareToleranceInput, blueSaturationInput].forEach(el => el.addEventListener('input', updateDevLabels));
  updateDevLabels();

  blueStabilizeMsInput.addEventListener('change', () => {
    updateDevLabels();
    cubeStabilizer = createCubeStabilizer({ windowMs: Number(blueStabilizeMsInput.value) });
  });

  blueRegionSelect.addEventListener('change', () => {
    cubeStabilizer.reset();
    CubeLogger.logEvent('board_region_changed', { region: blueRegionSelect.value });
  });

  // Additional listener alongside app.js's own — switching the physical
  // camera should also drop any held blue-cube history.
  const cameraSelectEl = document.querySelector('#cameraSelect');
  if (cameraSelectEl) {
    cameraSelectEl.addEventListener('change', () => cubeStabilizer.reset());
  }

  function regionForFrame(w, h) {
    if (blueRegionSelect.value !== 'center') return null;
    return {
      x0: Math.round(w * 0.15), x1: Math.round(w * 0.85),
      y0: Math.round(h * 0.12), y1: Math.round(h * 0.88)
    };
  }

  function detectionOptions() {
    return {
      strength: Number(blueStrengthInput.value),
      minAreaFraction: Number(blueMinAreaInput.value) / 100000,
      bridgeRadius: Number(blueBridgeInput.value),
      unitArea,
      squareAspectTolerance: Number(blueSquareToleranceInput.value) / 100,
      minSaturation: Number(blueSaturationInput.value) / 100
    };
  }

  function newQuestion() {
    const target = QUESTION_MIN + Math.floor(Math.random() * (QUESTION_MAX - QUESTION_MIN + 1));
    currentQuestion = { id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, target };
    celebratedQuestionId = null;
    retryCount = 0;
    practiceQuestionEl.textContent = `青いキューブを ${target} こ 置いてね`;
    practiceFeedbackEl.classList.add('hidden');
    practiceNextButton.classList.add('hidden');
    practiceDoneButton.classList.remove('hidden');
    practiceDoneButton.disabled = true;
    cubeStabilizer.reset();
    CubeLogger.logEvent('question_shown', {
      questionId: currentQuestion.id, target, correctCondition: `count === ${target}`
    });
  }

  function describeState(stabilized) {
    switch (stabilized.displayState) {
      case 'none': return '検知なし：盤面に青いキューブを置いてください';
      case 'moving': return '読み取り中…';
      case 'indeterminate': return `判定困難：${stabilized.reason || '少し離してみてください'}`;
      case 'confirmed': return `確定：${stabilized.count} こ`;
      default: return '';
    }
  }

  function onDonePressed() {
    if (!currentQuestion || lastStabilized.displayState !== 'confirmed' || !lastStabilized.liveConfirmed) return;
    const submittedCount = lastStabilized.count;
    const correct = submittedCount === currentQuestion.target;
    CubeLogger.logEvent('answer_submitted', {
      questionId: currentQuestion.id, target: currentQuestion.target,
      submittedCount, correct, retryCount
    });
    if (correct) {
      if (celebratedQuestionId !== currentQuestion.id) {
        celebratedQuestionId = currentQuestion.id;
        if (typeof playCorrectChime === 'function') { try { playCorrectChime(); } catch (e) {} }
      }
      practiceFeedbackEl.textContent = `✅ せいかい！ ${submittedCount} こ`;
      practiceFeedbackEl.classList.remove('hidden', 'is-wrong');
      practiceFeedbackEl.classList.add('is-correct');
      practiceDoneButton.classList.add('hidden');
      practiceNextButton.classList.remove('hidden');
    } else {
      retryCount++;
      practiceFeedbackEl.textContent = `もう一度置いてみてね（今は ${submittedCount} こ）`;
      practiceFeedbackEl.classList.remove('hidden', 'is-correct');
      practiceFeedbackEl.classList.add('is-wrong');
      CubeLogger.logEvent('retry', { questionId: currentQuestion.id, retryCount });
      // Not a hard failure: the question stays open so the child can
      // rearrange the cubes and press "できた" again.
    }
  }

  practiceDoneButton.addEventListener('click', onDonePressed);
  practiceNextButton.addEventListener('click', newQuestion);

  blueCalibrateButton.addEventListener('click', () => {
    if (!lastReading || !lastReading.boxes || !lastReading.boxes.length) {
      blueCalibrateOutput.textContent = '青いキューブが見つかりません。1個だけ盤面に置いてから押してください。';
      return;
    }
    const area = calibrateUnitArea(lastReading.boxes);
    if (area) {
      unitArea = area;
      blueCalibrateOutput.textContent = `登録しました（約 ${Math.round(area)} px²）`;
      cubeStabilizer.reset();
      CubeLogger.logEvent('calibrated', { unitArea: area });
    }
  });

  blueExportJsonButton.addEventListener('click', () => CubeLogger.exportJSON());
  blueExportCsvButton.addEventListener('click', () => CubeLogger.exportCSV());

  function setPracticeActive(active) {
    if (practiceModeActive === active) return;
    practiceModeActive = active;
    document.querySelector('#stage').dataset.practice = active ? 'on' : 'off';
    opPracticeButton.classList.toggle('is-active', active);
    opPracticeButton.setAttribute('aria-selected', String(active));
    if (active) {
      [opMultiplyButtonEl, opAddButtonEl, opSubtractButtonEl].forEach(btn => {
        btn.classList.remove('is-active');
        btn.setAttribute('aria-selected', 'false');
      });
      if (!currentQuestion) newQuestion();
    }
  }

  opPracticeButton.addEventListener('click', () => setPracticeActive(true));
  [opMultiplyButtonEl, opAddButtonEl, opSubtractButtonEl, opResearchButtonEl].forEach(btn => {
    if (btn) btn.addEventListener('click', () => setPracticeActive(false));
  });

  // putImageData *replaces* pixels (no alpha blending), so the mask is
  // built on a scratch canvas and composited back with drawImage — which
  // does respect alpha — to avoid erasing the video frame under
  // non-blue pixels.
  const heatmap = createBlueHeatmap();
  const debugMaskCanvas = document.createElement('canvas');
  const debugMaskCtx = debugMaskCanvas.getContext('2d');
  function drawDebugMask(imageData, width, height, opts) {
    if (debugMaskCanvas.width !== width || debugMaskCanvas.height !== height) {
      debugMaskCanvas.width = width;
      debugMaskCanvas.height = height;
    }
    const overlay = debugMaskCtx.createImageData(width, height);
    for (let p = 0, i = 0; p < width * height; p++, i += 4) {
      const isBlue = bluePixel(imageData.data[i], imageData.data[i + 1], imageData.data[i + 2], opts.strength, opts.minSaturation);
      if (isBlue) {
        overlay.data[i] = 0; overlay.data[i + 1] = 180; overlay.data[i + 2] = 255; overlay.data[i + 3] = 160;
      }
    }
    debugMaskCtx.putImageData(overlay, 0, 0);
    practiceCtx.drawImage(debugMaskCanvas, 0, 0);
  }

  function drawOverlay(width, height, region) {
    const line = Math.max(2, width / 300);
    if (region) {
      practiceCtx.strokeStyle = 'rgba(255,255,255,.55)';
      practiceCtx.setLineDash([8, 6]);
      practiceCtx.lineWidth = line;
      practiceCtx.strokeRect(region.x0, region.y0, region.x1 - region.x0, region.y1 - region.y0);
      practiceCtx.setLineDash([]);
    }
    const boxColor = lastStabilized.displayState === 'confirmed' ? '#00e278'
      : lastStabilized.displayState === 'indeterminate' ? '#ffb020' : '#3ba0ff';
    practiceCtx.strokeStyle = boxColor;
    practiceCtx.lineWidth = line;
    (lastReading.boxes || []).forEach(box => {
      practiceCtx.strokeRect(box.x, box.y, box.w, box.h);
    });
  }

  function runAnalysis(width, height) {
    const t0 = performance.now();
    const region = regionForFrame(width, height);
    const imageData = practiceCtx.getImageData(0, 0, width, height);
    if (heatmapEnabled()) heatmap.update(imageData, width, height, detectionOptions());
    else if (blueDebugOverlayInput.checked) drawDebugMask(imageData, width, height, detectionOptions());
    lastReading = detectBlueCubes(imageData, width, height, Object.assign({ region }, detectionOptions()));
    lastStabilized = cubeStabilizer.tick(performance.now(), lastReading);
    lastFrameMs = performance.now() - t0;
    blueSpeedOutput.textContent = `${lastFrameMs.toFixed(1)} ms`;

    practiceStatusEl.textContent = describeState(lastStabilized);
    practiceDoneButton.disabled = !(lastStabilized.displayState === 'confirmed' && lastStabilized.liveConfirmed);
    if (lastStabilized.displayState !== lastLoggedDisplayState) {
      CubeLogger.logEvent('detection_sample', {
        questionId: currentQuestion && currentQuestion.id,
        displayState: lastStabilized.displayState, count: lastStabilized.count
      });
      lastLoggedDisplayState = lastStabilized.displayState;
    }
    // Log only on the transition *into* indeterminate, not every ~130ms
    // tick it persists for — this is a research log, not a frame dump.
    if (lastReading.status === 'indeterminate' && lastLoggedRawStatus !== 'indeterminate') {
      CubeLogger.logEvent('recognition_failed', {
        questionId: currentQuestion && currentQuestion.id, reason: lastReading.reason
      });
    }
    lastLoggedRawStatus = lastReading.status;
    return region;
  }

  function practiceTick(timestamp) {
    requestAnimationFrame(practiceTick);
    const running = !!cameraActive && practiceModeActive;
    if (!running) {
      if (wasRunning) {
        cubeStabilizer.reset();
        practiceStatusEl.textContent = '';
      }
      wasRunning = false;
      return;
    }
    if (!wasRunning) {
      wasRunning = true;
      cubeStabilizer.reset();
      CubeLogger.startSession('A', detectionOptions());
      if (!currentQuestion) newQuestion();
    }
    if (!video.videoWidth) return;

    const scale = Math.min(1, 1100 / video.videoWidth);
    const w = Math.round(video.videoWidth * scale);
    const h = Math.round(video.videoHeight * scale);
    if (practiceCanvas.width !== w || practiceCanvas.height !== h) {
      practiceCanvas.width = w;
      practiceCanvas.height = h;
    }
    drawCameraFrame(practiceCtx, w, h);

    let region = regionForFrame(w, h);
    if (timestamp - lastPracticeAnalysisTime >= PRACTICE_ANALYSIS_INTERVAL_MS) {
      lastPracticeAnalysisTime = timestamp;
      region = runAnalysis(w, h);
    }
    // After analysis, never before: the analysis reads pixels back from this
    // same canvas, and the heatmap tint must not be mistaken for the scene.
    if (heatmapEnabled()) heatmap.draw(practiceCtx, w, h);
    drawOverlay(w, h, region);
  }

  requestAnimationFrame(practiceTick);

  window.addEventListener('beforeunload', () => {
    if (wasRunning) CubeLogger.endSession();
  });
})();
