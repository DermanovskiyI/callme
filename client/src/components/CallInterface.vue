<template>
  <div class="call-container">
    <div class="card">
      <h1 class="title">CallMe</h1>
      <p class="subtitle">Приватные звонки через WebRTC</p>

      <!-- Форма подключения -->
      <div v-if="!isConnected" class="connection-form">
        <!-- Выбор сервера -->
        <div class="input-group">
          <label>Сервер:</label>
          <div class="server-selector">
            <label class="radio-label">
              <input
                type="radio"
                v-model="serverMode"
                value="local"
                @change="saveServerMode"
              />
              <span>Локальный (localhost)</span>
            </label>
            <label class="radio-label">
              <input
                type="radio"
                v-model="serverMode"
                value="remote"
                @change="saveServerMode"
              />
              <span>Удаленный</span>
            </label>
          </div>
        </div>

        <!-- Поле ввода URL для удаленного сервера -->
        <div v-if="serverMode === 'remote'" class="input-group">
          <label for="serverUrl">URL сервера:</label>
          <input
            id="serverUrl"
            v-model="serverUrl"
            type="text"
            placeholder="ws://192.168.1.100:3001 или wss://your-domain.com/ws"
            class="input"
            @blur="saveServerUrl"
          />
          <small class="hint">Формат: ws://IP:3001 или wss://domain.com/ws</small>
        </div>

        <div class="input-group">
          <label for="roomId">ID комнаты:</label>
          <input
            id="roomId"
            v-model="roomId"
            type="text"
            placeholder="Введите ID комнаты"
            class="input"
            @keyup.enter="connect"
          />
        </div>
        <button @click="connect" :disabled="!roomId || connecting || (serverMode === 'remote' && !serverUrl)" class="btn btn-primary">
          {{ connecting ? 'Подключение...' : 'Подключиться' }}
        </button>
      </div>

      <!-- Интерфейс звонка -->
      <div v-else class="call-interface">
        <div class="status-bar">
          <span class="status-indicator" :class="{ active: isConnected }"></span>
          <span>Комната: {{ roomId }}</span>
          <span class="server-info">{{ serverMode === 'local' ? 'Локальный сервер' : `Сервер: ${serverUrl}` }}</span>
          <span v-if="remoteUserConnected" class="user-status">Пользователь подключен</span>
        </div>

        <!-- Видео -->
        <div class="video-container">
          <video
            ref="localVideo"
            autoplay
            muted
            playsinline
            class="video local-video"
          ></video>
          <video
            ref="remoteVideo"
            autoplay
            playsinline
            class="video remote-video"
            :class="{ hidden: !remoteUserConnected }"
          ></video>
          <div v-if="!remoteUserConnected" class="waiting-message">
            Ожидание подключения второго пользователя...
          </div>
        </div>

        <!-- Управление -->
        <div class="controls">
          <button
            @click="toggleMute"
            class="control-btn"
            :class="{ active: !isMuted }"
            :title="isMuted ? 'Включить микрофон' : 'Выключить микрофон'"
          >
            {{ isMuted ? '🔇' : '🎤' }}
          </button>
          <button
            @click="toggleVideo"
            class="control-btn"
            :class="{ active: isVideoEnabled }"
            :title="isVideoEnabled ? 'Выключить видео' : 'Включить видео'"
          >
            {{ isVideoEnabled ? '📹' : '📷' }}
          </button>
          <button
            @click="disconnect"
            class="control-btn disconnect"
            title="Отключиться"
          >
            📞
          </button>
        </div>

        <div class="info">
          <p v-if="error" class="error">{{ error }}</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'

const roomId = ref('')
const isConnected = ref(false)
const connecting = ref(false)
const remoteUserConnected = ref(false)
const isMuted = ref(false)
const isVideoEnabled = ref(true)
const error = ref('')

// Выбор сервера
const serverMode = ref<'local' | 'remote'>('local')
const serverUrl = ref('')

// Загружаем сохраненные настройки
onMounted(() => {
  const savedMode = localStorage.getItem('callme-server-mode')
  const savedUrl = localStorage.getItem('callme-server-url')
  
  if (savedMode === 'local' || savedMode === 'remote') {
    serverMode.value = savedMode
  }
  
  if (savedUrl) {
    serverUrl.value = savedUrl
  } else {
    // Значение по умолчанию из .env или localhost
    serverUrl.value = import.meta.env.VITE_WS_URL || 'ws://localhost:3001'
  }
})

function saveServerMode() {
  localStorage.setItem('callme-server-mode', serverMode.value)
}

function saveServerUrl() {
  if (serverUrl.value) {
    localStorage.setItem('callme-server-url', serverUrl.value)
  }
}

const localVideo = ref<HTMLVideoElement | null>(null)
const remoteVideo = ref<HTMLVideoElement | null>(null)

