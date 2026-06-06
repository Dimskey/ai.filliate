import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { Worker } from 'bullmq';
import { chromium } from 'playwright-extra';
import stealth from 'puppeteer-extra-plugin-stealth';
import TelegramBot from 'node-telegram-bot-api';
import { prisma } from './lib/prisma';
import { taskQueue, accountResetQueue } from './lib/queue';
import { getManualLoginBrowserOptions, DESKTOP_VIEWPORT } from './config/browser';
import { uploadsDir, resultsDir, sessionsDir, debugDir, ensureAppDirectories } from './config/paths';
import { redisConnectionOpts } from './config/redis';
import { LIMIT_RESET_HOURS } from './config/env';
import { addTaskEvent } from './lib/taskEvents';
import { dispatchBatch, BatchImageInput, DispatchBatchInput } from './modules/uploads/batch.service';

chromium.use(stealth());

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// ─── File Upload Config ───────────────────────────────────────
ensureAppDirectories();

// Serve result videos statically so they can be downloaded
app.use('/results', express.static(resultsDir));
app.use('/debug', express.static(debugDir));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  },
});
const upload = multer({ storage });

const TELEGRAM_UPLOAD_SESSION_TIMEOUT_MS = 60 * 60 * 1000;


type TelegramUploadStep = 'waiting_video' | 'waiting_prompt' | 'waiting_images';

type TelegramUploadSession = {
  step: TelegramUploadStep;
  videoPath?: string;
  prompt?: string;
  imagePaths: string[];
  imageNames: string[];
  createdAt: number;
};

const telegramUploadSessions = new Map<number, TelegramUploadSession>();

async function ensureAccountResetTimer(accountId: string) {
  const account = await prisma.account.findUnique({
    where: { id: accountId },
    select: { id: true, limitSisa: true, limitResetAt: true },
  });
  if (!account) return;
  if (account.limitSisa > 0) return;

  if (!account.limitResetAt || account.limitResetAt.getTime() <= Date.now()) {
    const resetAt = new Date(Date.now() + LIMIT_RESET_HOURS * 60 * 60 * 1000);
    await prisma.account.update({
      where: { id: accountId },
      data: { limitResetAt: resetAt },
    });

    await accountResetQueue.add(
      'reset-limit',
      { accountId },
      {
        delay: LIMIT_RESET_HOURS * 60 * 60 * 1000,
        removeOnComplete: 50,
        removeOnFail: 100,
      }
    );
  }
}


function cleanupExpiredTelegramSession(chatId: number) {
  const state = telegramUploadSessions.get(chatId);
  if (!state) return;
  if (Date.now() - state.createdAt > TELEGRAM_UPLOAD_SESSION_TIMEOUT_MS) {
    for (const filePath of [state.videoPath, ...state.imagePaths]) {
      if (!filePath) continue;
      fs.promises.unlink(filePath).catch(() => undefined);
    }
    telegramUploadSessions.delete(chatId);
  }
}

async function clearTelegramSession(chatId: number, deleteFiles: boolean) {
  const state = telegramUploadSessions.get(chatId);
  if (!state) return;
  if (deleteFiles) {
    for (const filePath of [state.videoPath, ...state.imagePaths]) {
      if (!filePath) continue;
      await fs.promises.unlink(filePath).catch(() => undefined);
    }
  }
  telegramUploadSessions.delete(chatId);
}

function isAllowedTelegramChat(chatId: number, allowedChatId?: string) {
  if (!allowedChatId) return false;
  return String(chatId) === String(allowedChatId);
}

function startTelegramUploadBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const allowedChatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || token === 'your_bot_token_here') return;
  if (!allowedChatId || allowedChatId === 'your_chat_id_here') return;

  const bot = new TelegramBot(token, {
    polling: {
      interval: 300,
      autoStart: true,
      params: {
        timeout: 30,
      },
    },
  });

  bot.on('polling_error', (error: any) => {
    const message = String(error?.message || '');
    const code = String(error?.code || '');
    const transient = code === 'EFATAL' || message.includes('ECONNRESET') || message.includes('ETELEGRAM: 502') || message.includes('socket hang up');
    if (transient) {
      console.warn(`⚠️ Telegram polling transient error: ${message}`);
      return;
    }
    console.error('❌ Telegram polling error:', error);
  });

  bot.on('error', (error: any) => {
    const message = String(error?.message || '');
    if (message.includes('ECONNRESET')) {
      console.warn(`⚠️ Telegram bot transient socket error: ${message}`);
      return;
    }
    console.error('❌ Telegram bot error:', error);
  });

  bot.onText(/^\/help$/, async (msg) => {
    if (!isAllowedTelegramChat(msg.chat.id, allowedChatId)) return;
    await bot.sendMessage(msg.chat.id, [
      'Commands:',
      '/upload - mulai upload studio via Telegram',
      '/status - lihat progress upload Telegram aktif',
      '/done - submit batch setelah video+prompt+gambar lengkap',
      '/cancel - batal upload aktif',
    ].join('\n'));
  });

  bot.onText(/^\/upload$/, async (msg) => {
    if (!isAllowedTelegramChat(msg.chat.id, allowedChatId)) return;
    cleanupExpiredTelegramSession(msg.chat.id);
    await clearTelegramSession(msg.chat.id, true);
    telegramUploadSessions.set(msg.chat.id, {
      step: 'waiting_video',
      imagePaths: [],
      imageNames: [],
      createdAt: Date.now(),
    });
    await bot.sendMessage(msg.chat.id,
      'Upload Studio Telegram dimulai.\n1) Kirim 1 video master.\n2) Kirim prompt text.\n3) Kirim 1-20 gambar produk.\n4) Ketik /done untuk submit atau /cancel untuk batal.'
    );
  });

  bot.onText(/^\/cancel$/, async (msg) => {
    if (!isAllowedTelegramChat(msg.chat.id, allowedChatId)) return;
    await clearTelegramSession(msg.chat.id, true);
    await bot.sendMessage(msg.chat.id, 'Upload dibatalkan dan file temporary dibersihkan.');
  });

  bot.onText(/^\/status$/, async (msg) => {
    if (!isAllowedTelegramChat(msg.chat.id, allowedChatId)) return;
    cleanupExpiredTelegramSession(msg.chat.id);
    const state = telegramUploadSessions.get(msg.chat.id);
    if (!state) {
      await bot.sendMessage(msg.chat.id, 'Tidak ada sesi upload aktif. Ketik /upload untuk mulai.');
      return;
    }
    await bot.sendMessage(msg.chat.id,
      [
        `Step: ${state.step}`,
        `Video: ${state.videoPath ? 'yes' : 'no'}`,
        `Prompt: ${state.prompt ? 'yes' : 'no'}`,
        `Images: ${state.imagePaths.length}/20`,
      ].join('\n')
    );
  });

  bot.onText(/^\/done$/, async (msg) => {
    if (!isAllowedTelegramChat(msg.chat.id, allowedChatId)) return;
    cleanupExpiredTelegramSession(msg.chat.id);
    const state = telegramUploadSessions.get(msg.chat.id);
    if (!state) {
      await bot.sendMessage(msg.chat.id, 'Tidak ada sesi upload aktif. Ketik /upload untuk mulai.');
      return;
    }
    if (!state.videoPath || !state.prompt || state.imagePaths.length === 0) {
      await bot.sendMessage(msg.chat.id, 'Data belum lengkap. Pastikan video, prompt, dan minimal 1 gambar sudah dikirim.');
      return;
    }

    try {
      const result = await dispatchBatch({
        videoPath: state.videoPath,
        images: state.imagePaths.map((p, idx) => ({ path: p, originalname: state.imageNames[idx] || `image-${idx + 1}` })),
        prompt: state.prompt,
        source: 'telegram',
        sourceMeta: { chatId: msg.chat.id, username: msg.from?.username || null },
      });

      telegramUploadSessions.delete(msg.chat.id);
      await bot.sendMessage(msg.chat.id,
        `Batch dikirim: ${result.tasks.length} task dibuat.\nAkun aktif: ${result.assignedAccounts}\nBatch ID: ${result.batchId}\nPantau progress di Dashboard/Task Monitor.`
      );
    } catch (error: any) {
      await bot.sendMessage(msg.chat.id, `Gagal membuat task: ${error?.message || 'Unknown error'}`);
    }
  });

  bot.on('message', async (msg) => {
    if (!isAllowedTelegramChat(msg.chat.id, allowedChatId)) return;
    if (!msg.text && !msg.photo && !msg.video && !msg.document) return;
    if (msg.text?.startsWith('/')) return;

    cleanupExpiredTelegramSession(msg.chat.id);
    const state = telegramUploadSessions.get(msg.chat.id);
    if (!state) {
      await bot.sendMessage(msg.chat.id, 'Ketik /upload dulu untuk mulai Upload Studio via Telegram.');
      return;
    }

    try {
      if (state.step === 'waiting_video') {
        const fileId = msg.video?.file_id || (msg.document?.mime_type?.startsWith('video/') ? msg.document.file_id : undefined);
        if (!fileId) {
          await bot.sendMessage(msg.chat.id, 'File ini bukan video. Kirim 1 video master terlebih dahulu.');
          return;
        }

        const downloadedPath = await bot.downloadFile(fileId, uploadsDir);
        state.videoPath = downloadedPath;
        state.step = 'waiting_prompt';
        telegramUploadSessions.set(msg.chat.id, state);
        await bot.sendMessage(msg.chat.id, 'Video diterima. Sekarang kirim prompt text.');
        return;
      }

      if (state.step === 'waiting_prompt') {
        if (!msg.text || !msg.text.trim()) {
          await bot.sendMessage(msg.chat.id, 'Prompt harus berupa text. Silakan kirim ulang prompt.');
          return;
        }
        state.prompt = msg.text.trim();
        state.step = 'waiting_images';
        telegramUploadSessions.set(msg.chat.id, state);
        await bot.sendMessage(msg.chat.id, 'Prompt diterima. Sekarang kirim 1-20 gambar produk, lalu ketik /done.');
        return;
      }

      if (state.step === 'waiting_images') {
        if (state.imagePaths.length >= 20) {
          await bot.sendMessage(msg.chat.id, 'Maksimal 20 gambar. Ketik /done untuk submit atau /cancel.');
          return;
        }

        const photoFileId = msg.photo?.length ? msg.photo[msg.photo.length - 1].file_id : undefined;
        const docImageFileId = msg.document?.mime_type?.startsWith('image/') ? msg.document.file_id : undefined;
        const fileId = photoFileId || docImageFileId;
        if (!fileId) {
          await bot.sendMessage(msg.chat.id, 'File ini bukan gambar. Kirim gambar produk atau ketik /done.');
          return;
        }

        const downloadedPath = await bot.downloadFile(fileId, uploadsDir);
        state.imagePaths.push(downloadedPath);
        state.imageNames.push(msg.document?.file_name || `telegram-image-${state.imagePaths.length}`);
        telegramUploadSessions.set(msg.chat.id, state);
        await bot.sendMessage(msg.chat.id, `Gambar diterima (${state.imagePaths.length}/20). Kirim lagi atau /done.`);
      }
    } catch (error: any) {
      await bot.sendMessage(msg.chat.id, `Gagal memproses file: ${error?.message || 'Unknown error'}`);
    }
  });

  console.log('📲 Telegram upload wizard bot started (polling mode).');
}

