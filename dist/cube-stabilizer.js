// Turns per-frame blue-cube readings (see blue-detect.js) into the four
// states the spec asks for: "no detection" / "moving" / "hard to judge" /
// "confirmed" — and, critically, keeps a strict line between "confirmed
// and currently being shown" and "confirmed and safe to use for scoring
// right now", since a confirmed reading is held briefly across a short
// occlusion (hand passing over, etc.) purely for display continuity.
//
// This is a new, purpose-built stabilizer rather than a reuse of app.js's
// createStabilizer: that one already returns a single collapsed
// confirmed/not-confirmed view, which doesn't expose what we need here
// (distinguishing "moving" from "hard to judge", and the frame-exact
// liveConfirmed flag). It is independent of and does not touch app.js's
// own stabilizer instances.
function createCubeStabilizer({ windowMs = 1000, holdMs = 1200, ratio = 0.7 } = {}) {
  let entries = [];
  let confirmed = null; // { signature, reading, confirmedAt }

  return {
    reset() {
      entries = [];
      confirmed = null;
    },

    // reading: { status: 'none' | 'counted' | 'indeterminate', count, reason }
    tick(now, reading) {
      const signature = reading.status === 'counted' ? `n${reading.count}` : reading.status;
      entries.push({ t: now, signature, reading });
      const cutoff = now - windowMs;
      entries = entries.filter(e => e.t >= cutoff);

      const counts = new Map();
      for (const e of entries) counts.set(e.signature, (counts.get(e.signature) || 0) + 1);
      let majoritySig = null, majorityCount = 0;
      for (const [sig, c] of counts) { if (c > majorityCount) { majoritySig = sig; majorityCount = c; } }
      const windowSpan = entries.length ? now - entries[0].t : 0;
      const majorityFraction = entries.length ? majorityCount / entries.length : 0;
      const stableEnough = windowSpan >= windowMs * 0.85 && majorityFraction >= ratio;

      // "none" (nothing blue in view at all) is never something we hold a
      // confirmation for — there's nothing to score against.
      if (stableEnough && majoritySig && majoritySig !== 'none') {
        const rep = [...entries].reverse().find(e => e.signature === majoritySig);
        confirmed = { signature: majoritySig, reading: rep.reading, confirmedAt: now };
      }

      const holdActive = !!confirmed && (now - confirmed.confirmedAt) < holdMs;

      let displayState, count = null, reason = null;
      if (holdActive) {
        if (confirmed.signature === 'indeterminate') {
          displayState = 'indeterminate';
          reason = confirmed.reading.reason;
        } else {
          displayState = 'confirmed';
          count = confirmed.reading.count;
        }
      } else if (majoritySig === 'none' && reading.status === 'none') {
        displayState = 'none';
      } else if (stableEnough && majoritySig === 'indeterminate') {
        displayState = 'indeterminate';
        reason = reading.reason;
      } else {
        displayState = 'moving';
      }

      // The one flag that is allowed to gate scoring: true only on a frame
      // where the *current, unheld* raw reading itself agrees with the
      // confirmed count. During the post-occlusion hold window, this goes
      // false immediately even though displayState keeps showing
      // "confirmed" for display continuity — a stale confirmation is never
      // valid for checking an answer.
      const liveConfirmed = displayState === 'confirmed' &&
        reading.status === 'counted' && reading.count === count;

      const progress = stableEnough
        ? 1
        : Math.min(1, windowSpan / windowMs) * Math.min(1, majorityFraction / ratio);

      return { displayState, count, reason, progress, liveConfirmed };
    }
  };
}
