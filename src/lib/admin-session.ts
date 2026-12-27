import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export const ADMIN_SESSION_COOKIE = "bot_rennn_admin_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;

function secret() {
  const value = process.env.ADMIN_PASSWORD || "";
  if (value.length < 16) throw new Error("ADMIN_PASSWORD belum diatur atau minimal 16 karakter.");
  return value;
}
function signature(payload: string) {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}
export function createAdminSession(userId: string) {
  const payload = userId + "." + (Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return payload + "." + signature(payload);
}
export function readAdminSession(request: NextRequest): { userId: string } | null {
  try {
    const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value || "";
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [userId, expires, supplied] = parts;
    if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^\d+$/.test(expires)) return null;
    if (Number(expires) <= Math.floor(Date.now() / 1000)) return null;
    const expected = Buffer.from(signature(userId + "." + expires));
    const actual = Buffer.from(supplied);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    return { userId };
  } catch { return null; }
}
export function sessionCookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path: "/", maxAge: SESSION_SECONDS };
}