type StorageType = 'upload' | 'result' | 'debug';

type CleanupCandidate = {
  type: StorageType;
  taskId?: string;
  path: string;
  bytes: number;
  reason: string;
};

function isInsideDir(baseDir: string, targetPath: string): boolean {
  const baseResolved = path.resolve(baseDir) + path.sep;
  const targetResolved = path.resolve(targetPath);
  return targetResolved.startsWith(baseResolved);
}

function toAbsoluteFromBase(baseDir: string, filePathOrName: string): string {
  if (path.isAbsolute(filePathOrName)) return filePathOrName;
  return path.resolve(baseDir, filePathOrName);
}

async function safeUnlink(baseDir: string, filePathOrName: string): Promise<boolean> {
  const absolutePath = toAbsoluteFromBase(baseDir, filePathOrName);
  if (!isInsideDir(baseDir, absolutePath)) {
    throw new Error(`Unsafe delete path blocked: ${absolutePath}`);
  }
  try {
    await fs.promises.unlink(absolutePath);
    return true;
  } catch (error: any) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

function getFileSizeSafe(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function listFilesWithSizeSafe(baseDir: string): Array<{ path: string; size: number; mtimeMs: number }> {
  if (!fs.existsSync(baseDir)) return [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const files: Array<{ path: string; size: number; mtimeMs: number }> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = path.join(baseDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      files.push({ path: fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
    } catch {
      continue;
    }
  }
  return files;
}

async function getStorageStats() {
  const uploads = listFilesWithSizeSafe(uploadsDir);
  const results = listFilesWithSizeSafe(resultsDir);
  const debug = listFilesWithSizeSafe(debugDir);
  const sum = (arr: Array<{ size: number }>) => arr.reduce((acc, x) => acc + x.size, 0);

  return {
    uploads: { files: uploads.length, bytes: sum(uploads) },
    results: { files: results.length, bytes: sum(results) },
    debug: { files: debug.length, bytes: sum(debug) },
    totalBytes: sum(uploads) + sum(results) + sum(debug),
  };
}

async function buildCleanupCandidates(opts: {
  uploadsDays: number;
  resultsDays: number;
  debugDays: number;
  includeUploads: boolean;
  includeResults: boolean;
  includeDebug: boolean;
}) {
  const now = Date.now();
  const uploadsThreshold = now - opts.uploadsDays * 24 * 60 * 60 * 1000;
  const resultsThreshold = now - opts.resultsDays * 24 * 60 * 60 * 1000;
  const debugThreshold = now - opts.debugDays * 24 * 60 * 60 * 1000;

  const candidates: CleanupCandidate[] = [];
  const tasks = await prisma.task.findMany({
    select: {
      id: true,
      status: true,
      updatedAt: true,
      finishedAt: true,
      masterVideoPath: true,
      imagePath: true,
      resultVideoPath: true,
      errorScreenshotPath: true,
    },
  });

  const activeVideoPaths = new Set(
    tasks.filter((t) => t.status === 'Pending' || t.status === 'Processing').map((t) => path.resolve(t.masterVideoPath))
  );

  if (opts.includeUploads) {
    for (const task of tasks) {
      if (!['Done', 'Error', 'Limit'].includes(task.status)) continue;
      if (task.updatedAt.getTime() >= uploadsThreshold) continue;

      const imageAbs = path.resolve(task.imagePath);
      if (isInsideDir(uploadsDir, imageAbs) && fs.existsSync(imageAbs)) {
        candidates.push({
          type: 'upload',
          taskId: task.id,
          path: imageAbs,
          bytes: getFileSizeSafe(imageAbs),
          reason: `Task ${task.status} older than ${opts.uploadsDays} day(s)`,
        });
      }

      const videoAbs = path.resolve(task.masterVideoPath);
      if (!activeVideoPaths.has(videoAbs) && isInsideDir(uploadsDir, videoAbs) && fs.existsSync(videoAbs)) {
        candidates.push({
          type: 'upload',
          taskId: task.id,
          path: videoAbs,
          bytes: getFileSizeSafe(videoAbs),
          reason: `Shared master video no longer used by active task and older than ${opts.uploadsDays} day(s)`,
        });
      }
    }
  }

  if (opts.includeResults) {
    for (const task of tasks) {
      if (task.status !== 'Done' || !task.resultVideoPath) continue;
      const baseDate = task.finishedAt ?? task.updatedAt;
      if (baseDate.getTime() >= resultsThreshold) continue;

      const resultAbs = path.resolve(task.resultVideoPath);
      if (isInsideDir(resultsDir, resultAbs) && fs.existsSync(resultAbs)) {
        candidates.push({
          type: 'result',
          taskId: task.id,
          path: resultAbs,
          bytes: getFileSizeSafe(resultAbs),
          reason: `Done task result older than ${opts.resultsDays} day(s)`,
        });
      }
    }
  }

  if (opts.includeDebug) {
    for (const task of tasks) {
      if (!task.errorScreenshotPath || task.status === 'Processing') continue;
      if (task.updatedAt.getTime() >= debugThreshold) continue;

      const debugAbs = toAbsoluteFromBase(debugDir, task.errorScreenshotPath);
      if (isInsideDir(debugDir, debugAbs) && fs.existsSync(debugAbs)) {
        candidates.push({
          type: 'debug',
          taskId: task.id,
          path: debugAbs,
          bytes: getFileSizeSafe(debugAbs),
          reason: `Debug screenshot older than ${opts.debugDays} day(s)`,
        });
      }
    }

    const knownDebug = new Set(candidates.filter((c) => c.type === 'debug').map((c) => path.resolve(c.path)));
    for (const file of listFilesWithSizeSafe(debugDir)) {
      if (file.mtimeMs >= debugThreshold) continue;
      if (knownDebug.has(path.resolve(file.path))) continue;
      candidates.push({
        type: 'debug',
        path: file.path,
        bytes: file.size,
        reason: `Orphan debug file older than ${opts.debugDays} day(s)`,
      });
    }
  }

  const dedup = new Map<string, CleanupCandidate>();
  for (const c of candidates) {
    const key = `${c.type}:${path.resolve(c.path)}`;
    if (!dedup.has(key)) dedup.set(key, c);
  }
  return Array.from(dedup.values());
}

// ─── Health Check ─────────────────────────────────────────────
app.get('/', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    message: '🚀 AI Video Affiliate Automator API is running!',
    endpoints: {
      'POST /api/upload-batch': 'Upload 1 video + N images to create N tasks',
      'GET /api/tasks': 'List all tasks and their statuses',
      'GET /api/accounts': 'List all bot accounts',
      'POST /api/accounts': 'Add a new bot account',
    },
  });
});

app.get('/api/storage/stats', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json(await getStorageStats());
  } catch (error) {
    console.error('Storage stats error:', error);
    res.status(500).json({ error: 'Failed to get storage stats' });
  }
});

