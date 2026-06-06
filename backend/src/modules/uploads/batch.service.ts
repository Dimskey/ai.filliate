import { prisma } from '../../lib/prisma';
import { taskQueue } from '../../lib/queue';
import { addTaskEvent } from '../../lib/taskEvents';

export type BatchImageInput = { path: string; originalname: string };

export type DispatchBatchInput = {
  videoPath: string;
  images: BatchImageInput[];
  prompt: string;
  source: 'web' | 'telegram';
  sourceMeta?: Record<string, unknown>;
};

export async function dispatchBatch(input: DispatchBatchInput) {
  const { videoPath, images, prompt, source, sourceMeta } = input;
  const availableAccounts = await prisma.account.findMany({
    where: { statusAktif: true, limitSisa: { gt: 0 } },
    orderBy: { limitSisa: 'desc' },
  });

  if (availableAccounts.length === 0) {
    throw new Error('No available bot accounts. All accounts have reached their limit or are disabled.');
  }

  const batchId = `batch-${Date.now()}`;
  const createdTasks: Array<{ taskId: string; assignedTo: string; image: string }> = [];

  for (let i = 0; i < images.length; i++) {
    const image = images[i];
    const account = availableAccounts[i % availableAccounts.length];

    const task = await prisma.task.create({
      data: {
        masterVideoPath: videoPath,
        imagePath: image.path,
        prompt,
        status: 'Pending',
        currentStep: 'Queued',
        accountId: account.id,
        batchId,
      },
    });

    await addTaskEvent(task.id, 'info', 'Task created and queued from upload batch', 'Queued', {
      batchId,
      accountId: account.id,
      image: image.originalname,
      source,
      ...(sourceMeta || {}),
    });

    await taskQueue.add('render-video', {
      taskId: task.id,
      videoPath,
      imagePath: image.path,
      prompt,
      accountId: account.id,
      batchId,
      source,
      sourceMeta,
    });

    createdTasks.push({ taskId: task.id, assignedTo: account.email, image: image.originalname });
  }

  return { batchId, assignedAccounts: availableAccounts.length, tasks: createdTasks };
}
