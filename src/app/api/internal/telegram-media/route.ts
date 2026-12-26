import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const TG = process.env.TELEGRAM_BOT_TOKEN || "";

function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

async function hmacKey() {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SERVICE),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
}

export async function GET(req: Request) {
  if (!SERVICE || !TG) return new Response("Media relay unavailable", { status: 503 });
  const token = new URL(req.url).searchParams.get("token") || "";
  if (token.length > 4096) return new Response("Invalid media token", { status: 401 });
  const parts = token.split(".");
  if (parts.length !== 2) return new Response("Invalid media token", { status: 401 });

  try {
    let payload: any;
    try {
      payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    } catch {
      return new Response("Invalid media token", { status: 401 });
    }
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(),
      decodeBase64Url(parts[1]),
      new TextEncoder().encode(parts[0])
    );
    if (!valid || !payload?.file_id || !["image", "video", "audio"].includes(payload.kind) || Number(payload.exp) < Date.now()) {
      return new Response("Media link expired or invalid", { status: 403 });
    }

    const metaRes = await fetch("https://api.telegram.org/bot" + TG + "/getFile?file_id=" + encodeURIComponent(payload.file_id), {
      cache: "no-store",
      signal: AbortSignal.timeout(20000)
    });
    const meta = await metaRes.json().catch(() => ({}));
    const filePath = String(meta?.result?.file_path || "");
    if (!metaRes.ok || !meta?.ok || !filePath) return new Response("Telegram file unavailable", { status: 502 });

    const fileRes = await fetch("https://api.telegram.org/file/bot" + TG + "/" + filePath, {
      cache: "no-store",
      signal: AbortSignal.timeout(60000)
    });
    if (!fileRes.ok || !fileRes.body) return new Response("Telegram media download failed", { status: 502 });
    const fallback = payload.kind === "image" ? "image/jpeg" : payload.kind === "video" ? "video/mp4" : "audio/mpeg";
    const contentType = fileRes.headers.get("content-type") || fallback;
    return new Response(fileRes.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    console.error("[TELEGRAM_MEDIA_RELAY]", String(error).slice(0, 180));
    return new Response("Media relay unavailable", { status: 502 });
  }
}
