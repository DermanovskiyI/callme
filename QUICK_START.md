# ⚡ Быстрый старт (краткая версия)

> Полная инструкция: [MVP_RELEASE.md](./MVP_RELEASE.md)

## Минимальные шаги для запуска

### 1. VPS сервер
- Купите VPS (DigitalOcean, Hetzner - $4-5/мес)
- Запишите IP адрес

### 2. Backend (на сервере)

```bash
# Подключитесь к серверу
ssh root@ВАШ_IP

# Установите Node.js
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs

# Загрузите проект (или скопируйте папку server)
cd /opt
# ... загрузите server папку ...

# Установите зависимости
cd server
npm install

# Установите PM2
npm install -g pm2

# Запустите сервер
pm2 start server.js --name callme-server
pm2 save

# Откройте порт
ufw allow 3001/tcp
```

### 3. TURN сервер (бесплатный вариант)

1. Зарегистрируйтесь: https://www.metered.ca/tools/openrelay/
2. Получите учетные данные
3. Запишите их

### 4. Frontend (на вашем компьютере)

```bash
# Создайте client/.env
VITE_WS_URL=ws://ВАШ_IP:3001
VITE_TURN_SERVER=turn:your-server.metered.ca:80
VITE_TURN_USERNAME=ваш-username
VITE_TURN_PASSWORD=ваш-password

# Соберите
cd client
npm install
npm run build
```

### 5. Развертывание Frontend (на сервере)

```bash
# Простой вариант (для теста)
cd /opt/callme/client/dist
python3 -m http.server 8080
```

Откройте: `http://ВАШ_IP:8080`

---

## ✅ Готово!

Теперь откройте приложение в двух браузерах и протестируйте звонок.

**Для продакшена:** Настройте Nginx + HTTPS (см. MVP_RELEASE.md, Шаг 5)

