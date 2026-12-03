import { createAuthSessionManager } from "../authSession";

function createStorage(values: Record<string, string> = {}) {
  const data = new Map(Object.entries(values));
  return {
    data,
    get: jest.fn(async (key: string) => data.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => data.set(key, value)),
    remove: jest.fn(async (key: string) => data.delete(key)),
  };
}

describe("auth session manager", () => {
  test("rotates an expired session once for concurrent callers", async () => {
    const storage = createStorage({
      accessToken: "expired-access",
      refreshToken: "current-refresh",
      accessTokenExpiresAt: "1",
    });
    const fetcher = jest.fn(
      async () =>
        ({
          ok: true,
          json: async () => ({
          accessToken: "next-access",
          refreshToken: "next-refresh",
          expiresIn: 900,
          }),
        }) as Response,
    );
    const manager = createAuthSessionManager({
      api: "http://localhost:5080",
      storage,
      fetcher,
      now: () => 10_000,
    });

    const tokens = await Promise.all([
      manager.getAccessToken(),
      manager.getAccessToken(),
    ]);

    expect(tokens).toEqual(["next-access", "next-access"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(storage.data.get("refreshToken")).toBe("next-refresh");
    expect(storage.data.get("accessTokenExpiresAt")).toBe("910000");
  });

  test("clears credentials when refresh is rejected", async () => {
    const storage = createStorage({
      accessToken: "expired-access",
      refreshToken: "revoked-refresh",
      accessTokenExpiresAt: "1",
    });
    const manager = createAuthSessionManager({
      api: "http://localhost:5080",
      storage,
      fetcher: jest.fn(async () => ({ ok: false }) as Response),
      now: () => 10_000,
    });

    await expect(manager.getAccessToken()).resolves.toBeNull();
    expect(storage.data.size).toBe(0);
  });
});