let ws: WebSocket | null = null
let localStream: MediaStream | null = null
let peerConnection: RTCPeerConnection | null = null

// Поддержка нескольких сигнальных серверов (fallback)
const getWebSocketUrls = (): string[] => {
  let primary: string
  
  if (serverMode.value === 'local') {
    primary = 'ws://localhost:3001'
  } else {
    primary = serverUrl.value || import.meta.env.VITE_WS_URL || 'ws://localhost:3001'
  }
  
  const backup = import.meta.env.VITE_WS_URL_BACKUP
  
  const urls = [primary]
  if (backup) {
    urls.push(backup)
  }
  
  return urls
}

let currentWsUrlIndex = 0
let wsUrls: string[] = []

// Конфигурация ICE серверов (STUN + TURN)
// ВАЖНО: TURN обязателен для работы через сложные NAT/файрволы
// TURN over TLS/443 критичен для обхода блокировок
const getIceServers = () => {
  const servers: RTCIceServer[] = []
  
  // 1. STUN серверы (для определения публичного IP)
  // Могут быть заблокированы, но нужны для оптимизации
  servers.push(
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  )

  // 2. Основной TURN сервер (из переменных окружения)
  // КРИТИЧНО: Должен быть TURN over TLS (порт 443) для обхода блокировок
  const turnServer = import.meta.env.VITE_TURN_SERVER
  const turnUsername = import.meta.env.VITE_TURN_USERNAME
  const turnPassword = import.meta.env.VITE_TURN_PASSWORD

  if (turnServer) {
    servers.push({
      urls: turnServer,
      username: turnUsername || undefined,
      credential: turnPassword || undefined
    })
  }

  // 3. Резервный TURN сервер (если указан)
  const turnServerBackup = import.meta.env.VITE_TURN_SERVER_BACKUP
  const turnUsernameBackup = import.meta.env.VITE_TURN_USERNAME_BACKUP
  const turnPasswordBackup = import.meta.env.VITE_TURN_PASSWORD_BACKUP

  if (turnServerBackup) {
    servers.push({
      urls: turnServerBackup,
      username: turnUsernameBackup || undefined,
      credential: turnPasswordBackup || undefined
    })
  }

  // 4. Публичные TURN серверы (только если нет своих)
  // ВНИМАНИЕ: Медленные, нестабильные, только для теста
  const usePublicTurn = import.meta.env.VITE_USE_PUBLIC_TURN === 'true'
  if (usePublicTurn && !turnServer) {
    console.warn('Используются публичные TURN серверы - не рекомендуется для продакшена')
    servers.push(
      {
        urls: 'turn:openrelay.metered.ca:80',
        username: 'openrelayproject',
        credential: 'openrelayproject'
      },
      {
        urls: 'turns:openrelay.metered.ca:443?transport=tcp', // TLS over 443
        username: 'openrelayproject',
        credential: 'openrelayproject'
      }
    )
  }

  // ВАЖНО: Если нет TURN серверов, предупреждаем
  if (!turnServer && !turnServerBackup && !usePublicTurn) {
    console.error('⚠️ TURN сервер не настроен! Соединение может не работать за NAT/файрволом')
  }

  return { 
    iceServers: servers,
    // Принудительно используем TURN если P2P не работает
    iceTransportPolicy: 'all' // 'all' = пробуем все, 'relay' = только TURN
  }
}

function connect() {
  if (!roomId.value || connecting.value) return
  
  // Проверяем, что URL указан для удаленного сервера
  if (serverMode.value === 'remote' && !serverUrl.value) {
    error.value = 'Укажите URL сервера'
    return
  }

  connecting.value = true
  error.value = ''
  currentWsUrlIndex = 0
  
  // Получаем актуальный список URL серверов
  wsUrls = getWebSocketUrls()

  // Пытаемся подключиться к сигнальному серверу (с fallback)
  tryConnect()
}

function tryConnect() {
  if (currentWsUrlIndex >= wsUrls.length) {
    error.value = 'Не удалось подключиться ни к одному серверу. Проверьте настройки.'
    connecting.value = false
    return
  }

  const url = wsUrls[currentWsUrlIndex]
  console.log(`Попытка подключения к серверу ${currentWsUrlIndex + 1}/${wsUrls.length}: ${url}`)
  
  // Подключаемся к WebSocket серверу
  ws = new WebSocket(url)

  ws.onopen = () => {
    console.log('WebSocket подключен')
    ws?.send(JSON.stringify({ type: 'join-room', roomId: roomId.value }))
  }

  ws.onmessage = async (event) => {
    const data = JSON.parse(event.data)
    await handleSignal(data)
  }

  ws.onerror = (err) => {
    console.error('WebSocket ошибка:', err)
    // Пробуем следующий сервер
    if (currentWsUrlIndex < wsUrls.length - 1) {
      currentWsUrlIndex++
      console.log('Переключение на резервный сервер...')
      setTimeout(() => tryConnect(), 1000)
    } else {
      error.value = 'Ошибка подключения ко всем серверам. Проверьте интернет-соединение и настройки.'
      connecting.value = false
    }
  }

  ws.onclose = (event) => {
    console.log('WebSocket закрыт', event.code, event.reason)
    isConnected.value = false
    connecting.value = false
    
    // Если неожиданное закрытие и есть резервный сервер, пробуем переподключиться
    if (event.code !== 1000 && currentWsUrlIndex < wsUrls.length - 1 && !connecting.value) {
      console.log('Попытка переподключения через резервный сервер...')
      currentWsUrlIndex++
      setTimeout(() => {
        if (roomId.value) {
          connect()
        }
      }, 2000)
    }
  }
}

