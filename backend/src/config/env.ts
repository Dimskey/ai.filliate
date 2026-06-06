import dotenv from 'dotenv';

dotenv.config();

export const BOT_HEADLESS = (process.env.BOT_HEADLESS || 'true').toLowerCase() === 'true';
export const BOT_CONCURRENCY = Number(process.env.BOT_CONCURRENCY || 5);
export const LIMIT_RESET_HOURS = 5;
