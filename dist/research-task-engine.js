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
  const nextStepButton = document.querySelector('#researchNextStepButton');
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
  let stepIndex = 0;
  let currentStep = null;
  let contextZones = []; // the latest 'place' step's zones — still drawn (faintly) during an 'answer' step
  // Answer-card judging (only used during 'answer' steps)
  // Frame-rate independent: the same numeric reading must persist for
  // ANSWER_STABLE_MS (a brief dropout up to ANSWER_DROPOUT_MS is forgiven).
  let answerHold = { sig: null, since: 0, lastSeen: 0 };
  const ANSWER_STABLE_MS = 1200;
  const ANSWER_DROPOUT_MS = 900;
  let answerReading = { sig: '', value: null }; // what's currently on the board in the answer zone
  let answerStatusText = '';
  let answerWrong = false; // a stable, readable card that isn't the expected answer
  let answerCards = []; // last frame's detected answer cards [{card:{x,y,w,h}, top:{value}}]
  let lastAnswerJudged = null;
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

  function activeZones() {
    return currentStep && currentStep.kind === 'place' ? currentStep.zones : [];
  }

  function loadTask(index) {
    taskIndex = ((index % TASK_DEFINITIONS.length) + TASK_DEFINITIONS.length) % TASK_DEFINITIONS.length;
    currentTask = TASK_DEFINITIONS[taskIndex];
    contextZones = [];
    CubeLogger.logEvent('task_shown', {
      researchId: researchIdInput.value || null,
      taskId: currentTask.id,
      taskVersion: currentTask.version,
      taskType: currentTask.type,
      stepCount: currentTask.steps.length
    });
    loadStep(0);
  }

  function loadStep(index) {
    stepIndex = index;
    currentStep = currentTask.steps[stepIndex];
    if (currentStep.kind === 'place') {
      contextZones = currentStep.zones;
      zoneStabilizers = currentStep.zones.map(() => createCubeStabilizer({ windowMs: 1000, holdMs: 1200, ratio: 0.7 }));
      zoneReadings = currentStep.zones.map(() => ({ displayState: 'none', count: 0, reason: null, liveConfirmed: false }));
    } else {
      zoneStabilizers = [];
      zoneReadings = [];
      answerHold = { sig: null, since: 0, lastSeen: 0 };
      answerReading = { sig: '', value: null };
      answerStatusText = 'すうじカードを おいてね';
    }
    hintsShown = 0;
    placementResult = null;
    lastAnswerJudged = null;
    childInstructionEl.textContent = currentStep.instruction;
    childHintEl.textContent = '';
    childHintEl.classList.add('hidden');
    childResultEl.textContent = '';
    childResultEl.classList.add('hidden');
    const isPlace = currentStep.kind === 'place';
    // 'できた' is always available (detection is only a bonus, never a gate).
    childConfirmButton.classList.remove('hidden');
    childConfirmButton.disabled = false;
    childNextButton.classList.add('hidden');
    nextStepButton.disabled = true;
    nextStepButton.textContent = stepIndex + 1 >= currentTask.steps.length ? '次のクエストへ' : '次のステップへ';
    answerWrong = false;
    answerCards = [];
    taskInfoEl.textContent = `課題: ${currentTask.id} (v${currentTask.version} / ${currentTask.type})\nステップ: ${stepIndex + 1}/${currentTask.steps.length} (${currentStep.kind})`;
    const questText = `クエスト ${taskIndex + 1}/${TASK_DEFINITIONS.length}`;
    const stepText = currentTask.steps.length > 1 ? `　ステップ ${stepIndex + 1}/${currentTask.steps.length}` : '';
    questProgressEl.textContent = questText + stepText;
    childQuestProgressEl.textContent = questText + stepText;
    hintButton.disabled = hintsShown >= (currentStep.hints || []).length;
    CubeLogger.logEvent('step_shown', {
      researchId: researchIdInput.value || null,
      taskId: currentTask.id,
      taskVersion: currentTask.version,
      taskType: currentTask.type,
      stepIndex,
      stepKind: currentStep.kind,
      instructionText: currentStep.instruction,
      zoneTargets: isPlace ? currentStep.zones.map(z => z.target) : null,
      expectedAnswer: isPlace ? null : currentStep.expected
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
    if (currentStep.kind === 'place') {
      zoneStatusEl.textContent = currentStep.zones.map((zone, i) => {
        const z = zoneReadings[i];
        const label = z.displayState === 'confirmed' ? `${z.count}個`
          : z.displayState === 'none' ? '0個'
          : z.displayState === 'moving' ? '変化中'
          : z.displayState === 'indeterminate' ? `判定不能(${z.reason || ''})`
          : '-';
        return `${zone.id}: ${label}`;
      }).join('\n') + (deviceFaultReason ? `\n⚠️ ${deviceFaultReason}` : '');
    } else {
      zoneStatusEl.textContent = `こたえカード: ${answerReading.sig === '' ? '(なし)' : answerReading.sig === '?' ? '読取中' : answerReading.sig}` +
        `\n正解: ${currentStep.expected}` + (deviceFaultReason ? `\n⚠️ ${deviceFaultReason}` : '');
    }
    const canConfirm = !onBreak && placementResult !== 'met';
    confirmButton.disabled = !canConfirm;
    // Only touches .disabled, never .hidden — which button is actually
    // SHOWN (配置を確認 vs つぎへ) is decided once, in confirmStep()/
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
    if (currentStep.kind === 'answer') {
      childStatusEl.textContent = state === 'devfault' ? 'すこし まってね' : answerStatusText;
      return;
    }
    switch (state) {
      case 'operating': childStatusEl.textContent = 'ブロックを おいてね'; break;
      case 'checkable':
      case 'fault': childStatusEl.textContent = 'おいたら 「できた」を おしてね'; break;
      case 'devfault': childStatusEl.textContent = 'すこし まってね'; break;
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

  // During an 'answer' step the blocks are already down: keep showing where
  // they go (faintly, with what each area holds) and highlight the one new
  // thing to do — the "こたえ" area for the digit card.
  function drawAnswerStep(width, height) {
    researchCtx.lineWidth = Math.max(3, width / 260);
    const fontPx = Math.max(14, width / 54);
    researchCtx.setLineDash([6, 8]);
    researchCtx.strokeStyle = 'rgba(255,255,255,.45)';
    contextZones.forEach(zone => {
      const r = fracToRegion(zone.rect, width, height);
      researchCtx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      drawPill(`${zone.label || ''} ${zone.target}こ`.trim(), r.x0 + fontPx * 0.4, r.y0 + fontPx * 0.4, fontPx * 0.9, 'rgba(17,24,20,.6)', '#fff');
    });
    const zone = currentStep.zone;
    const r = fracToRegion(zone.rect, width, height);
    const met = placementResult === 'met';
    researchCtx.strokeStyle = met ? '#00e278' : answerWrong ? '#ff6b6b' : '#ffb020';
    researchCtx.setLineDash(met ? [] : [12, 8]);
    researchCtx.lineWidth = Math.max(4, width / 220);
    researchCtx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    researchCtx.setLineDash([]);
    drawPill(`${zone.label || 'こたえ'} ここに すうじカード`, r.x0 + fontPx * 0.4, r.y0 + fontPx * 0.4, fontPx, 'rgba(17,24,20,.88)', '#fff');
    // What the camera currently reads in the answer area (never the right answer).
    const shown = answerReading.value !== null ? `カード ${answerReading.sig}` : 'カードを おいてね';
    drawPill(shown, r.x0 + fontPx * 0.4, r.y1 - fontPx * 2.1, fontPx * 0.9,
      met ? '#00c46a' : answerWrong ? '#ff6b6b' : 'rgba(255,255,255,.88)', met || answerWrong ? '#fff' : '#16281f');
    researchCtx.lineWidth = Math.max(2, width / 400);
    researchCtx.strokeStyle = '#00e278';
    answerCards.forEach(({ card }) => researchCtx.strokeRect(card.x, card.y, card.w, card.h));
  }

  function drawZones(width, height) {
    if (currentStep.kind === 'answer') { drawAnswerStep(width, height); return; }
    researchCtx.lineWidth = Math.max(3, width / 260);
    const fontPx = Math.max(14, width / 54);
    currentStep.zones.forEach((zone, i) => {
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

  // Judges the digit card(s) in the answer zone. Unlike block placement this
  // is automatic (nobody presses 確認): once the reading has been stable for
  // ~2s it's either right (step done) or wrong ("もういちど", never the answer).
  function judgeAnswer(timestamp, results) {
    answerCards = results;
    const sig = cardSequenceOf(results);
    answerReading = { sig, value: /^\d+$/.test(sig) ? Number(sig) : null };
    if (answerReading.value !== null) {
      if (answerHold.sig !== sig) answerHold = { sig, since: timestamp, lastSeen: timestamp };
      else answerHold.lastSeen = timestamp;
    } else if (answerHold.sig !== null && timestamp - answerHold.lastSeen > ANSWER_DROPOUT_MS) {
      answerHold = { sig: null, since: 0, lastSeen: 0 };
    }
    if (placementResult === 'met') return;
    const stableValue = answerHold.sig !== null && timestamp - answerHold.since >= ANSWER_STABLE_MS
      ? Number(answerHold.sig) : null;
    answerWrong = stableValue !== null && stableValue !== currentStep.expected;
    if (stableValue !== null && stableValue !== lastAnswerJudged) {
      lastAnswerJudged = stableValue;
      CubeLogger.logEvent('answer_checked', {
        researchId: researchIdInput.value || null,
        taskId: currentTask.id,
        stepIndex,
        read: stableValue,
        expected: currentStep.expected,
        result: stableValue === currentStep.expected ? 'met' : 'unmet'
      });
    }
    if (stableValue !== null && stableValue === currentStep.expected) {
      placementResult = 'met';
      answerWrong = false;
      answerStatusText = '';
      showStepDone(currentStep.resultText(stableValue, currentTask));
    } else if (answerWrong) {
      answerStatusText = 'もういちど かんがえてみよう';
    } else if (sig === '') {
      answerStatusText = 'すうじカードを おいてね';
    } else if (sig === '?') {
      answerStatusText = 'カードを よみとっています…';
    } else {
      answerStatusText = 'かくにん しています…';
    }
  }

  // --- Facilitator actions ---------------------------------------------

  // 「できた」(child) / 配置を確認 (facilitator) always counts the step as
  // done, whatever the camera currently reads. Detection can be wrong or fail
  // outright (glare, touching cubes, a card it can't decode), and a child
  // must never be stuck on a step because of that — so pressing the button
  // means "the blocks (or card) are as asked", and the result sentence is
  // built from the quest's own targets. The camera's reading is still
  // logged next to the target, with `matchedDetection`, so the research
  // data can tell a verified step from a button-only one.
  function confirmStep() {
    if (onBreak || placementResult === 'met') return;
    placementResult = 'met';
    if (currentStep.kind === 'place') {
      const zones = currentStep.zones;
      const detected = zoneReadings.map(z => (z.displayState === 'confirmed' ? z.count : null));
      const targets = zones.map(z => z.target);
      CubeLogger.logEvent('placement_checked', {
        researchId: researchIdInput.value || null,
        taskId: currentTask.id,
        stepIndex,
        counts: detected,
        targets,
        matchedDetection: detected.every((c, i) => c === targets[i]),
        result: 'met',
        manual: true
      });
      showStepDone(currentStep.resultText(targets, currentTask));
    } else {
      CubeLogger.logEvent('answer_checked', {
        researchId: researchIdInput.value || null,
        taskId: currentTask.id,
        stepIndex,
        read: answerReading.value,
        expected: currentStep.expected,
        matchedDetection: answerReading.value === currentStep.expected,
        result: 'met',
        manual: true
      });
      answerWrong = false;
      showStepDone(currentStep.resultText(currentStep.expected, currentTask));
    }
  }

  // A step is finished: show its result sentence and offer the way forward
  // (next step of this quest, or — after the last step — the next quest).
  function showStepDone(text) {
    const last = stepIndex + 1 >= currentTask.steps.length;
    childResultEl.textContent = text;
    childResultEl.classList.remove('hidden');
    childConfirmButton.classList.add('hidden');
    childNextButton.textContent = last ? 'つぎのクエストへ' : 'つぎへ';
    childNextButton.classList.remove('hidden');
    nextStepButton.textContent = last ? '次のクエストへ' : '次のステップへ';
    nextStepButton.disabled = false;
    if (typeof playCorrectChime === 'function') { try { playCorrectChime(); } catch (e) {} }
  }

  function advance() {
    if (stepIndex + 1 < currentTask.steps.length) {
      CubeLogger.logEvent('step_advanced', { researchId: researchIdInput.value || null, taskId: currentTask.id, fromStepIndex: stepIndex });
      loadStep(stepIndex + 1);
    } else {
      goToNextTask();
    }
  }

  function showNextHint() {
    const hints = currentStep.hints || [];
    if (hintsShown >= hints.length) return;
    childHintEl.textContent = hints[hintsShown];
    childHintEl.classList.remove('hidden');
    hintsShown++;
    hintButton.disabled = hintsShown >= hints.length;
    CubeLogger.logEvent('hint_shown', {
      researchId: researchIdInput.value || null,
      taskId: currentTask.id,
      stepIndex,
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

  confirmButton.addEventListener('click', confirmStep);
  hintButton.addEventListener('click', showNextHint);
  nextTaskButton.addEventListener('click', goToNextTask);
  // Same two actions, available directly on the child-facing screen too —
  // see #researchSoloMode below for when these are actually shown.
  childConfirmButton.addEventListener('click', confirmStep);
  childNextButton.addEventListener('click', advance);
  nextStepButton.addEventListener('click', advance);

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
      if (currentStep.kind === 'place') {
        lastReading = currentStep.zones.map((zone, i) => {
          const region = fracToRegion(zone.rect, w, h);
          const raw = detectBlueCubes(imageData, w, h, Object.assign({ region }, opts));
          zoneReadings[i] = zoneStabilizers[i].tick(timestamp, raw);
          return raw;
        });
      } else {
        // Digit cards: same detector/decoder as the ×/+/− tabs, but scanning
        // only the "こたえ" zone and cropping glyphs from THIS canvas (it's
        // still the clean camera frame here — overlays are drawn afterwards).
        const rg = fracToRegion(currentStep.zone.rect, w, h);
        const roi = { x: rg.x0, y: rg.y0, w: rg.x1 - rg.x0, h: rg.y1 - rg.y0 };
        const results = recognizeAnswerCards(imageData, roi, Number(cardContrastInput.value), Number(controls.strength.value), researchCanvas);
        judgeAnswer(timestamp, results);
      }
    }

    let state;
    if (currentStep.kind === 'place') {
      const freshState = mergeState(!!deviceFault);
      // 'met' is sticky now: once 「できた」 is pressed the step is done and
      // the next-step button is showing, whatever the blocks do afterwards.
      state = placementResult || freshState;
    } else {
      state = deviceFault ? 'fault'
        : placementResult === 'met' ? 'met'
        : answerWrong ? 'unmet'
        : 'operating';
    }
    renderFacilitatorPanel(state, deviceFault);
    renderChildPanel(deviceFault ? 'devfault' : state);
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
  // Read-only view for simulator.js: the *current step* in the old
  // single-step shape (zones to fill, plus the answer card if this is an
  // answer step), so its "正解配置" preset keeps working step by step.
  window.getCurrentResearchTask = () => currentTask && currentStep && ({
    id: currentTask.id,
    stepIndex,
    stepKind: currentStep.kind,
    instructionText: currentStep.instruction.replace(/\n/g, ' '),
    zones: currentStep.kind === 'place' ? currentStep.zones : contextZones,
    answer: currentStep.kind === 'answer' ? { value: currentStep.expected, rect: currentStep.zone.rect } : null
  });
  window.getResearchTaskIndex = () => taskIndex;
})();