app.get('/api/storage/cleanup-preview', async (req: Request, res: Response): Promise<void> => {
  try {
    const uploadsDays = Number(req.query.uploadsDays ?? 3);
    const resultsDays = Number(req.query.resultsDays ?? 14);
    const debugDays = Number(req.query.debugDays ?? 7);
    const includeUploads = req.query.includeUploads !== 'false';
    const includeResults = req.query.includeResults !== 'false';
    const includeDebug = req.query.includeDebug !== 'false';

    const items = await buildCleanupCandidates({
      uploadsDays,
      resultsDays,
      debugDays,
      includeUploads,
      includeResults,
      includeDebug,
    });

    const summarize = (type: StorageType) => {
      const filtered = items.filter((i) => i.type === type);
      return {
        files: filtered.length,
        bytes: filtered.reduce((acc, x) => acc + x.bytes, 0),
      };
    };

    const uploads = summarize('upload');
    const results = summarize('result');
    const debug = summarize('debug');

    res.json({
      uploads,
      results,
      debug,
      totalBytes: uploads.bytes + results.bytes + debug.bytes,
      items,
    });
  } catch (error) {
    console.error('Cleanup preview error:', error);
    res.status(500).json({ error: 'Failed to build cleanup preview' });
  }
});

app.post('/api/storage/cleanup', async (req: Request, res: Response): Promise<void> => {
  try {
    const uploadsDays = Number(req.body?.uploadsDays ?? 3);
    const resultsDays = Number(req.body?.resultsDays ?? 14);
    const debugDays = Number(req.body?.debugDays ?? 7);
    const includeUploads = req.body?.includeUploads !== false;
    const includeResults = req.body?.includeResults !== false;
    const includeDebug = req.body?.includeDebug !== false;

    const items = await buildCleanupCandidates({
      uploadsDays,
      resultsDays,
      debugDays,
      includeUploads,
      includeResults,
      includeDebug,
    });

    let deletedFiles = 0;
    let deletedBytes = 0;
    let failedFiles = 0;

    for (const item of items) {
      try {
        const baseDir = item.type === 'upload' ? uploadsDir : item.type === 'result' ? resultsDir : debugDir;
        const deleted = await safeUnlink(baseDir, item.path);
        if (!deleted) continue;
        deletedFiles += 1;
        deletedBytes += item.bytes;

        if (item.taskId) {
          if (item.type === 'upload') {
            await prisma.task.update({ where: { id: item.taskId }, data: { inputFilesCleanedAt: new Date() } });
          } else if (item.type === 'result') {
            await prisma.task.update({ where: { id: item.taskId }, data: { resultFileCleanedAt: new Date() } });
          } else {
            await prisma.task.update({ where: { id: item.taskId }, data: { debugFilesCleanedAt: new Date() } });
          }
          await addTaskEvent(item.taskId, 'info', `Storage cleanup deleted ${item.type} file`, 'Cleanup', {
            path: item.path,
            reason: item.reason,
          });
        }
      } catch (error) {
        failedFiles += 1;
        console.error(`Cleanup failed for ${item.path}:`, error);
      }
    }

    res.json({
      success: true,
      deletedFiles,
      deletedBytes,
      failedFiles,
      candidateCount: items.length,
      message: `Cleanup completed. Deleted ${deletedFiles} file(s).`,
    });
  } catch (error) {
    console.error('Cleanup execution error:', error);
    res.status(500).json({ error: 'Failed to execute cleanup' });
  }
});

