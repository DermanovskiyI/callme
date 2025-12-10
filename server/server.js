import express from 'express';
import { WebSocketServer } from 'ws';
import { createServer } from 'http';
import cors from 'cors';

const app = express();

// Базовая защита от DDoS - rate limiting
const connectionAttempts = new Map();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 60000; // 1 минута

function rateLimit(ip) {
  const now = Date.now();
  const attempts = connectionAttempts.get(ip) || [];
  
  // Удаляем старые попытки
  const recentAttempts = attempts.filter(time => now - time < WINDOW_MS);
  
  if (recentAttempts.length >= MAX_ATTEMPTS) {
    return false; // Превышен лимит
  }
  
  recentAttempts.push(now);
  connectionAttempts.set(ip, recentAttempts);
  return true;
}

// CORS с ограничениями (для продакшена лучше указать конкретные домены)
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : '*',
  credentials: true
}));
app.use(express.json());

const server = createServer(app);
const wss = new WebSocketServer({ server });

// Хранилище активных соединений
const rooms = new Map();

wss.on('connection', (ws, req) => {
  const clientIp = req.socket.remoteAddress || req.headers['x-forwarded-for'] || 'unknown';
  console.log(`Новое WebSocket соединение от ${clientIp}`);

  // Rate limiting
  if (!rateLimit(clientIp)) {
    console.warn(`Превышен лимит подключений для ${clientIp}`);
    ws.close(1008, 'Too many connection attempts');
    return;
  }

  // Простая валидация токена (опционально, если нужна авторизация)
  const token = req.url?.split('token=')[1];
  if (process.env.REQUIRE_TOKEN === 'true' && token !== process.env.AUTH_TOKEN) {
    console.warn(`Неверный токен от ${clientIp}`);
    ws.close(1008, 'Unauthorized');
    return;
  }

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      handleMessage(ws, data);
    } catch (error) {
      console.error('Ошибка обработки сообщения:', error);
    }
  });

  ws.on('close', () => {
    console.log('WebSocket соединение закрыто');
    // Удаляем пользователя из комнаты
    for (const [roomId, room] of rooms.entries()) {
      if (room.users.has(ws)) {
        room.users.delete(ws);
        // Уведомляем другого пользователя о отключении
        room.users.forEach(user => {
          if (user !== ws && user.readyState === 1) {
            user.send(JSON.stringify({ type: 'user-left' }));
          }
        });
        // Удаляем комнату если пустая
        if (room.users.size === 0) {
          rooms.delete(roomId);
        }
        break;
      }
    }
  });

  ws.on('error', (error) => {
    console.error('WebSocket ошибка:', error);
  });
});

function handleMessage(ws, data) {
  switch (data.type) {
    case 'join-room':
      handleJoinRoom(ws, data.roomId);
      break;
    case 'offer':
    case 'answer':
    case 'ice-candidate':
      handleWebRTCSignal(ws, data);
      break;
    default:
      console.log('Неизвестный тип сообщения:', data.type);
  }
}

function handleJoinRoom(ws, roomId) {
  // Валидация ID комнаты (базовая защита)
  if (!roomId || typeof roomId !== 'string' || roomId.length > 100) {
    ws.send(JSON.stringify({ 
      type: 'error',
      message: 'Неверный ID комнаты'
    }));
    return;
  }

  if (!rooms.has(roomId)) {
    rooms.set(roomId, { users: new Set(), createdAt: Date.now() });
  }

  const room = rooms.get(roomId);
  
  // Очистка старых комнат (защита от утечек памяти)
  const MAX_ROOM_AGE = 3600000; // 1 час
  if (Date.now() - room.createdAt > MAX_ROOM_AGE && room.users.size === 0) {
    rooms.delete(roomId);
    rooms.set(roomId, { users: new Set(), createdAt: Date.now() });
  }
  
  // Ограничиваем комнату двумя пользователями
  if (room.users.size >= 2) {
    ws.send(JSON.stringify({ 
      type: 'room-full',
      message: 'Комната заполнена (максимум 2 пользователя)'
    }));
    return;
  }

  room.users.add(ws);
  ws.roomId = roomId;

  // Уведомляем о присоединении
  ws.send(JSON.stringify({ 
    type: 'joined',
    roomId,
    userCount: room.users.size
  }));

  // Уведомляем других пользователей
  room.users.forEach(user => {
    if (user !== ws && user.readyState === 1) {
      user.send(JSON.stringify({ 
        type: 'user-joined',
        userCount: room.users.size
      }));
    }
  });
}

function handleWebRTCSignal(ws, data) {
  const roomId = ws.roomId;
  if (!roomId || !rooms.has(roomId)) {
    return;
  }

  const room = rooms.get(roomId);
  // Пересылаем сигнал другому пользователю
  room.users.forEach(user => {
    if (user !== ws && user.readyState === 1) {
      user.send(JSON.stringify(data));
    }
  });
}

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Сигнальный сервер запущен на порту ${PORT}`);
});

