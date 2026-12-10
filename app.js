(() => {
  'use strict';

  const SIGNALING_URL = 'wss://inai-col3.fishrungames.com/signaling/';
  const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];
  const $ = (id) => document.getElementById(id);

  const ui = {
    lobby: $('lobby'), callView: $('call-view'), siteFooter: $('site-footer'),
    joinForm: $('join-form'), joinButton: $('join-button'), nameInput: $('display-name'),
    nameInitial: $('name-initial'), formError: $('form-error'), connectionLabel: $('connection-label'),
    localVideo: $('local-video'), remoteVideo: $('remote-video'), localPlaceholder: $('local-placeholder'),
    localPlaceholderInitial: $('local-placeholder-initial'), localName: $('local-name'), remoteName: $('remote-name'),
    waitingTile: $('waiting-tile'), remoteTile: $('remote-tile'), waitingTitle: $('waiting-title'),
    waitingSubtitle: $('waiting-subtitle'), remoteAvatar: $('remote-avatar'), remoteMuted: $('remote-muted'),
    callStatus: $('call-status'), callTimer: $('call-timer'), roomClock: $('room-clock'),
    participantLabel: $('participant-label'), participantCount: document.querySelector('.participant-count'),
    micButton: $('mic-button'), cameraButton: $('camera-button'), screenButton: $('screen-button'), leaveButton: $('leave-button'),
    micLabel: $('mic-label'), cameraLabel: $('camera-label'), screenLabel: $('screen-label'),
    micState: $('local-mic-state'), networkQuality: $('network-quality'),
    helpButton: $('help-button'), helpDialog: $('help-dialog'), dialogClose: $('dialog-close'), dialogOk: $('dialog-ok'),
    toast: $('toast'), lobbyClock: $('lobby-clock'),
  };

  const state = {
    clientId: makeId(), displayName: '', remoteId: '', remoteDisplayName: 'Собеседник',
    socket: null, peer: null, localStream: null, screenStream: null,
    screenTrack: null, remoteStream: null, timerStarted: 0, timerInterval: null,
    makingOffer: false, ignoreOffer: false, settingRemoteAnswer: false,
    intentionalClose: false, inCall: false, cameraEnabled: false, micEnabled: false,
    remoteCameraEnabled: true, remoteSharingScreen: false, toastTimeout: null, inboundQueue: Promise.resolve(),
  };

  function makeId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function escapeName(name) { return name.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }

  function showToast(message, duration = 4200) {
    clearTimeout(state.toastTimeout);
    ui.toast.textContent = message;
    ui.toast.classList.add('show');
    state.toastTimeout = setTimeout(() => ui.toast.classList.remove('show'), duration);
  }

  function setCallStatus(label, connected = false) {
    ui.callStatus.textContent = label;
    ui.callStatus.parentElement.classList.toggle('connected', connected);
    ui.connectionLabel.textContent = connected ? 'Связь установлена' : state.remoteId ? 'Соединяем участников' : 'Ожидаем собеседника';
  }

  function setInitials() {
    const initial = Array.from(state.displayName.trim())[0]?.toLocaleUpperCase('ru-RU') || 'И';
    ui.localPlaceholderInitial.textContent = initial;
    ui.nameInitial.textContent = initial;
  }

  function updateLocalPreview() {
    const previewStream = state.screenStream || state.localStream;
    ui.localVideo.srcObject = previewStream;
    const videoTrack = state.screenTrack || state.localStream?.getVideoTracks()[0];
    const visible = Boolean(videoTrack && (state.screenTrack || videoTrack.enabled));
    ui.localPlaceholder.classList.toggle('hidden', visible);
    ui.localVideo.classList.toggle('hidden', !visible);
  }

  function updateControls() {
    const cameraTrack = state.localStream?.getVideoTracks()[0];
    const micTrack = state.localStream?.getAudioTracks()[0];
    ui.micButton.classList.toggle('is-off', !state.micEnabled);
    ui.cameraButton.classList.toggle('is-off', !state.cameraEnabled);
    ui.screenButton.classList.toggle('is-active', Boolean(state.screenTrack));
    ui.micLabel.textContent = state.micEnabled ? 'Микрофон' : 'Микрофон выкл.';
    ui.cameraLabel.textContent = state.cameraEnabled ? 'Камера' : 'Камера выкл.';
    ui.screenLabel.textContent = state.screenTrack ? 'Стоп экран' : 'Экран';
    ui.micButton.setAttribute('aria-label', state.micEnabled ? 'Выключить микрофон' : 'Включить микрофон');
    ui.cameraButton.setAttribute('aria-label', state.cameraEnabled ? 'Выключить камеру' : 'Включить камеру');
    ui.micButton.title = state.micEnabled ? 'Выключить микрофон' : 'Включить микрофон';
    ui.cameraButton.title = state.cameraEnabled ? 'Выключить камеру' : 'Включить камеру';
    ui.micState.classList.toggle('off', !state.micEnabled);
    ui.micState.setAttribute('aria-label', state.micEnabled ? 'Микрофон включён' : 'Микрофон выключен');
    if (!cameraTrack && !state.screenTrack) ui.cameraButton.title = 'Включить камеру (нужен доступ к устройству)';
    if (!micTrack) ui.micButton.title = 'Включить микрофон (нужен доступ к устройству)';
  }

  function shareMediaState() {
    if (!state.socket || state.socket.readyState !== WebSocket.OPEN || !state.remoteId) return;
    send({ type: 'media-state', audioEnabled: state.micEnabled, cameraEnabled: state.cameraEnabled, sharingScreen: Boolean(state.screenTrack) });
  }

  function updateParticipant(connected) {
    ui.participantCount.classList.toggle('connected', connected);
    ui.participantLabel.textContent = connected ? `Вы + ${state.remoteDisplayName}` : 'Вы здесь одни';
    ui.remoteName.textContent = state.remoteDisplayName;
    ui.remoteAvatar.textContent = Array.from(state.remoteDisplayName)[0]?.toLocaleUpperCase('ru-RU') || '?';
  }

  function updateRemoteVideo() {
    const hasVideoTrack = Boolean(state.remoteStream?.getVideoTracks().length);
    const videoAvailable = state.remoteSharingScreen || (state.remoteCameraEnabled && hasVideoTrack);
    ui.remoteTile.classList.toggle('remote-camera-off', !videoAvailable);
    ui.remoteMuted.classList.toggle('hidden', videoAvailable);
    ui.remoteMuted.textContent = state.remoteSharingScreen ? 'Собеседник делится экраном' : hasVideoTrack ? 'Камера выключена' : 'Видео пока недоступно';
  }

  function showWaiting() {
    ui.waitingTile.classList.remove('hidden');
    ui.remoteTile.classList.add('hidden');
    ui.remoteVideo.srcObject = null;
    ui.waitingTitle.textContent = 'Ждём собеседника';
    ui.waitingSubtitle.textContent = 'Когда собеседник подключится, вы увидите его здесь.';
    state.remoteStream = null;
    state.remoteCameraEnabled = true;
    state.remoteSharingScreen = false;
    updateParticipant(false);
    setCallStatus('Подключаем собеседника', false);
  }

  function send(message) {
    if (state.socket?.readyState !== WebSocket.OPEN) return false;
    try { state.socket.send(JSON.stringify(message)); return true; }
    catch (error) { console.error('Не удалось отправить сигнализацию:', error); return false; }
  }

  function announcePresence() {
    send({
      type: 'hello', clientId: state.clientId, name: state.displayName,
      audioEnabled: state.micEnabled, cameraEnabled: state.cameraEnabled,
      sharingScreen: Boolean(state.screenTrack),
    });
  }

  function closePeer() {
    if (state.peer) {
      state.peer.ontrack = null;
      state.peer.onicecandidate = null;
      state.peer.onnegotiationneeded = null;
      state.peer.onconnectionstatechange = null;
      state.peer.close();
      state.peer = null;
    }
    state.makingOffer = false;
    state.ignoreOffer = false;
    state.settingRemoteAnswer = false;
    state.remoteStream = null;
    ui.remoteVideo.srcObject = null;
  }

  function createPeer() {
    if (state.peer || !state.remoteId) return state.peer;
    const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    state.peer = peer;
    state.remoteStream = new MediaStream();
    ui.remoteVideo.srcObject = state.remoteStream;

    state.localStream?.getAudioTracks().forEach((track) => peer.addTrack(track, state.localStream));
    const outgoingVideo = state.screenTrack || state.localStream?.getVideoTracks()[0];
    if (outgoingVideo) peer.addTrack(outgoingVideo, state.localStream || new MediaStream([outgoingVideo]));

    peer.onicecandidate = ({ candidate }) => {
      if (candidate) send({ type: 'ice-candidate', candidate: candidate.toJSON() });
    };

    peer.ontrack = ({ track, streams }) => {
      const incoming = streams[0];
      if (incoming) {
        incoming.getTracks().forEach((incomingTrack) => {
          if (!state.remoteStream.getTracks().some((existing) => existing.id === incomingTrack.id)) state.remoteStream.addTrack(incomingTrack);
        });
      } else if (!state.remoteStream.getTracks().some((existing) => existing.id === track.id)) {
        state.remoteStream.addTrack(track);
      }
      track.onunmute = () => { ui.remoteVideo.play().catch(() => {}); };
      ui.waitingTile.classList.add('hidden');
      ui.remoteTile.classList.remove('hidden');
      updateRemoteVideo();
      ui.remoteVideo.play().catch(() => {});
    };

    peer.onnegotiationneeded = async () => {
      try {
        state.makingOffer = true;
        await peer.setLocalDescription();
        send({ type: 'description', description: peer.localDescription.toJSON() });
      } catch (error) {
        console.error('Не удалось создать предложение WebRTC:', error);
        showToast('Не получилось начать видеосвязь. Попробуйте войти ещё раз.');
      } finally {
        state.makingOffer = false;
      }
    };

    peer.onconnectionstatechange = () => {
      if (state.peer !== peer) return;
      if (peer.connectionState === 'connected') {
        setCallStatus('Вы на связи', true);
        ui.networkQuality.innerHTML = '<span class="network-bars"><i></i><i></i><i></i></span> СВЯЗЬ УСТАНОВЛЕНА';
        ui.waitingTitle.textContent = 'Вы на связи';
        ui.waitingSubtitle.textContent = 'Хорошего разговора.';
      } else if (peer.connectionState === 'connecting') {
        setCallStatus('Устанавливаем связь', false);
      } else if (peer.connectionState === 'failed') {
        setCallStatus('Не удалось установить связь', false);
        showToast('Связь не установилась. Попробуйте подключиться ещё раз.');
      }
    };
    return peer;
  }

  function getVideoSender() {
    if (!state.peer) return null;
    const transceiver = state.peer.getTransceivers().find((item) => item.receiver?.track?.kind === 'video');
    return transceiver?.sender || null;
  }

  async function handleDescription(description) {
    if (!description || !['offer', 'answer'].includes(description.type)) return;
    const peer = createPeer();
    if (!peer || state.peer !== peer) return;
    const readyForOffer = !state.makingOffer && (peer.signalingState === 'stable' || state.settingRemoteAnswer);
    const offerCollision = description.type === 'offer' && !readyForOffer;
    state.ignoreOffer = !isPolite() && offerCollision;
    if (state.ignoreOffer) return;

    state.settingRemoteAnswer = description.type === 'answer';
    try {
      await peer.setRemoteDescription(description);
    } finally {
      state.settingRemoteAnswer = false;
    }
    if (description.type === 'offer') {
      await peer.setLocalDescription();
      send({ type: 'description', description: peer.localDescription.toJSON() });
    }
  }

  function isPolite() { return state.clientId.localeCompare(state.remoteId) > 0; }

  async function handleIceCandidate(candidate) {
    if (!candidate || !state.peer) return;
    try { await state.peer.addIceCandidate(candidate); }
    catch (error) { if (!state.ignoreOffer) console.warn('Не удалось применить ICE candidate:', error); }
  }

  function registerPeer(message) {
    const incomingId = String(message.clientId || 'remote-peer');
    if (incomingId === state.clientId) return;
    if (state.remoteId && state.remoteId !== incomingId) {
      closePeer();
      state.remoteId = '';
      showWaiting();
    }
    const isFirstHello = !state.remoteId;
    state.remoteId = incomingId;
    state.remoteDisplayName = String(message.name || 'Собеседник').slice(0, 32);
    state.remoteCameraEnabled = message.cameraEnabled !== false;
    state.remoteSharingScreen = message.sharingScreen === true;
    updateParticipant(true);
    setCallStatus('Устанавливаем связь', false);
    ui.waitingTitle.textContent = 'Устанавливаем контакт';
    ui.waitingSubtitle.textContent = 'Подготавливаем видеосвязь между устройствами.';
    createPeer();
    if (isFirstHello) announcePresence();
    shareMediaState();
  }

  async function handleSignal(message) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'hello':
        registerPeer(message);
        break;
      case 'description':
        if (state.remoteId && message.description) await handleDescription(message.description);
        break;
      case 'offer':
      case 'answer':
        if (state.remoteId && message.sdp) await handleDescription({ type: message.type, sdp: message.sdp });
        break;
      case 'ice-candidate':
        await handleIceCandidate(message.candidate);
        break;
      case 'candidate':
        await handleIceCandidate(message.candidate || message); 
        break;
      case 'media-state':
        if (typeof message.cameraEnabled === 'boolean') state.remoteCameraEnabled = message.cameraEnabled;
        if (typeof message.sharingScreen === 'boolean') state.remoteSharingScreen = message.sharingScreen;
        updateRemoteVideo();
        break;
      case 'peer-left':
        closePeer();
        state.remoteId = '';
        state.remoteDisplayName = 'Собеседник';
        showWaiting();
        showToast('Собеседник вышел из комнаты. Можно дождаться следующего участника.');
        break;
      default:
        break;
    }
  }

  async function prepareMedia() {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Браузер не поддерживает доступ к камере. Войдите без видео или откройте страницу по HTTPS.');
      return;
    }
    try {
      state.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: 'user' } });
      state.micEnabled = state.localStream.getAudioTracks().length > 0;
      state.cameraEnabled = state.localStream.getVideoTracks().length > 0;
    } catch (error) {
      console.warn('Доступ к камере или микрофону не предоставлен:', error);
      state.localStream = new MediaStream();
      state.micEnabled = false;
      state.cameraEnabled = false;
      const isDenied = error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError';
      showToast(isDenied ? 'Камера и микрофон отключены. Разрешите доступ в браузере, чтобы участвовать с видео.' : 'Не удалось открыть камеру или микрофон. Вы можете войти и попробовать демонстрацию экрана.');
    }
    setInitials();
    updateLocalPreview();
    updateControls();
  }

  function connectSignaling() {
    return new Promise((resolve, reject) => {
      let opened = false;
      let socket;
      try { socket = new WebSocket(SIGNALING_URL); }
      catch (error) { reject(error); return; }
      state.socket = socket;
      socket.onopen = () => {
        opened = true;
        ui.connectionLabel.textContent = 'Ожидаем собеседника';
        announcePresence();
        resolve();
      };
      socket.onmessage = (event) => {
        state.inboundQueue = state.inboundQueue.then(async () => {
          let message;
          try { message = JSON.parse(event.data); }
          catch { console.warn('Сервер прислал некорректное сообщение'); return; }
          await handleSignal(message);
        }).catch((error) => {
          console.error('Ошибка обработки сообщения сигнализации:', error);
          showToast('Возникла ошибка при установке связи. Попробуйте войти снова.');
        });
      };
      socket.onerror = () => {
        if (!opened) reject(new Error('Не удалось открыть соединение с сервером сигнализации.'));
      };
      socket.onclose = () => {
        if (!opened) reject(new Error('Сервер сигнализации недоступен.'));
        if (state.intentionalClose || !state.inCall) return;
        closePeer();
        state.remoteId = '';
        showWaiting();
        setCallStatus('Нет соединения с сервером', false);
        showToast('Связь с сервером прервалась. Попробуйте войти снова.');
      };
    });
  }

  function startTimer() {
    state.timerStarted = Date.now();
    const render = () => {
      const elapsed = Math.max(0, Math.floor((Date.now() - state.timerStarted) / 1000));
      const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
      const ss = String(elapsed % 60).padStart(2, '0');
      ui.callTimer.textContent = `${mm}:${ss}`;
      ui.roomClock.textContent = `ЛИЧНАЯ ВСТРЕЧА · ${mm}:${ss}`;
    };
    render();
    state.timerInterval = setInterval(render, 1000);
  }

  async function joinRoom(event) {
    event.preventDefault();
    const displayName = ui.nameInput.value.trim();
    if (!displayName) {
      ui.formError.textContent = 'Введите имя, чтобы войти в комнату.';
      ui.formError.classList.add('visible');
      ui.nameInput.focus();
      return;
    }
    state.displayName = displayName.slice(0, 32);
    state.intentionalClose = false;
    state.inCall = true;
    ui.formError.classList.remove('visible');
    ui.joinButton.disabled = true;
    ui.joinButton.querySelector('span').textContent = 'Подготавливаем встречу…';
    await prepareMedia();
    ui.lobby.classList.add('hidden');
    ui.siteFooter.classList.add('hidden');
    ui.callView.classList.remove('hidden');
    ui.localName.textContent = state.displayName;
    updateParticipant(false);
    updateControls();
    startTimer();
    try {
      await connectSignaling();
    } catch (error) {
      console.error('Ошибка WebSocket:', error);
      state.inCall = false;
      stopLocalTracks();
      ui.callView.classList.add('hidden');
      ui.lobby.classList.remove('hidden');
      ui.siteFooter.classList.remove('hidden');
      clearInterval(state.timerInterval);
      showToast('Не удалось подключиться к серверу. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      ui.joinButton.disabled = false;
      ui.joinButton.querySelector('span').textContent = 'Войти в комнату';
    }
  }

  function stopLocalTracks() {
    state.localStream?.getTracks().forEach((track) => track.stop());
    state.screenStream?.getTracks().forEach((track) => track.stop());
    state.localStream = null;
    state.screenStream = null;
    state.screenTrack = null;
  }

  function leaveRoom() {
    state.intentionalClose = true;
    state.inCall = false;
    clearInterval(state.timerInterval);
    closePeer();
    stopLocalTracks();
    if (state.socket && state.socket.readyState < WebSocket.CLOSING) state.socket.close(1000, 'Участник завершил звонок');
    state.socket = null;
    state.remoteId = '';
    ui.callView.classList.add('hidden');
    ui.lobby.classList.remove('hidden');
    ui.siteFooter.classList.remove('hidden');
    ui.callTimer.textContent = '00:00';
    ui.roomClock.textContent = 'ЛИЧНАЯ ВСТРЕЧА · 00:00';
    ui.connectionLabel.textContent = 'Приватная комната';
    ui.joinButton.querySelector('span').textContent = 'Войти в комнату';
  }

  function toggleMic() {
    const track = state.localStream?.getAudioTracks()[0];
    if (!track) { showToast('Микрофон недоступен. Разрешите доступ к нему в настройках браузера.'); return; }
    state.micEnabled = !state.micEnabled;
    track.enabled = state.micEnabled;
    updateControls();
    shareMediaState();
  }

  function toggleCamera() {
    const track = state.localStream?.getVideoTracks()[0];
    if (!track) { showToast('Камера недоступна. Разрешите доступ к ней в настройках браузера.'); return; }
    state.cameraEnabled = !state.cameraEnabled;
    track.enabled = state.cameraEnabled;
    updateControls();
    updateLocalPreview();
    shareMediaState();
  }

  async function toggleScreenShare() {
    if (state.screenTrack) {
      stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast('Демонстрация экрана доступна в современных браузерах по HTTPS.');
      return;
    }
    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) { screenStream.getTracks().forEach((track) => track.stop()); return; }
      state.screenStream = screenStream;
      state.screenTrack = screenTrack;
      screenTrack.onended = () => stopScreenShare();
      const videoSender = getVideoSender();
      if (videoSender) await videoSender.replaceTrack(screenTrack);
      else if (state.peer) state.peer.addTrack(screenTrack, state.localStream || new MediaStream([screenTrack]));
      updateLocalPreview();
      updateControls();
      shareMediaState();
    } catch (error) {
      if (error?.name !== 'NotAllowedError') showToast('Не удалось начать демонстрацию экрана.');
    }
  }

  function stopScreenShare() {
    if (!state.screenTrack) return;
    const oldTrack = state.screenTrack;
    oldTrack.onended = null;
    oldTrack.stop();
    state.screenStream?.getTracks().forEach((track) => { if (track !== oldTrack) track.stop(); });
    const cameraTrack = state.localStream?.getVideoTracks()[0];
    const videoSender = getVideoSender();
    if (videoSender) videoSender.replaceTrack(cameraTrack && state.cameraEnabled ? cameraTrack : null).catch((error) => console.warn('Не удалось вернуть видео с камеры:', error));
    state.screenTrack = null;
    state.screenStream = null;
    updateLocalPreview();
    updateControls();
    shareMediaState();
  }

  function updateLobbyClock() {
    const now = new Date();
    ui.lobbyClock.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  ui.nameInput.addEventListener('input', () => {
    const value = ui.nameInput.value.trim();
    ui.nameInitial.textContent = Array.from(value)[0]?.toLocaleUpperCase('ru-RU') || 'И';
    ui.formError.classList.remove('visible');
  });
  ui.joinForm.addEventListener('submit', joinRoom);
  ui.micButton.addEventListener('click', toggleMic);
  ui.cameraButton.addEventListener('click', toggleCamera);
  ui.screenButton.addEventListener('click', toggleScreenShare);
  ui.leaveButton.addEventListener('click', leaveRoom);
  ui.helpButton.addEventListener('click', () => ui.helpDialog.showModal());
  ui.dialogClose.addEventListener('click', () => ui.helpDialog.close());
  ui.dialogOk.addEventListener('click', () => ui.helpDialog.close());
  ui.helpDialog.addEventListener('click', (event) => {
    if (event.target === ui.helpDialog) ui.helpDialog.close();
  });
  window.addEventListener('beforeunload', () => {
    state.intentionalClose = true;
    closePeer();
    stopLocalTracks();
    state.socket?.close();
  });

  updateLobbyClock();
  setInterval(updateLobbyClock, 30_000);
})();
