// Virtual-block simulator: draws placeable/draggable blue squares on a
// canvas, turns that canvas into a live MediaStream, and feeds it straight
// into the *real* app (loaded unmodified in the iframe) via its existing
// attachStream() — the exact same entry point a real getUserMedia camera
// stream uses. So every mode (×/+/−/🔢/🔬) in the iframe is the genuine
// feature, just fed a drawn "camera" instead of a real one — useful for
// trying the game out away from the physical cubes/camera.
(function () {
  const canvas = document.querySelector('#virtualBoard');
  const ctx = canvas.getContext('2d');
  const clearButton = document.querySelector('#clearButton');
  const zoneGuideToggle = document.querySelector('#zoneGuideToggle');
  const researchCorrectButton = document.querySelector('#researchCorrectButton');
  const presetButtons = document.querySelectorAll('button[data-count]');
  const iframe = document.querySelector('#appFrame');

  const CUBE_SIZE = 34; // px, roughly square — real cubes read as near-square from overhead
  let cubes = []; // { x, y } centers, in canvas pixel space
  let dragIndex = -1;
  let dragOffset = { x: 0, y: 0 };
  let didDrag = false;

  function draw() {
    ctx.fillStyle = '#d9d9d9';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (zoneGuideToggle.checked && typeof TASK_DEFINITIONS !== 'undefined' && TASK_DEFINITIONS[0]) {
      ctx.strokeStyle = 'rgba(0,0,0,.28)';
      ctx.setLineDash([7, 6]);
      ctx.lineWidth = 2;
      TASK_DEFINITIONS[0].zones.forEach(zone => {
        const r = zone.rect;
        ctx.strokeRect(r.left * canvas.width, r.top * canvas.height, r.width * canvas.width, r.height * canvas.height);
      });
      ctx.setLineDash([]);
    }

    ctx.fillStyle = '#1050d8';
    cubes.forEach(c => {
      ctx.fillRect(c.x - CUBE_SIZE / 2, c.y - CUBE_SIZE / 2, CUBE_SIZE, CUBE_SIZE);
    });
  }

  function hitTest(x, y) {
    for (let i = cubes.length - 1; i >= 0; i--) {
      const c = cubes[i];
      if (Math.abs(x - c.x) <= CUBE_SIZE / 2 && Math.abs(y - c.y) <= CUBE_SIZE / 2) return i;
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
    if (dragIndex >= 0) dragOffset = { x: x - cubes[dragIndex].x, y: y - cubes[dragIndex].y };
  });
  canvas.addEventListener('pointermove', e => {
    if (dragIndex < 0) return;
    const { x, y } = pointerPos(e);
    cubes[dragIndex].x = x - dragOffset.x;
    cubes[dragIndex].y = y - dragOffset.y;
    didDrag = true;
    draw();
  });
  window.addEventListener('pointerup', e => {
    if (dragIndex >= 0) {
      if (!didDrag) cubes.splice(dragIndex, 1); // a plain click on an existing cube removes it
    } else {
      const rect = canvas.getBoundingClientRect();
      if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
        const { x, y } = pointerPos(e);
        cubes.push({ x, y });
      }
    }
    dragIndex = -1;
    draw();
  });

  clearButton.addEventListener('click', () => { cubes = []; draw(); });
  zoneGuideToggle.addEventListener('change', draw);

  // Scatters N cubes with a minimum center-to-center spacing so they read
  // as separated, not touching — good for exercising the plain "place N
  // cubes" practice mode without accidentally testing the touching-cube
  // path instead.
  function scatter(count) {
    cubes = [];
    const minGap = CUBE_SIZE * 1.6;
    const margin = CUBE_SIZE;
    let attempts = 0;
    while (cubes.length < count && attempts < count * 200) {
      attempts++;
      const candidate = {
        x: margin + Math.random() * (canvas.width - margin * 2),
        y: margin + Math.random() * (canvas.height - margin * 2)
      };
      if (cubes.every(c => Math.hypot(c.x - candidate.x, c.y - candidate.y) >= minGap)) {
        cubes.push(candidate);
      }
    }
    draw();
  }

  presetButtons.forEach(btn => {
    btn.addEventListener('click', () => scatter(Number(btn.dataset.count)));
  });

  // One-click setup matching task-definitions.js's own worked example
  // ("3こずつのまとまりを4つ"): 3 well-separated cubes centered in each zone.
  researchCorrectButton.addEventListener('click', () => {
    cubes = [];
    const task = typeof TASK_DEFINITIONS !== 'undefined' ? TASK_DEFINITIONS[0] : null;
    if (!task) return;
    task.zones.forEach(zone => {
      const r = zone.rect;
      const zx = r.left * canvas.width, zy = r.top * canvas.height;
      const zw = r.width * canvas.width, zh = r.height * canvas.height;
      // Spaced well clear of the dilate/bridge gap used by blue-detect.js
      // (a too-tight gap is exactly the "touching cubes" case, which is a
      // different, deliberate thing to go test on the manual board).
      [0.15, 0.5, 0.85].forEach(f => {
        cubes.push({ x: zx + f * zw, y: zy + zh / 2 });
      });
    });
    draw();
  });

  draw();

  // Keep the stream "live" even when nothing is being dragged — some of
  // the real app's own logic (e.g. research mode's camera-fault check)
  // watches for the video frame to keep advancing.
  setInterval(draw, 200);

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
