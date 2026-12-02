// Local-only event logging for later research analysis — section 7 of the
// spec. Nothing here ever leaves the device: events live in memory (and a
// bounded buffer in localStorage, so a session survives a reload) and are
// only ever turned into a file via a local download the person triggers
// themselves. No images/video are recorded, by design — only detection
// states, counts, and timings, so a recognition failure can be told apart
// from a child's wrong answer after the fact.
const CubeLogger = (function () {
  const PARTICIPANT_KEY = 'bb_participant_id';
  const BUFFER_KEY = 'bb_events_buffer';
  const APP_VERSION = 'blue-practice-2026-12-02';

  function readOrCreateParticipantId() {
    try {
      let id = localStorage.getItem(PARTICIPANT_KEY);
      if (!id) {
        id = 'p_' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(PARTICIPANT_KEY, id);
      }
      return id;
    } catch (e) {
      // localStorage unavailable (private mode, etc.) — fall back to a
      // session-only id rather than failing logging entirely.
      return 'p_' + Math.random().toString(36).slice(2, 10);
    }
  }

  const participantId = readOrCreateParticipantId();
  let sessionId = null;
  let events = [];
  let detectionConfigSnapshot = null;

  function persistBuffer() {
    try {
      localStorage.setItem(BUFFER_KEY, JSON.stringify(events.slice(-2000)));
    } catch (e) {
      // Quota exceeded or unavailable — in-memory log still works for
      // this session's export, which is the primary path.
    }
  }

  function logEvent(type, data) {
    const event = Object.assign(
      { t: Date.now(), type, participantId, sessionId, appVersion: APP_VERSION },
      data || {}
    );
    events.push(event);
    persistBuffer();
    return event;
  }

  function startSession(presentationMode, config) {
    sessionId = 's_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    detectionConfigSnapshot = config || null;
    logEvent('camera_start', { presentationMode, config: detectionConfigSnapshot });
    return sessionId;
  }

  function endSession() {
    logEvent('camera_stop', {});
    sessionId = null;
  }

  function triggerDownload(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportJSON() {
    triggerDownload(
      `blockblock-log-${Date.now()}.json`,
      JSON.stringify(events, null, 2),
      'application/json'
    );
  }

  function csvCell(value) {
    if (value === undefined || value === null) return '';
    const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return '"' + str.replace(/"/g, '""') + '"';
  }

  function exportCSV() {
    const keySet = new Set();
    events.forEach(e => Object.keys(e).forEach(k => keySet.add(k)));
    const keys = Array.from(keySet);
    const rows = [keys.join(',')].concat(
      events.map(e => keys.map(k => csvCell(e[k])).join(','))
    );
    triggerDownload(`blockblock-log-${Date.now()}.csv`, rows.join('\n'), 'text/csv');
  }

  return {
    participantId,
    startSession,
    endSession,
    logEvent,
    exportJSON,
    exportCSV,
    getEvents: () => events.slice()
  };
})();
