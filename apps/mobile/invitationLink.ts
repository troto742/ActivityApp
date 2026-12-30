function getToken(url: string | null, route: string) {
  if (!url) return null;
  const match = new RegExp(
    `^homemanager://${route}/?(?:\\?([^#]*))?$`,
    "i",
  ).exec(url);
  if (!match) return null;
  return readToken(match[1]);
}

function readToken(query?: string) {
  const token = query?.split("&").find((entry) => entry.startsWith("token="))?.slice(6);
  if (!token) return null;
  try {
    return decodeURIComponent(token.replace(/\+/g, "%20")) || null;
  } catch {
    return null;
  }
}

export const buildWebInvitationLink = (origin: string, token: string) =>
  `${origin}/#invite?token=${encodeURIComponent(token)}`;

export function getInvitationToken(url: string | null) {
  const webInvitation = url?.match(/^https?:\/\/[^/?#]+\/#invite\?([^#]+)$/i);
  return webInvitation ? readToken(webInvitation[1]) : getToken(url, "invite");
}

export const getPasswordResetToken = (url: string | null) =>
  getToken(url, "reset-password");
