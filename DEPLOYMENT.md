# Инструкция по развертыванию для удаленного тестирования

Для тестирования приложения с пользователем на другом конце света необходимо развернуть сигнальный сервер на публичном сервере и настроить TURN сервер.

## Вариант 1: Быстрое развертывание (для тестирования)

### 1. Развертывание сигнального сервера на VPS

#### Требования:
- VPS с публичным IP адресом (например, DigitalOcean, AWS, Hetzner)
- Node.js 18+ установлен на сервере

#### Шаги:

1. **Подключитесь к серверу:**
```bash
ssh user@your-server-ip
```

2. **Установите Node.js (если не установлен):**
```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
```

3. **Клонируйте или загрузите проект на сервер:**
```bash
cd /opt
git clone <your-repo> callme
cd callme/server
npm install
```

4. **Настройте файрвол (откройте порт 3001):**
```bash
sudo ufw allow 3001/tcp
```

5. **Запустите сервер (для тестирования):**
```bash
npm start
```

6. **Для постоянной работы используйте PM2:**
```bash
sudo npm install -g pm2
pm2 start server.js --name callme-server
pm2 save
pm2 startup
```

### 2. Настройка клиента

1. **Создайте файл `client/.env`:**
```env
VITE_WS_URL=wss://your-server-ip:3001
VITE_USE_PUBLIC_TURN=true
```

2. **Для HTTPS/WSS используйте обратный прокси (Nginx):**

Установите Nginx:
```bash
sudo apt install nginx
sudo apt install certbot python3-certbot-nginx
```

Настройте Nginx (`/etc/nginx/sites-available/callme`):
```nginx
server {
    listen 80;
    server_name your-domain.com;

    location / {
        proxy_pass http://localhost:5173;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    location /ws {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}
```

Включите конфигурацию:
```bash
sudo ln -s /etc/nginx/sites-available/callme /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Получите SSL сертификат:
```bash
sudo certbot --nginx -d your-domain.com
```

3. **Обновите `.env` для использования домена:**
```env
VITE_WS_URL=wss://your-domain.com/ws
VITE_USE_PUBLIC_TURN=true
```

4. **Соберите и разверните клиент:**
```bash
cd client
npm run build
# Загрузите папку dist на ваш веб-сервер или используйте Nginx для статики
```

## Вариант 2: Собственный TURN сервер (рекомендуется для продакшена)

### Установка Coturn (TURN сервер)

1. **Установите Coturn:**
```bash
sudo apt update
sudo apt install coturn
```

2. **Настройте Coturn (`/etc/turnserver.conf`):**
```conf
listening-port=3478
tls-listening-port=5349
listening-ip=0.0.0.0
external-ip=YOUR_SERVER_IP
realm=your-domain.com
server-name=your-domain.com

# Учетные данные
user=username:password
lt-cred-mech

# Логирование
log-file=/var/log/turn.log
verbose
```

3. **Запустите Coturn:**
```bash
sudo systemctl enable coturn
sudo systemctl start coturn
```

4. **Откройте порты:**
```bash
sudo ufw allow 3478/udp
sudo ufw allow 3478/tcp
sudo ufw allow 5349/tcp
sudo ufw allow 49152:65535/udp  # Диапазон для RTP
```

5. **Обновите `.env` клиента:**
```env
VITE_WS_URL=wss://your-domain.com/ws
VITE_TURN_SERVER=turn:your-domain.com:3478
VITE_TURN_USERNAME=username
VITE_TURN_PASSWORD=password
```

## Вариант 3: Использование бесплатных TURN серверов

### Metered.ca (бесплатный тариф)

1. Зарегистрируйтесь на https://www.metered.ca/tools/openrelay/
2. Получите учетные данные
3. Обновите `.env`:
```env
VITE_TURN_SERVER=turn:your-server.metered.ca:80
VITE_TURN_USERNAME=your-username
VITE_TURN_PASSWORD=your-password
```

### Twilio (платный, но надежный)

1. Зарегистрируйтесь на Twilio
2. Создайте TURN сервер в консоли
3. Используйте полученные учетные данные

## Тестирование

1. **Проверьте сигнальный сервер:**
```bash
# На сервере
curl http://localhost:3001
```

2. **Проверьте WebSocket:**
Откройте в браузере: `wss://your-domain.com/ws`

3. **Тест соединения:**
- Откройте приложение на двух разных устройствах/браузерах
- Используйте один и тот же ID комнаты
- Проверьте, что соединение устанавливается

## Отладка

### Проверка ICE соединения

В консоли браузера (F12) проверяйте:
- `peerConnection.connectionState` - должно быть `connected`
- `peerConnection.iceConnectionState` - должно быть `connected`

### Логи на сервере

```bash
# PM2 логи
pm2 logs callme-server

# TURN логи
sudo tail -f /var/log/turn.log
```

## Безопасность

1. **Используйте HTTPS/WSS** - обязательно для WebRTC
2. **Ограничьте доступ к сигнальному серверу** (например, по IP)
3. **Используйте сложные ID комнат** для ограничения доступа
4. **Рассмотрите добавление аутентификации** для продакшена

## Проблемы и решения

### Соединение не устанавливается

1. Проверьте, что TURN сервер доступен
2. Убедитесь, что порты открыты в файрволе
3. Проверьте логи браузера на ошибки ICE

### Медленное соединение

1. Используйте TURN сервер ближе к пользователям
2. Рассмотрите использование CDN для статики
3. Оптимизируйте качество видео (уменьшите разрешение)

### Блокировка портов

Некоторые сети блокируют WebRTC. В этом случае TURN сервер обязателен.

