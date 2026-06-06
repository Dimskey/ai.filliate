import path from 'path';
import fs from 'fs';

const baseDir = path.join(__dirname, '..', '..');

export const uploadsDir = path.join(baseDir, 'uploads');
export const resultsDir = path.join(baseDir, 'results');
export const sessionsDir = path.join(baseDir, 'sessions');
export const debugDir = path.join(baseDir, 'debug');

export function ensureAppDirectories() {
  for (const dir of [uploadsDir, resultsDir, sessionsDir, debugDir]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}
