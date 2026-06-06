import { prisma } from './prisma';

export async function addTaskEvent(
  taskId: string,
  level: 'info' | 'warning' | 'error',
  message: string,
  step?: string,
  metadata?: unknown
) {
  try {
    await prisma.taskEvent.create({
      data: {
        taskId,
        level,
        step,
        message,
        metadata: metadata ? JSON.stringify(metadata) : null,
      },
    });
  } catch (error) {
    console.error('Task event logging error:', error);
  }
}
