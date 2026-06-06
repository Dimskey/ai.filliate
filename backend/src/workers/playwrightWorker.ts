import { Worker, Job, Queue } from 'bullmq';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { chromium } from 'playwright-extra';
import stealth from 'puppeteer-extra-plugin-stealth';

chromium.use(stealth());
import { PrismaClient } from '@prisma/client';
import TelegramBot from 'node-telegram-bot-api';
import { BOT_CONCURRENCY, BOT_HEADLESS, LIMIT_RESET_HOURS } from '../config/env';
import { getDesktopBrowserOptions, DESKTOP_VIEWPORT } from '../config/browser';
import { redisConnectionOpts } from '../config/redis';
import { sessionsDir, resultsDir, debugDir, ensureAppDirectories } from '../config/paths';
import { classifyWorkerError, ErrorType } from './gemini/errors';
import { GEMINI_URL } from './gemini/selectors';

dotenv.config();

const prisma = new PrismaClient();
const TASK_STEPS = {
  QUEUED: 'Queued',
  STARTING: 'Starting Worker',
  OPENING_GEMINI: 'Opening Gemini',
  CHECKING_SESSION: 'Checking Session',
  WAITING_LOGIN: 'Waiting Manual Login',
  LOADING_CHAT: 'Loading Chat Interface',
  UPLOADING: 'Uploading Files',
  SENDING_PROMPT: 'Sending Prompt',
  WAITING_GENERATION: 'Waiting Generation',
  DOWNLOADING: 'Downloading Result',
  NOTIFYING: 'Sending Notification',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
} as const;

// ─── Telegram Bot Setup ───────────────────────────────────────
const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
const telegramChatId = process.env.TELEGRAM_CHAT_ID;
const bot = telegramToken && telegramToken !== "your_bot_token_here" ? new TelegramBot(telegramToken, { polling: false }) : null;

