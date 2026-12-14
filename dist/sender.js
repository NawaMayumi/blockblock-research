// Camera-sender page: opens this phone's camera and streams it, over
// WebRTC, to a BlockBlock page running on another device (see
// remote-camera.js on the receiving end). Only the connection handshake
// goes through PeerJS's free public signaling broker (peerjs.com) — the
// video itself flows directly between the two devices once connected,
// never through any third-party server.
(function () {
  const preview = document.querySelector('#preview');
  const statusPill = document.querySelector('#statusPill');
  const codeInput = document.querySelector('#codeInput');
  const connectButton = document.querySelector('#connectButton');
  const disconnectButton = document.querySelector('#disconnectButton');
  const switchCamButton = document.querySelector('#switchCamButton');

  let peer = null;
  let call = null;
  let localStream = null;
  let facingMode = 'environment'; // the back camera is the default — this page is meant to look down at a table

  const params = new URLSearchParams(location.search);
  const prefilledCode = (params.get('to') || '').toUpperCase().slice(0, 4);
  if (prefilledCode) codeInput.value = prefilledCode;

  function setStatus(text, kind) {
    statusPill.textContent = text;
    statusPill.className = 'status-pill' + (kind ? ` is-${kind}` : '');
  }

  function cameraErrorMessage(error) {
    const name = error && error.name;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'カメラへのアクセスが許可されていません。設定でこのサイトのカメラ利用を許可してください。';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'カメラが見つかりません。';
    }
    return 'カメラを開始できませんでした。';
  }

  async function startLocalCamera() {
    if (localStream) return localStream;
    const constraints = { video: { facingMode: { ideal: facingMode } }, audio: false };
    localStream = await navigator.mediaDevices.getUserMedia(constraints);
    preview.srcObject = localStream;
    return localStream;
  }

  async function connect() {
    const code = codeInput.value.trim().toUpperCase();
    if (code.length !== 4) {
      setStatus('4桁の接続コードを入力してください', 'error');
      return;
    }
    connectButton.disabled = true;
    try {
      setStatus('カメラを準備中…');
      const stream = await startLocalCamera();

      setStatus('接続中…');
      peer = new Peer({ debug: 0 });
      peer.on('open', () => {
        call = peer.call('bb-' + code, stream);
        call.on('stream', () => {
          // No incoming stream is expected (this side only sends), but
          // PeerJS requires listening for symmetry with the receiver side.
        });
        call.on('close', () => {
          setStatus('接続が終了しました');
          disconnectButton.disabled = true;
          connectButton.disabled = false;
        });
        call.on('error', () => {
          setStatus('接続エラーが発生しました', 'error');
          disconnectButton.disabled = true;
          connectButton.disabled = false;
        });
        setStatus('接続しました — PC側の画面を確認してください', 'connected');
        disconnectButton.disabled = false;
      });
      peer.on('error', (err) => {
        setStatus(`接続できませんでした（${err.type || err.message}）。コードを確認してください。`, 'error');
        connectButton.disabled = false;
      });
      peer.on('disconnected', () => {
        setStatus('ネットワーク接続が切れました', 'error');
      });
    } catch (err) {
      setStatus(cameraErrorMessage(err), 'error');
      connectButton.disabled = false;
    }
  }

  function disconnect() {
    if (call) { call.close(); call = null; }
    if (peer) { peer.destroy(); peer = null; }
    setStatus('切断しました');
    connectButton.disabled = false;
    disconnectButton.disabled = true;
  }

  async function switchCamera() {
    facingMode = facingMode === 'environment' ? 'user' : 'environment';
    if (!localStream) return;
    const wasInCall = !!call;
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
    const stream = await startLocalCamera();
    if (wasInCall && call && call.peerConnection) {
      const sender = call.peerConnection.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender) sender.replaceTrack(stream.getVideoTracks()[0]);
    }
  }

  connectButton.addEventListener('click', connect);
  disconnectButton.addEventListener('click', disconnect);
  switchCamButton.addEventListener('click', switchCamera);

  // Auto-start the local preview (not the connection) as soon as the page
  // loads, so the child/operator can already aim the camera before typing
  // or confirming the code.
  startLocalCamera().catch(err => setStatus(cameraErrorMessage(err), 'error'));
})();