// ─── Upload Batch: 1 Video + N Images = N Tasks ──────────────
app.post(
  '/api/upload-batch',
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'images', maxCount: 20 },
  ]),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const files = req.files as { [fieldname: string]: Express.Multer.File[] };
      const prompt = req.body.prompt as string;

      if (!files?.video || files.video.length === 0) {
        res.status(400).json({ error: 'Video file is required' });
        return;
      }
      if (!files?.images || files.images.length === 0) {
        res.status(400).json({ error: 'At least 1 image is required' });
        return;
      }
      if (!prompt) {
        res.status(400).json({ error: 'Prompt is required' });
        return;
      }

      const videoPath = files.video[0].path;
      const images = files.images.map((image) => ({ path: image.path, originalname: image.originalname }));
      const batchResult = await dispatchBatch({
        videoPath,
        images,
        prompt,
        source: 'web',
      });

      res.json({
        success: true,
        message: `✅ Dispatched ${batchResult.tasks.length} tasks across ${batchResult.assignedAccounts} account(s)`,
        tasks: batchResult.tasks,
        batchId: batchResult.batchId,
      });
    } catch (error) {
      console.error('Upload batch error:', error);
      const message = (error as Error)?.message || 'Internal Server Error';
      if (message.includes('No available bot accounts')) {
        res.status(503).json({ error: message });
        return;
      }
      res.status(500).json({ error: message });
    }
  }
);

