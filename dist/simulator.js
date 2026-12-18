// Virtual-block simulator: draws placeable/draggable virtual "blocks" on a
// canvas, turns that canvas into a live MediaStream, and feeds it straight
// into the *real* app (loaded unmodified in the iframe) via its existing
// attachStream() — the exact same entry point a real getUserMedia camera
// stream uses. So every mode (×/+/−/🔢/🔬) in the iframe is the genuine
// feature, just fed a drawn "camera" instead of a real one — useful for
// trying the game out away from the physical cubes/camera.
//
// Three placeable object types, matching what each tab's own detector
// actually looks for (see app.js's redPixel/detectAnswerCards and
// blue-detect.js's bluePixel):
//   'blue'  — a plain blue square: what 🔢練習/🔬研究モード count.
//   'red'   — a plain red square: what ×/+/− count as a counting block.
//   'digit' — a red square with a black "sticker" showing a digit: the
//             ×/+/− answer input. Draws the exact same digit SVGs
//             (dist/digits/digit-0..9.svg) the real decoder's own
//             templates are built from, rather than a system font — a
//             bold system-font "9" scored as low-confidence "8" against
//             the real templates in testing; the actual glyph shape
//             matches cleanly.
(function () {
  const canvas = document.querySelector('#virtualBoard');
  const ctx = canvas.getContext('2d');
  const clearButton = document.querySelector('#clearButton');
  const zoneGuideToggle = document.querySelector('#zoneGuideToggle');
  const addSubZoneGuideToggle = document.querySelector('#addSubZoneGuideToggle');
  const researchCorrectButton = document.querySelector('#researchCorrectButton');
  const presetButtons = document.querySelectorAll('button[data-count]');
  const typeButtons = document.querySelectorAll('#objectTypeRow button[data-type]');
  const digitPicker = document.querySelector('#digitPicker');
  const digitButtons = document.querySelectorAll('#digitPicker button[data-digit]');
  const iframe = document.querySelector('#appFrame');

  const BLUE_SIZE = 34;
  const RED_SIZE = 34;
  const DIGIT_SIZE = 46; // bigger: needs room for a legible sticker + digit

  // Mirrors app.js's own COUNT_ZONE_LEFT/RIGHT/ANSWER_ZONE_ADDSUB and
  // SUBTRACT_PILE_ZONE/TAKEN_ZONE/ANSWER_ZONE (app.js:505-507, 1742-1744).
  // Duplicated here only as a visual placement guide — app.js's own copies
  // are what the real app actually uses, and are the source of truth if
  // these two ever drift apart.
  const ADD_ZONES = [
    { left: .03, top: .16, width: .27, height: .52, label: '+ 左' },
    { left: .365, top: .16, width: .27, height: .52, label: '+ 右' },
    { left: .70, top: .16, width: .27, height: .52, label: '+ こたえ' }
  ];
  const SUBTRACT_ZONES = [
    { left: .03, top: .16, width: .30, height: .55, label: '− 山' },
    { left: .38, top: .16, width: .24, height: .55, label: '− 取った分' },
    { left: .67, top: .16, width: .30, height: .55, label: '− こたえ' }
  ];

  let selectedType = 'blue';
  let selectedDigit = 0;
  let objects = []; // { x, y, type: 'blue'|'red'|'digit', digit? }
  let dragIndex = -1;
  let dragOffset = { x: 0, y: 0 };
  let didDrag = false;

  function sizeOf(type) {
    return type === 'digit' ? DIGIT_SIZE : type === 'red' ? RED_SIZE : BLUE_SIZE;
  }

  // The real digit SVGs are white glyph paths on a transparent background
  // (dist/digits/digit-N.svg), meant to be drawn white-on-black — exactly
  // matching digit-model.js's own renderDigitFromImage(). Loaded once;
  // each one triggers a redraw as it arrives so already-placed digit
  // blocks pick up the real glyph instead of staying on the font fallback.
  const digitImages = {};
  for (let d = 0; d <= 9; d++) {
    const img = new Image();
    img.onload = () => { digitImages[d] = img; draw(); };
    img.src = `./digits/digit-${d}.svg`;
  }

  // Follows whichever quest step the facilitator has actually navigated
  // to inside the iframe (research-task-engine.js exposes this read-only
  // hook), falling back to the quest's first step if research mode was
  // never opened yet or the iframe isn't ready. This is what lets the
  // zone guide and the "正解配置" preset stay useful past task 1 of 5.
  function getActiveQuestTask() {
    try {
      const win = iframe.contentWindow;
      if (win && typeof win.getCurrentResearchTask === 'function') {
        const t = win.getCurrentResearchTask();
        if (t) return t;
      }
    } catch (e) { /* cross-origin would throw; this iframe is same-origin */ }
    if (typeof TASK_DEFINITIONS === 'undefined') return null;
    const first = TASK_DEFINITIONS[0].steps[0];
    return { zones: first.zones, instructionText: first.instruction, answer: null };
  }

  function drawZoneGuides(zones, color) {
    ctx.strokeStyle = color;
    ctx.setLineDash([7, 6]);
    ctx.lineWidth = 2;
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = color;
    zones.forEach(r => {
      const x = r.left * canvas.width, y = r.top * canvas.height;
      const w = r.width * canvas.width, h = r.height * canvas.height;
      ctx.strokeRect(x, y, w, h);
      if (r.label) ctx.fillText(r.label, x + 4, y - 4 < 10 ? y + 14 : y - 4);
    });
    ctx.setLineDash([]);
  }

  function drawObject(obj) {
    const size = sizeOf(obj.type);
    const x0 = obj.x - size / 2, y0 = obj.y - size / 2;
    if (obj.type === 'blue') {
      ctx.fillStyle = '#1050d8';
      ctx.fillRect(x0, y0, size, size);
      return;
    }
    // red and digit both start as a plain red cube face.
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(x0, y0, size, size);
    if (obj.type === 'digit') {
      const stickerSize = size * 0.62;
      const sx = obj.x - stickerSize / 2, sy = obj.y - stickerSize / 2;
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(sx, sy, stickerSize, stickerSize);
      const img = digitImages[obj.digit];
      if (img) {
        const targetHeight = stickerSize * 0.78;
        const scale = targetHeight / img.height;
        const dw = img.width * scale, dh = img.height * scale;
        ctx.drawImage(img, obj.x - dw / 2, obj.y - dh / 2, dw, dh);
      } else {
        // Font fallback while the SVGs are still loading.
        ctx.fillStyle = '#fff';
        ctx.font = `800 ${Math.round(stickerSize * 0.82)}px 'Arial Black', system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(obj.digit), obj.x, obj.y + stickerSize * 0.03);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    } else if (obj.type === 'red') {
      // app.js's own "黄色いマーカー（テープ）を使う" setting is ON by
      // default (index.html's #useMarkers checkbox) — with it on,
      // detectMarkedBlocks() looks for this yellow center dot specifically
      // (surrounded by red), not just a plain red blob. Drawing it keeps a
      // red object working whether that setting is on or off.
      const markerSize = size * 0.34;
      ctx.fillStyle = '#ffdc3c';
      ctx.fillRect(obj.x - markerSize / 2, obj.y - markerSize / 2, markerSize, markerSize);
    }
  }

  function draw() {
    ctx.fillStyle = '#d9d9d9';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (zoneGuideToggle.checked) {
      const activeTask = getActiveQuestTask();
      if (activeTask) {
        drawZoneGuides(
          activeTask.zones.map(z => Object.assign({}, z.rect, { label: `${z.id}: ${z.target}こ` })),
          'rgba(0,0,0,.32)'
        );
        if (activeTask.answer) {
          drawZoneGuides([Object.assign({}, activeTask.answer.rect, { label: `こたえ: ${activeTask.answer.value}` })], 'rgba(200,120,0,.6)');
        }
      }
    }
    if (addSubZoneGuideToggle.checked) {
      drawZoneGuides(ADD_ZONES, 'rgba(180,60,0,.55)');
      drawZoneGuides(SUBTRACT_ZONES, 'rgba(100,40,160,.5)');
    }

    objects.forEach(drawObject);
  }

  function hitTest(x, y) {
    for (let i = objects.length - 1; i >= 0; i--) {
      const o = objects[i];
      const half = sizeOf(o.type) / 2;
      if (Math.abs(x - o.x) <= half && Math.abs(y - o.y) <= half) return i;
    }
    return -1;
  }

  function pointerPos(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width, scaleY = canvas.height / rect.height;
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
  }

  canvas.addEventListener('pointerdown', e => {
    const { x, y } = pointerPos(e);
    dragIndex = hitTest(x, y);
    didDrag = false;
    if (dragIndex >= 0) dragOffset = { x: x - objects[dragIndex].x, y: y - objects[dragIndex].y };
  });
  canvas.addEventListener('pointermove', e => {
    if (dragIndex < 0) return;
    const { x, y } = pointerPos(e);
    objects[dragIndex].x = x - dragOffset.x;
    objects[dragIndex].y = y - dragOffset.y;
    didDrag = true;
    draw();
  });
  window.addEventListener('pointerup', e => {
    if (dragIndex >= 0) {
      if (!didDrag) objects.splice(dragIndex, 1); // a plain click on an existing object removes it
    } else {
      const rect = canvas.getBoundingClientRect();
      if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
        const { x, y } = pointerPos(e);
        const obj = { x, y, type: selectedType };
        if (selectedType === 'digit') obj.digit = selectedDigit;
        objects.push(obj);
      }
    }
    dragIndex = -1;
    draw();
  });

  clearButton.addEventListener('click', () => { objects = []; draw(); });
  zoneGuideToggle.addEventListener('change', draw);
  addSubZoneGuideToggle.addEventListener('change', draw);

  typeButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      selectedType = btn.dataset.type;
      typeButtons.forEach(b => b.classList.toggle('is-active', b === btn));
      digitPicker.classList.toggle('show', selectedType === 'digit');
    });
  });
  digitButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      selectedDigit = Number(btn.dataset.digit);
      digitButtons.forEach(b => b.classList.toggle('is-active', b === btn));
    });
  });

  // Scatters N well-separated blue cubes — good for exercising the plain
  // "place N cubes" practice mode without accidentally testing the
  // touching-cube path instead.
  function scatterBlue(count) {
    objects = [];
    const minGap = BLUE_SIZE * 1.6;
    const margin = BLUE_SIZE;
    let attempts = 0;
    while (objects.length < count && attempts < count * 200) {
      attempts++;
      const candidate = {
        x: margin + Math.random() * (canvas.width - margin * 2),
        y: margin + Math.random() * (canvas.height - margin * 2)
      };
      if (objects.every(o => Math.hypot(o.x - candidate.x, o.y - candidate.y) >= minGap)) {
        objects.push({ x: candidate.x, y: candidate.y, type: 'blue' });
      }
    }
    draw();
  }

  presetButtons.forEach(btn => {
    btn.addEventListener('click', () => scatterBlue(Number(btn.dataset.count)));
  });

  // One-click setup for *whichever quest step is currently active* in the
  // iframe (see getActiveQuestTask): places each zone's own `target` count
  // of well-separated blue cubes, spread across the zone width so added
  // cubes never sit closer than blue-detect.js's dilate/bridge gap (a
  // too-tight gap is exactly the "touching cubes" case — a different,
  // deliberate thing to go test by hand instead).
  function fillZoneWithCubes(zoneRect, count) {
    const zx = zoneRect.left * canvas.width, zy = zoneRect.top * canvas.height;
    const zw = zoneRect.width * canvas.width, zh = zoneRect.height * canvas.height;
    // A grid (not one row) so larger counts like 5 or 6 stay well apart
    // even in a narrow zone — never accidentally testing the touching path.
    const cols = Math.min(count, Math.max(1, Math.floor(zw / (BLUE_SIZE * 2.2))));
    const rows = Math.ceil(count / cols);
    for (let i = 0; i < count; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      const inRow = Math.min(cols, count - r * cols);
      const x = zx + zw * (c + 1) / (inRow + 1);
      const y = zy + zh * (r + 1) / (rows + 1);
      objects.push({ x, y, type: 'blue' });
    }
  }
  researchCorrectButton.addEventListener('click', () => {
    const task = getActiveQuestTask();
    if (!task) return;
    objects = [];
    task.zones.forEach(zone => fillZoneWithCubes(zone.rect, zone.target));
    // Answer step: the right answer's digit card(s), one per digit, side by
    // side in the middle of the answer zone.
    if (task.answer) {
      const digits = String(task.answer.value).split('');
      const r = task.answer.rect;
      const cx = (r.left + r.width / 2) * canvas.width, cy = (r.top + r.height / 2) * canvas.height;
      digits.forEach((d, i) => {
        objects.push({ x: cx + (i - (digits.length - 1) / 2) * DIGIT_SIZE * 1.15, y: cy, type: 'digit', digit: Number(d) });
      });
    }
    draw();
  });
  function updateResearchButtonLabel() {
    const task = getActiveQuestTask();
    researchCorrectButton.textContent = task
      ? `いまのクエストの正解配置（${task.instructionText}）`
      : '研究課題の正解配置';
  }

  draw();
  updateResearchButtonLabel();

  // Keep the stream "live" even when nothing is being dragged — some of
  // the real app's own logic (e.g. research mode's camera-fault check)
  // watches for the video frame to keep advancing. Also keeps the zone
  // guide and preset button following the facilitator's current quest step.
  setInterval(() => { draw(); updateResearchButtonLabel(); }, 200);

  const stream = canvas.captureStream(15);
  function attachToIframe() {
    const win = iframe.contentWindow;
    const tryAttach = () => {
      if (typeof win.attachStream === 'function') {
        win.attachStream(stream);
      } else {
        setTimeout(tryAttach, 150); // app.js's own scripts may still be parsing
      }
    };
    tryAttach();
  }
  // The iframe can finish loading (and fire its own 'load' event) before
  // this script even reaches this line — a fast/cached load easily beats
  // a <script> tag placed after the <iframe> in the markup, in which case
  // addEventListener('load', ...) alone would silently miss the event
  // forever, leaving the real app stuck on "start the camera". Checking
  // readyState covers that race; the listener still covers the normal
  // case where the iframe hasn't finished yet.
  try {
    if (iframe.contentDocument && iframe.contentDocument.readyState === 'complete') {
      attachToIframe();
    } else {
      iframe.addEventListener('load', attachToIframe);
    }
  } catch (e) {
    // Cross-origin access would throw here, but this iframe is always
    // same-origin (same site) — falling back to the load listener is
    // still safe if that assumption is ever wrong.
    iframe.addEventListener('load', attachToIframe);
  }
})();
