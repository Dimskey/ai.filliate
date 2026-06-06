import { Queue } from 'bullmq';
import { redisConnectionOpts } from '../config/redis';

export const taskQueue = new Queue('bot-tasks', { connection: redisConnectionOpts });
export const accountResetQueue = new Queue('account-reset', { connection: redisConnectionOpts });
