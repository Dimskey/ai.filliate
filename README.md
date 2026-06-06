# Ai_ffilliate

Aplikasi otomasi affiliate dengan backend Express/TypeScript, worker Playwright, database Prisma SQLite, Redis queue, dan frontend Next.js.

## Prasyarat

- Node.js 20 atau lebih baru
- npm
- Redis server aktif di `localhost:6379` atau URL Redis lain
- Browser dependency untuk Playwright

## Struktur Project

```text
backend/   API Express, Prisma, worker Playwright, upload/result storage
frontend/  Dashboard Next.js
```

## Instalasi

### 1. Clone repository

```bash
git clone <url-repository>
cd Ai_ffilliate
```

### 2. Install dependency backend

```bash
cd backend
npm install
npx playwright install
```

### 3. Buat file environment backend

Buat file `backend/.env`:

```env
DATABASE_URL="file:./dev.db"
PORT=3001
REDIS_URL="redis://localhost:6379"

# Opsional: notifikasi/upload via Telegram
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""

# Worker bot
BOT_HEADLESS=true
BOT_CONCURRENCY=5
LIMIT_RESET_HOURS=24
```

> File `.env`, database lokal, upload, result, debug, dan data session tidak ikut di-commit karena sudah masuk `.gitignore`.

### 4. Siapkan database

```bash
npx prisma db push
```

### 5. Install dependency frontend

```bash
cd ../frontend
npm install
```

## Menjalankan Aplikasi

### Backend API dan worker

Pastikan Redis sudah berjalan, lalu jalankan:

```bash
cd backend
npm run dev:all
```

Backend akan berjalan di:

```text
http://localhost:3001
```

Jika ingin menjalankan terpisah:

```bash
npm run dev
npm run worker
```

### Frontend dashboard

```bash
cd frontend
npm run dev
```

Frontend akan berjalan di:

```text
http://localhost:3000
```

## Build Production

### Frontend

```bash
cd frontend
npm run build
npm run start
```

### Backend

Project backend saat ini dijalankan langsung dengan `ts-node`. Untuk production, gunakan process manager seperti PM2 dan pastikan Redis serta `.env` sudah tersedia.

## Catatan Keamanan Repository

File berikut sengaja diabaikan oleh Git:

- `.env` dan semua variasinya
- `node_modules/`
- `.next/`, build output, cache, log
- database SQLite lokal Prisma
- upload, result, debug screenshot/media
- data session, cookies, dan storage state browser
- file Markdown catatan internal selain `README.md`
- konfigurasi lokal AI assistant/editor
