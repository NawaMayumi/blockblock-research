// Research mode — built against 「実物ブロック連動型算数学習支援教材
// アプリ要件定義案」(2026-12-15版). Runs alongside app.js/practice.js the
// same way practice.js does: its own tab, its own canvas layered on top,
// its own analysis loop over the shared <video> element, zero changes to
// app.js's own detection/scoring. (practice.js needed one line added so
// switching to this tab also turns *it* off — see the comment there.)
//
// What this intentionally does NOT implement yet (see the plan notes /
// PDF §8 "実装前に決める事項"): the 盤面直接提示 (board-direct) output
// path (machine config undecided), the full O1–O9 facilitator screen flow
// and pre/post-test tracking, and a separate verbal-answer capture UI —
// all explicitly listed in the PDF as still open. This file covers the
// parts that don't depend on those: a real task-definition schema,
// zone-based grouping counts, the 5-state judgment model, moving
// placement-confirm/hint/next/break/abort off the child-facing surface
// and onto the facilitator panel, and a camera-fault check.
(function () {
  const opResearchButton = document.querySelector('#opResearchButton');
  const opMultiplyButtonEl = document.querySelector('#opMultiplyButton');
  const opAddButtonEl = document.querySelector('#opAddButton');
  const opSubtractButtonEl = document.querySelector('#opSubtractButton');
  const opPracticeButtonEl = document.querySelector('#opPracticeButton');

  const researchCanvas = document.querySelector('#researchCanvas');
  const researchCtx = researchCanvas.getContext('2d', { willReadFrequently: true });
  const heatmap = createBlueHeatmap();
  const childInstructionEl = document.querySelector('#researchChildInstruction');
  const childStatusEl = document.querySelector('#researchChildStatus');
  const childHintEl = document.querySelector('#researchChildHint');
  const childResultEl = document.querySelector('#researchChildResult');
  const childButtonsEl = document.querySelector('#researchChildButtons');
  const childConfirmButton = document.querySelector('#researchChildConfirmButton');
  const childNextButton = document.querySelector('#researchChildNextButton');
  const soloModeInput = document.querySelector('#researchSoloMode');

  const researchIdInput = document.querySelector('#researchIdInput');
  const taskInfoEl = document.querySelector('#researchTaskInfo');
  const questProgressEl = document.querySelector('#researchQuestProgress');
  const childQuestProgressEl = document.querySelector('#researchChildQuestProgress');
  const zoneStatusEl = document.querySelector('#researchZoneStatus');
  const stateOutputEl = document.querySelector('#researchStateOutput');
  const confirmButton = document.querySelector('#researchConfirmButton');
  const hintButton = document.querySelector('#researchHintButton');
  const nextTaskButton = document.querySelector('#researchNextTaskButton');
  const breakButton = document.querySelector('#researchBreakButton');
  const resumeButton = document.querySelector('#researchResumeButton');
  const abortButton = document.querySelector('#researchAbortButton');

  const strengthInput = document.querySelector('#researchBlueStrength');
  const minAreaInput = document.querySelector('#researchBlueMinArea');
  const bridgeInput = document.querySelector('#researchBlueBridge');
  const squareToleranceInput = document.querySelector('#researchSquareTolerance');
  const saturationInput = document.querySelector('#researchSaturation');
  const strengthOutput = document.querySelector('#researchBlueStrengthOutput');
  const minAreaOutput = document.querySelector('#researchBlueMinAreaOutput');
  const bridgeOutput = document.querySelector('#researchBlueBridgeOutput');
  const squareToleranceOutput = document.querySelector('#researchSquareToleranceOutput');
  const saturationOutput = document.querySelector('#researchSaturationOutput');
  const calibrateButton = document.querySelector('#researchCalibrateButton');
  const calibrateOutput = document.querySelector('#researchCalibrateOutput');

  const ANALYSIS_INTERVAL_MS = 130;
  const VIDEO_STALL_MS = 1500; // how long currentTime may sit still before it's treated as a device fault

  let researchModeActive = false;
  let wasRunning = false;
  let unitArea = null;
  let lastAnalysisTime = 0;
  let lastReading = null; // last frame's zone readings, for calibration

  let lastVideoTime = -1;
  let lastVideoTimeAdvancedAt = 0;

  let taskIndex = 0;
  let currentTask = null;
  let zoneStabilizers = [];
  let zoneReadings = []; // [{displayState,count,reason,liveConfirmed}, ...] from the last tick
  let hintsShown = 0;
  let onBreak = false;
  let placementResult = null; // null | 'met' | 'unmet' — only set by pressing 配置を確認
  let researchSessionId = null;
  let lastLoggedFault = false; // throttles device_fault logging to the transition, not every frame

  function updateDevLabels() {
    strengthOutput.value = strengthInput.value;
    minAreaOutput.value = `${(Number(minAreaInput.value) / 1000).toFixed(3)}%`;
    bridgeOutput.value = bridgeInput.value;
    squareToleranceOutput.value = (Number(squareToleranceInput.value) / 100).toFixed(2);
    saturationOutput.value = (Number(saturationInput.value) / 100).toFixed(2);
  }
  [strengthInput, minAreaInput, bridgeInput, squareToleranceInput, saturationInput].forEach(el =>
    el.addEventListener('input', updateDevLabels));
  updateDevLabels();

  function baseDetectionOptions() {
    return {
      strength: Number(strengthInput.value),
      minAreaFraction: Number(minAreaInput.value) / 100000,
      bridgeRadius: Number(bridgeInput.value),
      unitArea,
      squareAspectTolerance: Number(squareToleranceInput.value) / 100,
      minSaturation: Number(saturationInput.value) / 100
    };
  }

  function fracToRegion(rect, w, h) {
    const x0 = Math.round(w * rect.left), y0 = Math.round(h * rect.top);
    return {
      x0, y0,
      x1: Math.round(w * (rect.left + rect.width)),
      y1: Math.round(h * (rect.top + rect.height))
    };
  }

  function detectionConfigSnapshot() {
    return {
      strength: Number(strengthInput.value),
      minAreaFraction: Number(minAreaInput.value) / 100000,
      bridgeRadius: Number(bridgeInput.value),
      squareAspectTolerance: Number(squareToleranceInput.value) / 100,
      minSaturation: Number(saturationInput.value) / 100,
      unitArea
    };
  }

  // --- Task lifecycle -------------------------------------------------

  function loadTask(index) {
    taskIndex = ((index % TASK_DEFINITIONS.length) + TASK_DEFINITIONS.length) % TASK_DEFINITIONS.length;
    currentTask = TASK_DEFINITIONS[taskIndex];
    zoneStabilizers = currentTask.zones.map(() => createCubeStabilizer({ windowMs: 1000, holdMs: 1200, ratio: 0.7 }));
    zoneReadings = currentTask.zones.map(() => ({ displayState: 'none', count: 0, reason: null, liveConfirmed: false }));
    hintsShown = 0;
    placementResult = null;
    childInstructionEl.textContent = currentTask.instructionText;
    childHintEl.textContent = '';
    childHintEl.classList.add('hidden');
    childResultEl.textContent = '';
    childResultEl.classList.add('hidden');
    childConfirmButton.classList.remove('hidden');
    childConfirmButton.disabled = true;
    childNextButton.classList.add('hidden');
    taskInfoEl.textContent = `課題: ${currentTask.id} (v${currentTask.version} / ${currentTask.type})`;
    const progressText = `クエスト ${taskIndex + 1}/${TASK_DEFINITIONS.length}`;
    questProgressEl.textContent = progressText;
    childQuestProgressEl.textContent = progressText;
    hintButton.disabled = hintsShown >= currentTask.hints.length;
    CubeLogger.logEvent('task_shown', {
      researchId: researchIdInput.value || null,
      taskId: currentTask.id,
      taskVersion: currentTask.version,
      taskType: currentTask.type,
      instructionText: currentTask.instructionText,
      zoneTargets: currentTask.zones.map(z => z.target)
    });
  }

  // --- Per-frame merge of zone states into the PDF's 5-state model ----
  //
  // 操作中 (operating): some zone is still changing.
  // 確認可能 (checkable): every zone has settled (confirmed count, or
  //   settled-empty) — nothing is moving or ambiguous — so the facilitator
  //   *could* press 配置を確認, but hasn't yet.
  // 条件成立/条件未成立 (met/unmet): only ever set at the instant the
  //   facilitator presses 配置を確認 — never inferred automatically, and
  //   never from a stale/held reading (liveConfirmed gates it per zone).
  // 認識不能・機器不具合 (fault): any zone can't be separated/counted, or
  //   the camera frame itself has stopped advancing (local freeze or a
  //   dropped remote-camera.js call — both show up the same way: the
  //   <video>'s currentTime stalls).
  function mergeState(deviceFault) {
    if (deviceFault) return 'fault';
    if (zoneReadings.some(z => z.displayState === 'indeterminate')) return 'fault';
    if (zoneReadings.some(z => z.displayState === 'moving')) return 'operating';
    return 'checkable';
  }

  function describeState(state) {
    switch (state) {
      case 'operating': return '操作中';
      case 'checkable': return '確認可能';
      case 'met': return '条件成立';
      case 'unmet': return '条件未成立';
      case 'fault': return '認識不能・機器不具合';
      default: return state;
    }
  }

  function renderFacilitatorPanel(state, deviceFaultReason) {
    stateOutputEl.textContent = describeState(state);
    zoneStatusEl.textContent = currentTask.zones.map((zone, i) => {
      const z = zoneReadings[i];
      const label = z.displayState === 'confirmed' ? `${z.count}個`
        : z.displayState === 'none' ? '0個'
        : z.displayState === 'moving' ? '変化中'
        : z.displayState === 'indeterminate' ? `判定不能(${z.reason || ''})`
        : '-';
      return `${zone.id}: ${label}`;
    }).join('\n') + (deviceFaultReason ? `\n⚠️ ${deviceFaultReason}` : '');
    const canConfirm = state === 'checkable' && !onBreak;
    confirmButton.disabled = !canConfirm;
    // Only touches .disabled, never .hidden — which button is actually
    // SHOWN (配置を確認 vs つぎへ) is decided once, in confirmPlacement()/
    // loadTask(), not re-decided every frame here.
    childConfirmButton.disabled = !canConfirm;
  }

  function renderChildPanel(state) {
    if (onBreak) {
      childStatusEl.textContent = 'すこし きゅうけい...';
      return;
    }
    if (placementResult === 'met') {
      childStatusEl.textContent = '';
      return; // childResultEl already shows the correspondence text
    }
    switch (state) {
      case 'operating': childStatusEl.textContent = 'ブロックを おいてね'; break;
      case 'checkable': childStatusEl.textContent = 'かくにん しています…'; break;
      case 'unmet': childStatusEl.textContent = 'もういちど ならべてみよう'; break;
      case 'fault': childStatusEl.textContent = 'すこし まってね'; break;
      default: childStatusEl.textContent = '';
    }
  }

  function drawPill(text, x, y, fontPx, bg, fg) {
    researchCtx.font = `800 ${fontPx}px sans-serif`;
    researchCtx.textBaseline = 'middle';
    const padX = fontPx * 0.6, h = fontPx * 1.7;
    const w = researchCtx.measureText(text).width + padX * 2;
    researchCtx.fillStyle = bg;
    researchCtx.beginPath();
    researchCtx.roundRect(x, y, w, h, h / 2);
    researchCtx.fill();
    researchCtx.fillStyle = fg;
    researchCtx.fillText(text, x + padX, y + h / 2);
  }

  function drawZones(width, height) {
    researchCtx.lineWidth = Math.max(3, width / 260);
    const fontPx = Math.max(14, width / 54);
    currentTask.zones.forEach((zone, i) => {
      const r = fracToRegion(zone.rect, width, height);
      const z = zoneReadings[i];
      const color = z.displayState === 'confirmed' ? '#00e278'
        : z.displayState === 'indeterminate' ? '#ffb020'
        : z.displayState === 'moving' ? '#3ba0ff'
        : 'rgba(255,255,255,.7)';
      researchCtx.strokeStyle = color;
      researchCtx.setLineDash(z.displayState === 'confirmed' ? [] : [12, 8]);
      researchCtx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      researchCtx.setLineDash([]);
      // Zone name + how many belong here, so it's obvious where to put what.
      drawPill(`${zone.label || ''} ${zone.target}こ`.trim(), r.x0 + fontPx * 0.4, r.y0 + fontPx * 0.4, fontPx, 'rgba(17,24,20,.82)', '#fff');
      const have = z.displayState === 'confirmed' ? z.count : 0;
      const ok = z.displayState === 'confirmed' && z.count === zone.target;
      drawPill(`いま ${have}こ`, r.x0 + fontPx * 0.4, r.y1 - fontPx * 2.1, fontPx * 0.9, ok ? '#00c46a' : 'rgba(255,255,255,.88)', ok ? '#fff' : '#16281f');
    });
  }

  // --- Facilitator actions ---------------------------------------------

  // One generic success rule covers every task type: each zone's own
  // `target` (not one count shared by all zones) must match its confirmed
  // count. Counting is just the 1-zone case; addition/subtraction are the
  // 2-zone case with different targets each; multiplication-via-addition
  // is the N-equal-zones case — same rule, no per-type branching here.
  // Only `resultText` varies by task, in task-definitions.js itself.
  function confirmPlacement() {
    const state = mergeState(false);
    if (state !== 'checkable' || onBreak) return;
    const counts = zoneReadings.map(z => (z.displayState === 'confirmed' ? z.count : 0));
    const met = counts.length === currentTask.zones.length &&
      currentTask.zones.every((zone, i) => counts[i] === zone.target);
    placementResult = met ? 'met' : 'unmet';
    CubeLogger.logEvent('placement_checked', {
      researchId: researchIdInput.value || null,
      taskId: currentTask.id,
      counts,
      result: placementResult
    });
    if (met) {
      childResultEl.textContent = currentTask.resultText(counts, currentTask);
      childResultEl.classList.remove('hidden');
      childConfirmButton.classList.add('hidden');
      childNextButton.classList.remove('hidden');
      if (typeof playCorrectChime === 'function') { try { playCorrectChime(); } catch (e) {} }
    } else {
      childResultEl.classList.add('hidden');
    }
  }

  function showNextHint() {
    if (hintsShown >= currentTask.hints.length) return;
    childHintEl.textContent = currentTask.hints[hintsShown];
    childHintEl.classList.remove('hidden');
    hintsShown++;
    hintButton.disabled = hintsShown >= currentTask.hints.length;
    CubeLogger.logEvent('hint_shown', {
      researchId: researchIdInput.value || null,
      taskId: currentTask.id,
      hintIndex: hintsShown - 1,
      hintText: childHintEl.textContent
    });
  }

  function goToNextTask() {
    CubeLogger.logEvent('task_advanced', { researchId: researchIdInput.value || null, fromTaskId: currentTask.id });
    loadTask(taskIndex + 1);
  }

  function startBreak() {
    onBreak = true;
    breakButton.classList.add('hidden');
    resumeButton.classList.remove('hidden');
    CubeLogger.logEvent('break_started', { researchId: researchIdInput.value || null, taskId: currentTask.id });
  }

  function resumeFromBreak() {
    onBreak = false;
    breakButton.classList.remove('hidden');
    resumeButton.classList.add('hidden');
    zoneStabilizers.forEach(s => s.reset());
    CubeLogger.logEvent('break_resumed', { researchId: researchIdInput.value || null, taskId: currentTask.id });
  }

  function abortSession() {
    CubeLogger.logEvent('session_aborted', { researchId: researchIdInput.value || null, taskId: currentTask && currentTask.id });
    setResearchActive(false);
  }

  confirmButton.addEventListener('click', confirmPlacement);
  hintButton.addEventListener('click', showNextHint);
  nextTaskButton.addEventListener('click', goToNextTask);
  // Same two actions, available directly on the child-facing screen too —
  // see #researchSoloMode below for when these are actually shown.
  childConfirmButton.addEventListener('click', confirmPlacement);
  childNextButton.addEventListener('click', goToNextTask);

  function syncSoloModeVisibility() {
    childButtonsEl.classList.toggle('hidden', !soloModeInput.checked);
  }
  soloModeInput.addEventListener('change', syncSoloModeVisibility);
  syncSoloModeVisibility();
  breakButton.addEventListener('click', startBreak);
  resumeButton.addEventListener('click', resumeFromBreak);
  abortButton.addEventListener('click', abortSession);

  calibrateButton.addEventListener('click', () => {
    const boxes = lastReading && lastReading.length ? lastReading.flatMap(r => r.boxes || []) : [];
    if (!boxes.length) {
      calibrateOutput.textContent = '青いキューブが見つかりません。1個だけ盤面に置いてから押してください。';
      return;
    }
    const area = calibrateUnitArea(boxes);
    if (area) {
      unitArea = area;
      calibrateOutput.textContent = `登録しました（約 ${Math.round(area)} px²）`;
      zoneStabilizers.forEach(s => s.reset());
    }
  });

  // --- Mode activation --------------------------------------------------

  function setResearchActive(active) {
    if (researchModeActive === active) return;
    researchModeActive = active;
    document.querySelector('#stage').dataset.research = active ? 'on' : 'off';
    opResearchButton.classList.toggle('is-active', active);
    opResearchButton.setAttribute('aria-selected', String(active));
    if (active) {
      [opMultiplyButtonEl, opAddButtonEl, opSubtractButtonEl, opPracticeButtonEl].forEach(btn => {
        if (!btn) return;
        btn.classList.remove('is-active');
        btn.setAttribute('aria-selected', 'false');
      });
      onBreak = false;
      resumeButton.classList.add('hidden');
      breakButton.classList.remove('hidden');
      if (!currentTask) loadTask(0);
    }
  }
  opResearchButton.addEventListener('click', () => setResearchActive(true));
  [opMultiplyButtonEl, opAddButtonEl, opSubtractButtonEl, opPracticeButtonEl].forEach(btn => {
    if (btn) btn.addEventListener('click', () => setResearchActive(false));
  });

  // --- Main loop ----------------------------------------------------------

  function researchTick(timestamp) {
    requestAnimationFrame(researchTick);
    const running = !!cameraActive && researchModeActive;
    if (!running) {
      if (wasRunning) {
        zoneStabilizers.forEach(s => s.reset());
        stateOutputEl.textContent = '';
      }
      wasRunning = false;
      return;
    }
    if (!wasRunning) {
      wasRunning = true;
      researchSessionId = CubeLogger.startSession('research', detectionConfigSnapshot());
      CubeLogger.logEvent('session_started', {
        researchId: researchIdInput.value || null,
        taskSetVersion: 1
      });
      lastVideoTime = -1;
      if (!currentTask) loadTask(taskIndex);
    }
    if (!video.videoWidth) return;

    const scale = Math.min(1, 1100 / video.videoWidth);
    const w = Math.round(video.videoWidth * scale);
    const h = Math.round(video.videoHeight * scale);
    if (researchCanvas.width !== w || researchCanvas.height !== h) {
      researchCanvas.width = w;
      researchCanvas.height = h;
    }
    drawCameraFrame(researchCtx, w, h);

    // Device-fault check: a frame that never advances (local freeze, or a
    // dropped remote-camera.js call leaving the last frame on screen)
    // reads as a device fault rather than a quietly-stale "operating".
    let deviceFault = null;
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      lastVideoTimeAdvancedAt = timestamp;
    } else if (timestamp - lastVideoTimeAdvancedAt > VIDEO_STALL_MS) {
      deviceFault = '映像が更新されていません（カメラ停止または接続切断の可能性）';
    }

    if (onBreak) {
      drawZones(w, h);
      renderFacilitatorPanel('checkable', null);
      stateOutputEl.textContent = '休憩中';
      confirmButton.disabled = true;
      return;
    }

    if (timestamp - lastAnalysisTime >= ANALYSIS_INTERVAL_MS && !deviceFault) {
      lastAnalysisTime = timestamp;
      const imageData = researchCtx.getImageData(0, 0, w, h);
      const opts = baseDetectionOptions();
      if (heatmapEnabled()) heatmap.update(imageData, w, h, opts);
      lastReading = currentTask.zones.map((zone, i) => {
        const region = fracToRegion(zone.rect, w, h);
        const raw = detectBlueCubes(imageData, w, h, Object.assign({ region }, opts));
        zoneReadings[i] = zoneStabilizers[i].tick(timestamp, raw);
        return raw;
      });
    }

    const freshState = mergeState(!!deviceFault);
    // A placement result (met/unmet) only holds until something starts
    // moving again — rearranging the blocks after an "unmet" (or after a
    // "met" the facilitator hasn't advanced past yet) requires a fresh
    // 配置を確認, never an implicit carry-over of the old result.
    if (placementResult && freshState === 'operating') placementResult = null;
    const state = placementResult || freshState;
    renderFacilitatorPanel(state, deviceFault);
    renderChildPanel(deviceFault ? 'fault' : state);
    if (heatmapEnabled()) heatmap.draw(researchCtx, w, h);
    drawZones(w, h);

    if (deviceFault && !lastLoggedFault) {
      CubeLogger.logEvent('device_fault', {
        researchId: researchIdInput.value || null,
        taskId: currentTask.id,
        reason: deviceFault
      });
    }
    lastLoggedFault = !!deviceFault;
  }

  requestAnimationFrame(researchTick);

  // Read-only hooks for other pages that embed this app in an iframe (see
  // simulator.js) to follow which quest step is currently active, so e.g.
  // the virtual board's zone guides and "place the right answer" preset
  // can track whichever task the facilitator has actually navigated to,
  // instead of always assuming the first one.
  window.getCurrentResearchTask = () => currentTask;
  window.getResearchTaskIndex = () => taskIndex;
})();