async function handleSignal(data: any) {
  switch (data.type) {
    case 'joined':
      isConnected.value = true
      connecting.value = false
      await startCall()
      break

    case 'room-full':
      error.value = data.message
      connecting.value = false
      ws?.close()
      break

    case 'user-joined':
      remoteUserConnected.value = true
      if (peerConnection) {
        await createOffer()
      }
      break

    case 'user-left':
      remoteUserConnected.value = false
      if (remoteVideo.value) {
        remoteVideo.value.srcObject = null
      }
      break

    case 'offer':
      await handleOffer(data.offer)
      break

    case 'answer':
      await handleAnswer(data.answer)
      break

    case 'ice-candidate':
      await handleIceCandidate(data.candidate)
      break
  }
}

async function startCall() {
  try {
    // Получаем доступ к медиа устройствам
    localStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true
    })

    if (localVideo.value) {
      localVideo.value.srcObject = localStream
    }

    // Создаем RTCPeerConnection
    peerConnection = new RTCPeerConnection(getIceServers())

    // Добавляем локальные треки
    localStream.getTracks().forEach(track => {
      if (peerConnection) {
        peerConnection.addTrack(track, localStream)
      }
    })

    // Обработка удаленных треков
    peerConnection.ontrack = (event) => {
      if (remoteVideo.value) {
        remoteVideo.value.srcObject = event.streams[0]
        remoteUserConnected.value = true
      }
    }

    // Обработка ICE кандидатов
    peerConnection.onicecandidate = (event) => {
      if (event.candidate && ws) {
        ws.send(JSON.stringify({
          type: 'ice-candidate',
          candidate: event.candidate
        }))
      }
    }

    // Детальная диагностика состояния соединения
    peerConnection.onconnectionstatechange = () => {
      const state = peerConnection?.connectionState
      const iceState = peerConnection?.iceConnectionState
      
      console.log('Connection state:', state)
      console.log('ICE connection state:', iceState)
      
      // Детектируем проблемы и даем понятные ошибки
      if (state === 'failed' || iceState === 'failed') {
        error.value = 'Не удалось установить соединение. Возможные причины: блокировка WebRTC, проблемы с NAT/файрволом. Убедитесь, что настроен TURN сервер.'
      } else if (iceState === 'disconnected') {
        error.value = 'Соединение разорвано. Проверьте интернет-соединение.'
      } else if (iceState === 'checking') {
        error.value = 'Установка соединения...'
      } else if (iceState === 'connected' || iceState === 'completed') {
        error.value = '' // Очищаем ошибку при успешном соединении
      }
    }

    // Отслеживание ICE кандидатов для диагностики
    peerConnection.onicecandidateerror = (event) => {
      console.error('ICE candidate error:', event)
      // Если все кандидаты провалились, возможно блокировка
      if (event.errorCode === 701 || event.errorCode === 702) {
        error.value = 'Не удалось получить сетевые адреса. Возможна блокировка WebRTC или нужен TURN сервер.'
      }
    }

    // Отслеживание типа соединения (P2P vs TURN)
    peerConnection.onicegatheringstatechange = () => {
      console.log('ICE gathering state:', peerConnection?.iceGatheringState)
    }

  } catch (err) {
    console.error('Ошибка получения медиа:', err)
    error.value = 'Не удалось получить доступ к камере/микрофону'
    connecting.value = false
  }
}

async function createOffer() {
  if (!peerConnection) return

  try {
    const offer = await peerConnection.createOffer()
    await peerConnection.setLocalDescription(offer)

    ws?.send(JSON.stringify({
      type: 'offer',
      offer: offer
    }))
  } catch (err) {
    console.error('Ошибка создания offer:', err)
    error.value = 'Ошибка установки соединения'
  }
}

async function handleOffer(offer: RTCSessionDescriptionInit) {
  if (!peerConnection) return

  try {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer))
    const answer = await peerConnection.createAnswer()
    await peerConnection.setLocalDescription(answer)

    ws?.send(JSON.stringify({
      type: 'answer',
      answer: answer
    }))
  } catch (err) {
    console.error('Ошибка обработки offer:', err)
    error.value = 'Ошибка установки соединения'
  }
}

