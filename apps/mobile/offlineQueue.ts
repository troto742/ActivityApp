export type OfflineCommand = {
  id: string;
  homeId: string;
  path: string;
  method: string;
  body?: string;
  createdAt: string;
};

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
};

type OfflineQueueOptions = {
  storage: Storage;
  execute(command: OfflineCommand): Promise<unknown>;
  isNetworkError(error: unknown): boolean;
  key?: string;
  limit?: number;
  now?: () => Date;
  random?: () => number;
};

export function resourceFromPath(path: string) {
  const segments = path.split("/").filter(Boolean);
  const homesIndex = segments.indexOf("homes");
  return homesIndex >= 0 ? segments[homesIndex + 2] : undefined;
}

export function createOfflineQueue({
  storage,
  execute,
  isNetworkError,
  key = "homeManager:offlineQueue:v1",
  limit = 100,
  now = () => new Date(),
  random = Math.random,
}: OfflineQueueOptions) {
  const subscribers = new Set<(count: number, resource?: string) => void>();
  let flushPromise: Promise<void> | undefined;

  async function read() {
    const value = await storage.getItem(key);
    if (!value) return [] as OfflineCommand[];
    try {
      const commands = JSON.parse(value) as OfflineCommand[];
      return Array.isArray(commands) ? commands : [];
    } catch {
      return [];
    }
  }

  async function write(commands: OfflineCommand[], resource?: string) {
    await storage.setItem(key, JSON.stringify(commands));
    subscribers.forEach((subscriber) => subscriber(commands.length, resource));
  }

  async function enqueue(homeId: string, path: string, options: RequestInit) {
    const method = (options.method ?? "POST").toUpperCase();
    const body = typeof options.body === "string" ? options.body : undefined;
    const replaceable =
      method === "PATCH" || method === "PUT" || method === "DELETE";
    const id = replaceable
      ? `${method}:${path}`
      : `${method}:${path}:${now().getTime()}:${random()}`;
    const current = await read();
    const next = replaceable
      ? current.filter((command) => command.id !== id)
      : current;
    next.push({
      id,
      homeId,
      path,
      method,
      body,
      createdAt: now().toISOString(),
    });
    await write(next.slice(-limit));
  }

  async function flush() {
    if (flushPromise) return flushPromise;
    flushPromise = (async () => {
      let commands = await read();
      while (commands.length) {
        const command = commands[0];
        try {
          await execute(command);
        } catch (error) {
          if (isNetworkError(error)) break;
        }
        commands = commands.slice(1);
        await write(commands, resourceFromPath(command.path));
      }
    })().finally(() => {
      flushPromise = undefined;
    });
    return flushPromise;
  }

  return {
    read,
    enqueue,
    flush,
    clear: () => storage.removeItem(key),
    subscribe(listener: (count: number, resource?: string) => void) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
  };
}
