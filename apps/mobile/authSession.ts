export type AuthSession = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

type SessionStorage = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
  remove(key: string): Promise<unknown>;
};

export function createAuthSessionManager({
  api,
  storage,
  fetcher = fetch,
  now = () => Date.now(),
}: {
  api: string;
  storage: SessionStorage;
  fetcher?: typeof fetch;
  now?: () => number;
}) {
  let refreshRequest: Promise<string | null> | null = null;

  async function store(session: AuthSession) {
    await Promise.all([
      storage.set("accessToken", session.accessToken),
      storage.set("refreshToken", session.refreshToken),
      storage.set(
        "accessTokenExpiresAt",
        String(now() + session.expiresIn * 1000),
      ),
    ]);
  }

  async function clear() {
    await Promise.all([
      storage.remove("accessToken"),
      storage.remove("refreshToken"),
      storage.remove("accessTokenExpiresAt"),
    ]);
  }

  async function refresh() {
    if (refreshRequest) return refreshRequest;
    refreshRequest = (async () => {
      const refreshToken = await storage.get("refreshToken");
      if (!refreshToken) return null;
      const response = await fetcher(`${api}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) {
        await clear();
        return null;
      }
      const session = (await response.json()) as AuthSession;
      await store(session);
      return session.accessToken;
    })().finally(() => {
      refreshRequest = null;
    });
    return refreshRequest;
  }

  async function getAccessToken() {
    const [accessToken, expiresAtValue] = await Promise.all([
      storage.get("accessToken"),
      storage.get("accessTokenExpiresAt"),
    ]);
    const expiresAt = Number(expiresAtValue);
    if (
      accessToken &&
      (!Number.isFinite(expiresAt) || expiresAt > now() + 60_000)
    )
      return accessToken;
    try {
      return (await refresh()) ?? (await storage.get("accessToken"));
    } catch {
      return accessToken;
    }
  }

  return { clear, getAccessToken, refresh, store };
}
