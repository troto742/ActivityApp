function getToken(url: string | null, route: string) {
  if (!url) return null;
  const match = new RegExp(
    `^homemanager://${route}/?(?:\\?([^#]*))?$`,
    "i",
  ).exec(url);
  if (!match) return null;
  const tokenEntry = match[1]
    ?.split("&")
    .map((entry) => entry.split("=", 2))
    .find(([key]) => decodeURIComponent(key) === "token");
  if (!tokenEntry?.[1]) return null;
  try {
    return decodeURIComponent(tokenEntry[1].replace(/\+/g, "%20")) || null;
  } catch {
    return null;
  }
}

export const getInvitationToken = (url: string | null) =>
  getToken(url, "invite");

export const getPasswordResetToken = (url: string | null) =>
  getToken(url, "reset-password");
