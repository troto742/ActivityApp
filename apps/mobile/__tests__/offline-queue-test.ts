import { createOfflineQueue } from "../offlineQueue";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: async (key: string) => {
      values.delete(key);
    },
  };
}

describe("offline queue", () => {
  test("persists commands and restores them in another instance", async () => {
    const storage = memoryStorage();
    const first = createOfflineQueue({
      storage,
      execute: async () => undefined,
      isNetworkError: () => false,
      now: () => new Date("2026-11-26T12:00:00Z"),
      random: () => 0.5,
    });
    await first.enqueue("home-1", "/api/homes/home-1/products/p1/movements", {
      method: "POST",
      body: JSON.stringify({ idempotencyKey: "stable-key" }),
    });

    const restored = createOfflineQueue({
      storage,
      execute: async () => undefined,
      isNetworkError: () => false,
    });

    expect(await restored.read()).toEqual([
      expect.objectContaining({
        homeId: "home-1",
        method: "POST",
        body: JSON.stringify({ idempotencyKey: "stable-key" }),
      }),
    ]);
  });

  test("keeps only the latest state change for the same resource", async () => {
    const storage = memoryStorage();
    const queue = createOfflineQueue({
      storage,
      execute: async () => undefined,
      isNetworkError: () => false,
    });
    const path = "/api/homes/home-1/tasks/task-1";

    await queue.enqueue("home-1", path, {
      method: "PATCH",
      body: JSON.stringify({ status: "InProgress" }),
    });
    await queue.enqueue("home-1", path, {
      method: "PATCH",
      body: JSON.stringify({ status: "Completed" }),
    });

    const commands = await queue.read();
    expect(commands).toHaveLength(1);
    expect(commands[0].body).toBe(JSON.stringify({ status: "Completed" }));
  });

  test("flushes in order and retains the first command that still has no network", async () => {
    const storage = memoryStorage();
    const networkError = new TypeError("Failed to fetch");
    const execute = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(networkError);
    const queue = createOfflineQueue({
      storage,
      execute,
      isNetworkError: (error) => error === networkError,
    });
    const notifications: [number, string | undefined][] = [];
    queue.subscribe((count, resource) => notifications.push([count, resource]));
    await queue.enqueue("home-1", "/api/homes/home-1/products/p1/movements", {
      method: "POST",
      body: "{}",
    });
    await queue.enqueue("home-1", "/api/homes/home-1/issues/i1", {
      method: "PATCH",
      body: "{}",
    });

    await queue.flush();

    expect(execute).toHaveBeenCalledTimes(2);
    expect((await queue.read()).map((command) => command.path)).toEqual([
      "/api/homes/home-1/issues/i1",
    ]);
    expect(notifications).toContainEqual([1, "products"]);
  });

  test("discards a permanent server rejection so it cannot block later work", async () => {
    const storage = memoryStorage();
    const queue = createOfflineQueue({
      storage,
      execute: async () => {
        throw new Error("409 Conflict");
      },
      isNetworkError: () => false,
    });
    await queue.enqueue("home-1", "/api/homes/home-1/tasks/t1", {
      method: "PATCH",
      body: "{}",
    });

    await queue.flush();

    expect(await queue.read()).toEqual([]);
  });
});