async function sendTelegramSuccess(taskId: string, accountIdentifier: string, prompt: string, videoPath: string) {
  if (!bot || !telegramChatId || telegramChatId === 'your_chat_id_here') return;
  try {
    const sanitize = (value: string) => value.replace(/[_*`\[\]()~>#+\-=|{}.!]/g, '\\$&');
    const maxPromptChars = 350;
    const shortPrompt = prompt.length > maxPromptChars ? `${prompt.slice(0, maxPromptChars - 3)}...` : prompt;
    const message = `🎉 *Task Berhasil!*\n\n*Task ID:* \`${sanitize(taskId)}\`\n*Account:* \`${sanitize(accountIdentifier)}\`\n*Prompt:* _${sanitize(shortPrompt)}_\n\nBerikut adalah video hasilnya:`;
    if (fs.existsSync(videoPath)) {
      // It can take a bit to upload large videos, but BullMQ worker can handle async well
      await bot.sendVideo(telegramChatId, videoPath, { caption: message, parse_mode: 'Markdown' });
      console.log(`   📲 Success notification with video sent to Telegram.`);
    } else {
      await bot.sendMessage(telegramChatId, message, { parse_mode: 'Markdown' });
    }
  } catch (err) {
    console.error('   ⚠️ Failed to send Telegram success notification:', err);
  }
}

const resetQueue = new Queue('account-reset', { connection: redisConnectionOpts });

// ─── Directories ──────────────────────────────────────────────
ensureAppDirectories();

async function addTaskEvent(taskId: string, level: 'info' | 'warning' | 'error', message: string, step?: string, metadata?: unknown) {
  await prisma.taskEvent.create({
    data: {
      taskId,
      level,
      step,
      message,
      metadata: metadata ? JSON.stringify(metadata) : null,
    },
  });
}

async function updateTaskProgress(taskId: string, step: string, data?: Partial<{ status: string; heartbeat: boolean }>) {
  await prisma.task.update({
    where: { id: taskId },
    data: {
      currentStep: step,
      ...(data?.status ? { status: data.status } : {}),
      ...(data?.heartbeat ? { lastHeartbeatAt: new Date() } : {}),
    },
  });
}

async function updateAccountSession(accountId: string, sessionStatus: string, data?: Partial<{ message: string; profilePath: string; loginRequired: boolean; successfulRun: boolean }>) {
  await prisma.account.update({
    where: { id: accountId },
    data: {
      sessionStatus,
      sessionCheckedAt: new Date(),
      ...(data?.message === undefined ? {} : { lastSessionError: data.message }),
      ...(data?.profilePath ? { profilePath: data.profilePath } : {}),
      ...(data?.loginRequired ? { lastLoginRequiredAt: new Date() } : {}),
      ...(data?.successfulRun ? { lastSuccessfulRunAt: new Date() } : {}),
    },
  });
}

// ─── Account Lock System ──────────────────────────────────────
// Prevents multiple workers from using the same Chrome profile at the same time.
const accountLocks = new Map<string, Promise<void>>();

async function acquireAccountLock(accountId: string): Promise<() => void> {
  while (accountLocks.has(accountId)) {
    await accountLocks.get(accountId);
  }
  let release: () => void;
  const lockPromise = new Promise<void>(resolve => { release = resolve; });
  accountLocks.set(accountId, lockPromise);
  return () => {
    accountLocks.delete(accountId);
    release();
  };
}

// ─── Gemini Chat Bot Logic ────────────────────────────────────
async function processGeminiTask(job: Job) {
  const { taskId, videoPath, imagePath, prompt, accountId } = job.data;
  let accountIdentifier = accountId;

  // Wait until this specific account is free from other workers
  const releaseAccount = await acquireAccountLock(accountId);

  try {
    console.log(`\n🤖 [Bot] Processing task: ${taskId} for account ${accountId}`);
    console.log(`   📹 Video: ${videoPath}`);
    console.log(`   🖼️  Image: ${imagePath}`);
    console.log(`   💬 Prompt: ${prompt}`);

    await prisma.task.update({
      where: { id: taskId },
      data: {
        status: 'Processing',
        currentStep: TASK_STEPS.STARTING,
        startedAt: new Date(),
        lastHeartbeatAt: new Date(),
        finishedAt: null,
        errorType: null,
        errorMessage: null,
        errorScreenshotPath: null,
      },
    });
    await addTaskEvent(taskId, 'info', 'Worker picked up task', TASK_STEPS.STARTING);

    // Load account session cookies
    const account = await prisma.account.findUnique({ where: { id: accountId } });
    if (!account) throw new Error(`Account ${accountId} not found`);
    accountIdentifier = account.email; // Use email for Telegram notifications

    const userDataDir = path.join(sessionsDir, `profile-${account.email}`);
    await updateAccountSession(accountId, 'Checking', { profilePath: userDataDir });

    // Launch a persistent context so logins are saved permanently like a real browser
    const context = await chromium.launchPersistentContext(userDataDir, getDesktopBrowserOptions());

    try {
      const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();
      await page.setViewportSize(DESKTOP_VIEWPORT);

      await updateTaskProgress(taskId, TASK_STEPS.OPENING_GEMINI, { heartbeat: true });
      await addTaskEvent(taskId, 'info', 'Navigating to Gemini', TASK_STEPS.OPENING_GEMINI);

      // ─── Step 1: Navigate to Gemini ─────────────────────────
      console.log(`   🌐 Navigating to Gemini...`);
      await page.goto(GEMINI_URL, {
        waitUntil: 'domcontentloaded',
        timeout: 60000,
      });
      await page.waitForTimeout(5000);

      await updateTaskProgress(taskId, TASK_STEPS.CHECKING_SESSION, { heartbeat: true });
      // ─── Check for Login ────────────────────────────────────
      const isLoggedOut = await page.evaluate(() => {
        const links = Array.from(document.querySelectorAll('a'));
        return links.some(a => (a.href && a.href.includes('ServiceLogin')) || (a.textContent && a.textContent.trim() === 'Sign in'));
      });

      if (isLoggedOut || page.url().includes('accounts.google.com') || page.url().includes('signin')) {
        await updateAccountSession(accountId, 'LoginRequired', {
          message: 'Session expired or login required',
          profilePath: userDataDir,
          loginRequired: true,
        });
        await updateTaskProgress(taskId, TASK_STEPS.WAITING_LOGIN, { heartbeat: true });
        await addTaskEvent(taskId, 'warning', 'Session expired. Manual login required.', TASK_STEPS.WAITING_LOGIN);
        console.log(`   ⚠️ Session failed or expired. Bot is on the login page!`);
        if (BOT_HEADLESS) {
          throw new Error('Session expired or login required. BOT_HEADLESS=true cannot complete manual login. Set BOT_HEADLESS=false, run Check Session/Login manually, then retry.');
        }
        console.log(`   🛑 PLEASE LOG IN MANUALLY IN THE OPEN BROWSER WINDOW NOW.`);
        console.log(`   ⏳ Bot will wait INDEFINITELY until you complete the login...`);

        // We will wait until the user successfully logs in and returns to the Gemini chat page
        try {
          await page.waitForFunction(() => {
            return !document.querySelector('a[href*="ServiceLogin"]') && window.location.href.includes('gemini.google.com/app');
          }, { timeout: 0 }); // timeout: 0 means wait forever
          console.log(`   ✅ Manual login successful! Session is now permanently saved.`);
          await page.waitForTimeout(5000); // Let Gemini finish loading
        } catch (e: any) {
          if (e.message.includes('closed')) {
            throw new Error("Browser ditutup secara manual oleh pengguna sebelum login selesai.");
          }
          throw new Error("Gagal memverifikasi login.");
        }
      }

      await updateAccountSession(accountId, 'Valid', { profilePath: userDataDir });
      await addTaskEvent(taskId, 'info', 'Session valid and Gemini loaded', TASK_STEPS.CHECKING_SESSION);

      // ─── Step 2: Upload Files ───────────────────────────────
      // Wait for the prompt input box to appear so we know we are actually on the chat page
      await updateTaskProgress(taskId, TASK_STEPS.LOADING_CHAT, { heartbeat: true });
      const promptInput = page.locator('[aria-label="Enter a prompt here"], .ql-editor, [contenteditable="true"]').first();
      try {
        await promptInput.waitFor({ state: 'visible', timeout: 15000 });
        console.log(`   ✅ Chat interface loaded successfully.`);
      } catch (e) {
        console.log(`   ⚠️ Could not find chat input. Bot might be stuck on login or a welcome popup.`);
        // Take a screenshot for debugging
        await page.screenshot({ path: path.join(__dirname, '..', '..', 'error-screenshot.png') });
        throw new Error("Failed to load Gemini chat interface. Check error-screenshot.png.");
      }

      await updateTaskProgress(taskId, TASK_STEPS.UPLOADING, { heartbeat: true });
      await addTaskEvent(taskId, 'info', 'Uploading video and image files', TASK_STEPS.UPLOADING);

      // Look for the file upload input/button
      // Gemini uses a "+" or attachment button — we need to find and click it
      const addFileButtonSelector = [
        '[aria-label="Upload & alat"]',
        '[aria-label="Unggah & alat"]',
        '[aria-label="Upload image"]',
        '[aria-label="Add file"]',
        '[aria-label="Upload file"]',
        '[aria-label*="Upload" i]',
        '[aria-label*="Unggah" i]',
        '[aria-label*="upload" i]',
        '[aria-label="Buka menu upload file"]',
        'button:has(mat-icon:text("add"))',
        '[data-tooltip*="Upload" i]',
        '.uploader-button'
      ].join(', ');

      const addFileButton = page.locator(addFileButtonSelector).first();

      const absoluteVideoPath = path.resolve(videoPath);
      const absoluteImagePath = path.resolve(imagePath);

      // Prepare to catch the filechooser event before we click
      const fileChooserPromise = page.waitForEvent('filechooser', { timeout: 10000 }).catch(() => null);

      if (await addFileButton.isVisible({ timeout: 5000 }).catch(() => false)) {
        await addFileButton.click();
        await page.waitForTimeout(1000); // Wait for potential menu to open

        // Gemini often opens a sub-menu when clicking "+". Try to click the "Upload from computer" option.
        const uploadMenuOptionSelector = [
          '[data-test-id="local-images-files-uploader-button"]', // Best, most robust selector
          ':text("Upload from computer")',
          ':text("Upload dari komputer")',
          ':text("Tambahkan file")',
          ':text("Upload file")',
          ':text-is("Upload")',
          ':text-is("Unggah")'
        ].join(', ');

        const uploadMenuOption = page.locator(uploadMenuOptionSelector).first();

        if (await uploadMenuOption.isVisible({ timeout: 1000 }).catch(() => false)) {
          await uploadMenuOption.click({ timeout: 5000 }).catch(() => { });
        }
      }

      const fileChooser = await fileChooserPromise;

      if (fileChooser) {
        // If the file dialog popped up, feed it our files
        await fileChooser.setFiles([absoluteVideoPath, absoluteImagePath]);
        console.log(`   ✅ Files uploaded via file chooser dialog`);
      } else {
        // Fallback: Try to find a hidden file input element in the DOM
        const fileInput = page.locator('input[type="file"]').first();
        if (await fileInput.count() > 0) {
          await fileInput.setInputFiles([absoluteVideoPath, absoluteImagePath]);
          console.log(`   ✅ Files uploaded via hidden input element`);
        } else {
          // We failed! Let's take a screenshot and dump the HTML of the chat bar to debug.
          await page.screenshot({ path: path.join(__dirname, '..', '..', 'upload-error.png') });

          // Dump the HTML of the entire body or the prompt area
          const bodyHTML = await page.innerHTML('body');
          fs.writeFileSync(path.join(__dirname, '..', '..', 'gemini-dom.html'), bodyHTML);

          throw new Error("Could not find file input or trigger file chooser. Debug files saved as upload-error.png and gemini-dom.html");
        }
      }

      await page.waitForTimeout(5000); // Wait for upload to process
      await updateTaskProgress(taskId, TASK_STEPS.SENDING_PROMPT, { heartbeat: true });

      // ─── Step 3: Type Prompt ────────────────────────────────
      console.log(`   ✏️ Typing prompt...`);
      await promptInput.click();
      await promptInput.fill(prompt);
      await page.waitForTimeout(1000);

      // ─── Step 4: Send Prompt ────────────────────────────────
      console.log(`   🚀 Sending prompt...`);
      const sendButton = page.locator('[aria-label="Send message"], button[aria-label="Send"], .send-button').first();
      await sendButton.click();

      // ─── Step 5: Wait for AI Response ───────────────────────
      await updateTaskProgress(taskId, TASK_STEPS.WAITING_GENERATION, { heartbeat: true });
      console.log(`   ⏳ Waiting for AI to generate video (this may take several minutes)...`);

      // Poll for a download button/link to appear (video generation result)
      // We wait up to 10 minutes for the video to be generated
      const maxWaitTime = 10 * 60 * 1000; // 10 minutes
      const pollInterval = 10000; // Check every 10 seconds
      let elapsed = 0;
      let downloadUrl: string | null = null;

      while (elapsed < maxWaitTime) {
        await page.waitForTimeout(pollInterval);
        elapsed += pollInterval;
        await updateTaskProgress(taskId, TASK_STEPS.WAITING_GENERATION, { heartbeat: true });

        // Check for various indicators that the response is ready
        const downloadButton = page.locator('a[download], [aria-label*="Download"], [aria-label*="Unduh"], [data-test-id*="download"], button:has-text("Download"), button:has-text("Unduh")').first();

        if (await downloadButton.isVisible({ timeout: 1000 }).catch(() => false)) {
          downloadUrl = await downloadButton.getAttribute('href') || 'found';
          console.log(`   🎉 Video generation complete! (${Math.floor(elapsed / 1000)}s)`);
          break;
        }

        // Check for error messages
        const errorIndicator = page.locator(':text("error"), :text("try again"), :text("coba lagi")').first();
        if (await errorIndicator.isVisible({ timeout: 500 }).catch(() => false)) {
          throw new Error('Gemini returned an error response');
        }

        // Check for daily limit reached messages
        const limitIndicator = page.locator(':text("video lagi hari ini"), :text("limit reached"), :text("reached the limit"), :text("batas harian")').first();
        if (await limitIndicator.isVisible({ timeout: 500 }).catch(() => false)) {
          throw new Error('Gemini limit reached for this account today (Batas harian pembuatan video tercapai).');
        }

        console.log(`   ⏳ Still waiting... (${Math.floor(elapsed / 1000)}s elapsed)`);
      }

      if (!downloadUrl) {
        await page.screenshot({ path: path.join(__dirname, '..', '..', 'download-timeout.png') });
        throw new Error('Timeout: Video generation took too long (>10 min) or download button not found. Check download-timeout.png');
      }

      await updateTaskProgress(taskId, TASK_STEPS.DOWNLOADING, { heartbeat: true });
      // ─── Step 6: Download Result ────────────────────────────
      console.log(`   📥 Downloading result video...`);
      const resultFilename = `result-${taskId}.mp4`;
      const resultPath = path.join(resultsDir, resultFilename);

      // Try to trigger download
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        page.locator('a[download], [aria-label*="Download"], button:has-text("Download")').first().click(),
      ]);

      await download.saveAs(resultPath);
      console.log(`   💾 Saved to: ${resultPath}`);

      // ─── Step 7: Update task status ─────────────────────────
      await prisma.task.update({
        where: { id: taskId },
        data: {
          status: 'Done',
          currentStep: TASK_STEPS.COMPLETED,
          resultVideoPath: resultPath,
          finishedAt: new Date(),
          lastHeartbeatAt: new Date(),
        },
      });
      await addTaskEvent(taskId, 'info', 'Task completed successfully', TASK_STEPS.COMPLETED);
      await updateAccountSession(accountId, 'Valid', { profilePath: userDataDir, successfulRun: true });

      const updatedAccount = await prisma.account.update({
        where: { id: accountId },
        data: { limitSisa: { decrement: 1 } },
      });
      if (updatedAccount.limitSisa <= 0) {
        const resetAt = new Date(Date.now() + LIMIT_RESET_HOURS * 60 * 60 * 1000);
        await prisma.account.update({
          where: { id: accountId },
          data: { limitSisa: 0, limitResetAt: resetAt },
        });
        const existingReset = await resetQueue.getDelayed().then((jobs) => jobs.find((j) => j.data?.accountId === accountId));
        if (!existingReset) {
          await resetQueue.add('reset-limit', { accountId }, { delay: LIMIT_RESET_HOURS * 60 * 60 * 1000, removeOnComplete: 50, removeOnFail: 100 });
        }
      }

      console.log(`   ✅ Task ${taskId} completed successfully!\n`);

      await updateTaskProgress(taskId, TASK_STEPS.NOTIFYING, { heartbeat: true });
      // ─── Send Telegram Success ──────────────────────────────
      console.log(`   📤 Sending success notification to Telegram...`);
      await sendTelegramSuccess(taskId, accountIdentifier, prompt, resultPath);

      await prisma.task.update({
        where: { id: taskId },
        data: { currentStep: TASK_STEPS.COMPLETED, lastHeartbeatAt: new Date() },
      });
    } catch (error: any) {
      console.error(`   ❌ Task ${taskId} failed: ${error.message}`);
      const errorType = classifyWorkerError(error.message || 'unknown');

      // ─── Global Error Screenshot ────────────────────────────
      let errorScreenshotPath: string | undefined;
      try {
        if (context.pages().length > 0) {
          const errorPage = context.pages()[0];
          errorScreenshotPath = path.join(debugDir, `error-task-${taskId}.png`);
          await errorPage.screenshot({ path: errorScreenshotPath });
          console.log(`   📸 Error screenshot saved to: ${errorScreenshotPath}`);
        }
      } catch (e: any) {
        console.log(`   ⚠️ Could not take error screenshot: ${e.message}`);
      }

      // ─── Update Task Status & Account Limit ─────────────────
      try {
        if (error.message.includes('Batas harian') || error.message.includes('limit reached')) {
          // It's a limit error
          await prisma.task.update({
            where: { id: taskId },
            data: {
              status: 'Limit',
              currentStep: TASK_STEPS.FAILED,
              errorType,
              errorMessage: error.message,
              errorScreenshotPath: errorScreenshotPath ? path.basename(errorScreenshotPath) : null,
              finishedAt: new Date(),
              lastHeartbeatAt: new Date(),
            },
          });
          await addTaskEvent(taskId, 'error', error.message, TASK_STEPS.FAILED, { errorType });

          await prisma.account.update({
            where: { id: accountId },
            data: {
              limitSisa: 0,
              limitResetAt: new Date(Date.now() + LIMIT_RESET_HOURS * 60 * 60 * 1000),
            }
          });

          const existingReset = await resetQueue.getDelayed().then((jobs) => jobs.find((j) => j.data?.accountId === accountId));
          if (!existingReset) {
            await resetQueue.add('reset-limit', { accountId }, { delay: LIMIT_RESET_HOURS * 60 * 60 * 1000, removeOnComplete: 50, removeOnFail: 100 });
          }

          console.log(`   🔴 Account limit exhausted! Limit updated to 0 in dashboard.`);
          console.log(`   ⏱️  A precise ${LIMIT_RESET_HOURS}-hour recovery timer has been started for this account.`);
        } else {
          // It's a regular error
          await prisma.task.update({
            where: { id: taskId },
            data: {
              status: 'Error',
              currentStep: TASK_STEPS.FAILED,
              errorType,
              errorMessage: error.message,
              errorScreenshotPath: errorScreenshotPath ? path.basename(errorScreenshotPath) : null,
              finishedAt: new Date(),
              lastHeartbeatAt: new Date(),
            },
          });
          await addTaskEvent(taskId, 'error', error.message, TASK_STEPS.FAILED, { errorType });
          if (errorType === 'LoginRequired') {
            await updateAccountSession(accountId, 'LoginRequired', {
              message: error.message,
              loginRequired: true,
            });
          } else {
            await updateAccountSession(accountId, 'Error', { message: error.message });
          }
        }
      } catch (statusUpdateError: any) {
        console.error(`   ⚠️ Failed to persist error state for task ${taskId}: ${statusUpdateError.message}`);
        await prisma.task.update({
          where: { id: taskId },
          data: {
            status: 'Error',
            currentStep: TASK_STEPS.FAILED,
            errorType: 'UnknownError',
            errorMessage: `Error handling failure: ${statusUpdateError.message}`,
            finishedAt: new Date(),
            lastHeartbeatAt: new Date(),
          },
        }).catch(() => undefined);
      }

      throw error;
    } finally {
      // Close the context safely
      await context?.close().catch(() => { });
    }

  } finally {
    // Release the account lock for the next worker
    releaseAccount();
  }
}

// ─── Worker Setup ─────────────────────────────────────────────
const worker = new Worker('bot-tasks', processGeminiTask, {
  connection: redisConnectionOpts,
  concurrency: Number.isFinite(BOT_CONCURRENCY) && BOT_CONCURRENCY > 0 ? BOT_CONCURRENCY : 5,
});

worker.on('completed', (job) => {
  console.log(`✅ [Queue] Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  console.log(`❌ [Queue] Job ${job?.id} failed: ${err.message}`);
});

worker.on('error', (err) => {
  console.error('❌ [Queue] Worker error:', err.message);
});

console.log('\n🤖 Playwright Worker is listening for tasks...');
console.log(`   Concurrency: ${Number.isFinite(BOT_CONCURRENCY) && BOT_CONCURRENCY > 0 ? BOT_CONCURRENCY : 5} browsers in parallel`);
console.log(`   Headless worker: ${BOT_HEADLESS ? 'true' : 'false'}`);
console.log('   Target: gemini.google.com\n');