// ─── Get All Tasks ────────────────────────────────────────────
app.get('/api/tasks', async (_req: Request, res: Response): Promise<void> => {
  try {
    const tasks = await prisma.task.findMany({
      include: {
        assignedAccount: { select: { email: true } },
        events: {
          orderBy: { createdAt: 'desc' },
          take: 3,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(tasks);
  } catch (error) {
    console.error('Get tasks error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/tasks/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const task = await prisma.task.findUnique({
      where: { id },
      include: {
        assignedAccount: {
          select: {
            id: true,
            email: true,
            sessionStatus: true,
            limitSisa: true,
            statusAktif: true,
          },
        },
        events: {
          orderBy: { createdAt: 'desc' },
          take: 100,
        },
      },
    });

    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    res.json(task);
  } catch (error) {
    console.error('Get task detail error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Retry Failed Task ────────────────────────────────────────
app.post('/api/tasks/:id/retry', async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    
    const task = await prisma.task.findUnique({ where: { id } });
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    
    if (task.status !== 'Error' && task.status !== 'Limit') {
      res.status(400).json({ error: 'Only tasks with Error or Limit status can be retried' });
      return;
    }
    
    if (!task.accountId) {
      res.status(400).json({ error: 'Task has no assigned account' });
      return;
    }

    // Find a new available account for retry
    const availableAccount = await prisma.account.findFirst({
      where: { statusAktif: true, limitSisa: { gt: 0 } },
      orderBy: { limitSisa: 'desc' },
    });

    if (!availableAccount) {
      res.status(400).json({ error: 'No active accounts with remaining limit available for retry' });
      return;
    }

    // Update status and new accountId
    await prisma.task.update({
      where: { id },
      data: {
        status: 'Pending',
        accountId: availableAccount.id,
        currentStep: 'Queued',
        errorType: null,
        errorMessage: null,
        errorScreenshotPath: null,
        startedAt: null,
        finishedAt: null,
        lastHeartbeatAt: null,
        retryCount: { increment: 1 },
      },
    });

    await addTaskEvent(id, 'info', 'Task queued for retry', 'Queued', {
      previousStatus: task.status,
      assignedAccountId: availableAccount.id,
    });

    // Re-add to queue
    await taskQueue.add('render-video', {
      taskId: task.id,
      videoPath: task.masterVideoPath,
      imagePath: task.imagePath,
      prompt: task.prompt,
      accountId: availableAccount.id,
    });

    res.json({ success: true, message: 'Task queued for retry' });
  } catch (error) {
    console.error('Retry task error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/tasks/reset-stuck', async (_req: Request, res: Response): Promise<void> => {
  try {
    const threshold = new Date(Date.now() - 15 * 60 * 1000);
    const stuckTasks = await prisma.task.findMany({
      where: {
        status: 'Processing',
        OR: [
          { lastHeartbeatAt: { lt: threshold } },
          { lastHeartbeatAt: null, updatedAt: { lt: threshold } },
        ],
      },
      select: { id: true },
    });

    if (stuckTasks.length === 0) {
      res.json({ success: true, resetCount: 0, message: 'No stuck tasks found.' });
      return;
    }

    const ids = stuckTasks.map((t) => t.id);

    await prisma.task.updateMany({
      where: { id: { in: ids } },
      data: {
        status: 'Error',
        currentStep: 'Failed',
        errorType: 'WorkerStuck',
        errorMessage: 'Task did not update heartbeat for more than 15 minutes. Worker may have stopped or browser got stuck.',
        finishedAt: new Date(),
      },
    });

    await Promise.all(ids.map((taskId) => addTaskEvent(taskId, 'error', 'Task marked as stuck by reset endpoint', 'Failed')));

    res.json({ success: true, resetCount: ids.length, message: `Reset ${ids.length} stuck task(s).` });
  } catch (error) {
    console.error('Reset stuck tasks error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Clear All Tasks ──────────────────────────────────────────
app.delete('/api/tasks', async (req: Request, res: Response): Promise<void> => {
  try {
    const deleteFiles = req.query.deleteFiles === 'true';

    if (deleteFiles) {
      const items = await buildCleanupCandidates({
        uploadsDays: 0,
        resultsDays: 0,
        debugDays: 0,
        includeUploads: true,
        includeResults: true,
        includeDebug: true,
      });
      for (const item of items) {
        const baseDir = item.type === 'upload' ? uploadsDir : item.type === 'result' ? resultsDir : debugDir;
        await safeUnlink(baseDir, item.path).catch(() => undefined);
      }
    }

    // 1. Obliterate (completely wipe) the queue in Redis
    await taskQueue.obliterate({ force: true });
    
    // 2. Delete all records from SQLite
    await prisma.task.deleteMany({});
    
    res.json({ success: true, message: deleteFiles ? 'All tasks, queues, and eligible files have been cleared.' : 'All tasks and queues have been cleared.' });
  } catch (error) {
    console.error('Clear tasks error:', error);
    res.status(500).json({ error: 'Failed to clear tasks' });
  }
});

// ─── Get All Accounts ─────────────────────────────────────────
app.get('/api/accounts', async (_req: Request, res: Response): Promise<void> => {
  try {
    const accounts = await prisma.account.findMany({
      select: {
        id: true,
        email: true,
        limitSisa: true,
        limitResetAt: true,
        statusAktif: true,
        sessionStatus: true,
        sessionCheckedAt: true,
        lastLoginRequiredAt: true,
        lastSuccessfulRunAt: true,
        lastSessionError: true,
        profilePath: true,
        createdAt: true,
        _count: { select: { tasks: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(accounts);
  } catch (error) {
    console.error('Get accounts error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/accounts/:id/check-session', async (req: Request, res: Response): Promise<void> => {
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | null = null;
  try {
    const id = req.params.id as string;
    const account = await prisma.account.findUnique({ where: { id } });
    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    const userDataDir = path.join(sessionsDir, `profile-${account.email}`);

    await prisma.account.update({
      where: { id },
      data: { sessionStatus: 'Checking', sessionCheckedAt: new Date() },
    });

    context = await chromium.launchPersistentContext(userDataDir, getManualLoginBrowserOptions());

    const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await page.goto('https://gemini.google.com/app', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);

    const isLoggedOut = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a'));
      return links.some((a) => (a.href && a.href.includes('ServiceLogin')) || (a.textContent && a.textContent.trim() === 'Sign in'));
    });

    if (isLoggedOut || page.url().includes('accounts.google.com') || page.url().includes('signin')) {
      await prisma.account.update({
        where: { id },
        data: {
          sessionStatus: 'LoginRequired',
          lastLoginRequiredAt: new Date(),
          sessionCheckedAt: new Date(),
          lastSessionError: 'Session expired or login required',
          profilePath: userDataDir,
        },
      });

      try {
        await page.waitForFunction(() => {
          return window.location.href.includes('gemini.google.com/app') &&
            !document.querySelector('a[href*="ServiceLogin"]') &&
            !!document.querySelector('[aria-label="Enter a prompt here"], .ql-editor, [contenteditable="true"]');
        }, { timeout: 10 * 60 * 1000 });

        await prisma.account.update({
          where: { id },
          data: {
            sessionStatus: 'Valid',
            sessionCheckedAt: new Date(),
            lastSessionError: null,
            profilePath: userDataDir,
          },
        });
        res.json({ success: true, sessionStatus: 'Valid', message: 'Manual login completed and Gemini chat interface loaded successfully' });
        return;
      } catch {
        res.status(400).json({ success: false, sessionStatus: 'LoginRequired', message: 'Session expired. Manual login is required. Login window timed out after 10 minutes.' });
        return;
      }
    }

    await prisma.account.update({
      where: { id },
      data: {
        sessionStatus: 'Valid',
        sessionCheckedAt: new Date(),
        lastSessionError: null,
        profilePath: userDataDir,
      },
    });
    res.json({ success: true, sessionStatus: 'Valid', message: 'Gemini chat interface loaded successfully' });
  } catch (error: any) {
    console.error('Check session error:', error);
    const id = req.params.id as string;
    await prisma.account.update({
      where: { id },
      data: {
        sessionStatus: 'Error',
        sessionCheckedAt: new Date(),
        lastSessionError: error?.message || 'Failed to check session',
      },
    }).catch(() => undefined);
    res.status(500).json({ error: 'Failed to check account session' });
  } finally {
    await context?.close().catch(() => undefined);
  }
});

// ─── Add a New Account ────────────────────────────────────────
app.post('/api/accounts', async (req: Request, res: Response): Promise<void> => {
  try {
    const { email } = req.body;

    if (!email) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }

    const account = await prisma.account.create({
      data: {
        email,
        sessionCookie: '[]', 
        limitSisa: 3,
        statusAktif: true,
        sessionStatus: 'Unknown',
      },
    });

    res.json({ success: true, account });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      res.status(409).json({ error: 'Account with this email already exists' });
      return;
    }
    console.error('Add account error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Edit Account ─────────────────────────────────────────────
app.put('/api/accounts/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { email, limitSisa, statusAktif } = req.body;

    const updatedAccount = await prisma.account.update({
      where: { id: id as string },
      data: {
        ...(email && { email: email as string }),
        ...(limitSisa !== undefined && { limitSisa: Number(limitSisa) }),
        ...(statusAktif !== undefined && { statusAktif: Boolean(statusAktif) }),
      },
    });

    res.json({ success: true, account: updatedAccount });
  } catch (error) {
    console.error('Edit account error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Delete Account ───────────────────────────────────────────
app.delete('/api/accounts/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;

    // 1. Unlink the account from tasks so we don't violate foreign key constraints
    await prisma.task.updateMany({
      where: { accountId: id },
      data: { accountId: null }
    });

    // 2. Delete the account
    await prisma.account.delete({
      where: { id },
    });

    res.json({ success: true, message: 'Account deleted successfully' });
  } catch (error) {
    console.error('Delete account error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Reset Daily Limits (manual trigger for now) ──────────────
app.post('/api/accounts/reset-limits', async (_req: Request, res: Response): Promise<void> => {
  try {
    await prisma.account.updateMany({
      data: { limitSisa: 3, limitResetAt: null },
    });
    res.json({ success: true, message: 'All account limits reset to 3' });
  } catch (error) {
    console.error('Reset limits error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Precise Limit Reset Timer ─────────────────────────────────
// This worker listens for delayed jobs and restores account limit after configured reset window.
const resetWorker = new Worker('account-reset', async (job) => {
  const { accountId } = job.data;
  try {
    await prisma.account.update({
      where: { id: accountId },
      data: { limitSisa: 3, limitResetAt: null },
    });
    console.log(`\n⏳ [TIMER] Reset window passed (${LIMIT_RESET_HOURS}h). Limit for account ${accountId} is fully restored to 3.`);
  } catch (error) {
    console.error(`❌ [TIMER] Failed to reset limit for account ${accountId}:`, error);
  }
}, { connection: redisConnectionOpts });

// ─── Start Server ─────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  startTelegramUploadBot();
  console.log(`\n🚀 Server is running on http://localhost:${PORT}`);
  console.log(`📋 API docs available at http://localhost:${PORT}/\n`);
});