async function handleAnswer(answer: RTCSessionDescriptionInit) {
  if (!peerConnection) return

  try {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(answer))
  } catch (err) {
    console.error('Ошибка обработки answer:', err)
    error.value = 'Ошибка установки соединения'
  }
}

async function handleIceCandidate(candidate: RTCIceCandidateInit) {
  if (!peerConnection) return

  try {
    await peerConnection.addIceCandidate(new RTCIceCandidate(candidate))
  } catch (err) {
    console.error('Ошибка добавления ICE candidate:', err)
  }
}

function toggleMute() {
  if (localStream) {
    localStream.getAudioTracks().forEach(track => {
      track.enabled = isMuted.value
    })
    isMuted.value = !isMuted.value
  }
}

function toggleVideo() {
  if (localStream) {
    localStream.getVideoTracks().forEach(track => {
      track.enabled = !isVideoEnabled.value
    })
    isVideoEnabled.value = !isVideoEnabled.value
  }
}

function disconnect() {
  // Закрываем медиа потоки
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop())
    localStream = null
  }

  // Закрываем peer connection
  if (peerConnection) {
    peerConnection.close()
    peerConnection = null
  }

  // Закрываем WebSocket
  if (ws) {
    ws.close()
    ws = null
  }

  // Сбрасываем состояние
  isConnected.value = false
  remoteUserConnected.value = false
  isMuted.value = false
  isVideoEnabled.value = true
  error.value = ''

  if (localVideo.value) {
    localVideo.value.srcObject = null
  }
  if (remoteVideo.value) {
    remoteVideo.value.srcObject = null
  }
}

onUnmounted(() => {
  disconnect()
})
</script>

<style scoped>
.call-container {
  width: 100%;
}

.card {
  background: white;
  border-radius: 20px;
  padding: 30px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
}

.title {
  font-size: 2.5em;
  color: #667eea;
  margin-bottom: 10px;
  text-align: center;
}

.subtitle {
  color: #666;
  text-align: center;
  margin-bottom: 30px;
  font-size: 0.9em;
}

.connection-form {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.server-selector {
  display: flex;
  gap: 20px;
  margin-top: 8px;
}

.radio-label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-weight: normal;
}

.radio-label input[type="radio"] {
  cursor: pointer;
}

.hint {
  display: block;
  margin-top: 4px;
  font-size: 0.85em;
  color: #666;
  font-style: italic;
}

.input-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.input-group label {
  font-weight: 600;
  color: #333;
  font-size: 0.9em;
}

.input {
  padding: 12px 16px;
  border: 2px solid #e0e0e0;
  border-radius: 10px;
  font-size: 1em;
  transition: border-color 0.3s;
}

.input:focus {
  outline: none;
  border-color: #667eea;
}

.btn {
  padding: 14px 24px;
  border: none;
  border-radius: 10px;
  font-size: 1em;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.3s;
}

.btn-primary {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
}

.btn-primary:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 5px 15px rgba(102, 126, 234, 0.4);
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.call-interface {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.status-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  background: #f5f5f5;
  border-radius: 10px;
  font-size: 0.9em;
}

.status-indicator {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #ccc;
}

.status-indicator.active {
  background: #4caf50;
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.server-info {
  color: #666;
  font-size: 0.9em;
  margin-left: 10px;
}

.user-status {
  margin-left: auto;
  color: #4caf50;
  font-weight: 600;
}

.video-container {
  position: relative;
  width: 100%;
  padding-top: 56.25%; /* 16:9 aspect ratio */
  background: #000;
  border-radius: 15px;
  overflow: hidden;
}

.video {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.local-video {
  z-index: 1;
}

.remote-video {
  z-index: 2;
}

.remote-video.hidden {
  display: none;
}

.waiting-message {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  color: white;
  text-align: center;
  z-index: 3;
  font-size: 1.1em;
}

.controls {
  display: flex;
  justify-content: center;
  gap: 15px;
}

.control-btn {
  width: 60px;
  height: 60px;
  border-radius: 50%;
  border: none;
  background: #f0f0f0;
  font-size: 1.5em;
  cursor: pointer;
  transition: all 0.3s;
  display: flex;
  align-items: center;
  justify-content: center;
}

.control-btn:hover {
  transform: scale(1.1);
  background: #e0e0e0;
}

.control-btn.active {
  background: #667eea;
  color: white;
}

.control-btn.disconnect {
  background: #f44336;
  color: white;
}

.control-btn.disconnect:hover {
  background: #d32f2f;
}

.info {
  text-align: center;
  min-height: 30px;
}

.error {
  color: #f44336;
  font-size: 0.9em;
}
</style>

