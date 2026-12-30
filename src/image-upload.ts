export type LocalImageUploadTask = {
  key: string;
  filePath: string;
};

export type LocalImageUploadResult = {
  urls: Map<string, string>;
  errors: Array<{ key: string; message: string }>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function uploadLocalImages(
  tasks: LocalImageUploadTask[],
  upload: (filePath: string) => Promise<string>,
  concurrency = 4
): Promise<LocalImageUploadResult> {
  const uniqueByPath = new Map<string, LocalImageUploadTask>();
  for (const task of tasks) {
    if (!uniqueByPath.has(task.filePath)) {
      uniqueByPath.set(task.filePath, task);
    }
  }

  const entries = [...uniqueByPath.values()];
  const resultsByPath = new Map<string, string>();
  const errors: Array<{ key: string; message: string }> = [];
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    while (nextIndex < entries.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const task = entries[currentIndex];
      if (!task) {
        continue;
      }
      try {
        resultsByPath.set(task.filePath, await upload(task.filePath));
      } catch (error) {
        errors.push({ key: task.key, message: errorMessage(error) });
      }
    }
  };

  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), entries.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const urls = new Map<string, string>();
  for (const task of tasks) {
    const url = resultsByPath.get(task.filePath);
    if (url) {
      urls.set(task.key, url);
    }
  }

  return { urls, errors };
}
