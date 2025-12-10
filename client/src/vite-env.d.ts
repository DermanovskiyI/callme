/// <reference types="vite/client" />

interface ImportMetaEnv {
  // Основной сигнальный сервер
  readonly VITE_WS_URL: string
  // Резервный сигнальный сервер (fallback)
  readonly VITE_WS_URL_BACKUP?: string
  
  // Основной TURN сервер (ОБЯЗАТЕЛЬНО для работы через интернет)
  readonly VITE_TURN_SERVER?: string
  readonly VITE_TURN_USERNAME?: string
  readonly VITE_TURN_PASSWORD?: string
  
  // Резервный TURN сервер
  readonly VITE_TURN_SERVER_BACKUP?: string
  readonly VITE_TURN_USERNAME_BACKUP?: string
  readonly VITE_TURN_PASSWORD_BACKUP?: string
  
  // Использовать публичные TURN (только для теста, не рекомендуется)
  readonly VITE_USE_PUBLIC_TURN?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

