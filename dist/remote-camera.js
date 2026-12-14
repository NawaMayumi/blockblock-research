// Lets this app receive a live camera stream from a phone over the network
// (WebRTC via PeerJS's free public signaling broker) — for devices with no
// local path to the phone's camera, e.g. a Chromebook, where Apple's
// Continuity Camera isn't available. See sender.html/sender.js for the
// phone side.
//
// Once a call connects, the remote MediaStream is handed to app.js's own
// attachStream() — the exact same entry point startCamera() uses for a
// local getUserMedia stream — so detection, scoring and every game mode
// (including the blue-cube practice mode) need no changes at all to work
// with a remote camera.
//
// Only the connection handshake (who's calling whom) goes through
// PeerJS's public broker; it never sees the video itself, which flows
// directly between the two devices once connected.
(function () {
  const receiveButton = document.querySelector('#remoteCameraButton');
  const panel = document.querySelector('#remoteCameraPanel');
  const codeEl = document.querySelector('#remoteCameraCode');
  const statusEl = document.querySelector('#remoteCameraStatus');
  const qrEl = document.querySelector('#remoteCameraQr');
  const linkEl = document.querySelector('#remoteCameraLink');
  const disconnectButton = document.querySelector('#remoteCameraDisconnect');
  const stopCameraButtonEl = document.querySelector('#stopCameraButton');

  let peer = null;
  let currentCall = null;

  // Avoids 0/O and 1/I, which are easy to misread when typed by hand on a
  // phone keyboard.
  function randomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function senderUrl(code) {
    const url = new URL('./sender.html', location.href);
    url.searchParams.set('to', code);
    return url.toString();
  }

  function setStatus(text) { statusEl.textContent = text; }

  function renderQr(url) {
    qrEl.innerHTML = '';
    if (window.QRCode) {
      new QRCode(qrEl, { text: url, width: 160, height: 160, correctLevel: QRCode.CorrectLevel.M });
    }
  }

  function startReceiving() {
    panel.classList.remove('hidden');
    if (peer) return; // a code was already issued — reuse it instead of a confusing second one
    const code = randomCode();
    codeEl.textContent = code;
    const url = senderUrl(code);
    linkEl.href = url;
    linkEl.textContent = url;
    renderQr(url);
    setStatus('iPhone側の接続を待っています…');

    peer = new Peer('bb-' + code, { debug: 0 });
    peer.on('error', (err) => {
      setStatus(`接続エラー: ${err.type || err.message || err}`);
    });
    peer.on('call', (call) => {
      currentCall = call;
      call.answer(); // receive-only: this side never sends a stream back
      call.on('stream', (remoteStream) => {
        setStatus('✅ iPhoneのカメラに接続しました');
        attachStream(remoteStream);
        if (document.querySelector('#closeSettingsButton')) {
          document.querySelector('#closeSettingsButton').click();
        }
      });
      call.on('close', () => setStatus('接続が切れました。もう一度コードを発行してください。'));
    });
  }

  function stopReceiving() {
    if (currentCall) { currentCall.close(); currentCall = null; }
    if (peer) { peer.destroy(); peer = null; }
    panel.classList.add('hidden');
    setStatus('');
  }

  receiveButton.addEventListener('click', startReceiving);
  disconnectButton.addEventListener('click', stopReceiving);
  // Additional listener alongside app.js's own stopCameraButton handler —
  // stopping the camera should also hang up a phone call, if one is live.
  if (stopCameraButtonEl) {
    stopCameraButtonEl.addEventListener('click', () => {
      if (currentCall) { currentCall.close(); currentCall = null; }
    });
  }
})();
