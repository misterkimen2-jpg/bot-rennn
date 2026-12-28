import { createClient } from "@/lib/kosting-db";
import { isSylnObject, sylnKey, headSylnObject, getSylnObject } from "@/lib/syln-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const db = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } });

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
}

function safeFilename(value: unknown) {
  const clean = String(value || "hasil-video.mp4").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  return /\.(mp4|webm|mov)$/i.test(clean) ? clean : clean + ".mp4";
}

async function proxy(req: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return new Response("Tautan unduhan tidak valid atau sudah kedaluwarsa.", { status: 404 });
  }
  if (!SUPABASE_URL || !SERVICE) {
    return new Response("Layanan unduhan BOT RENNN sedang tidak tersedia.", { status: 503 });
  }

  try {
    const tokenHash = await sha256(token);
    const { data: grant, error } = await db.from("generation_download_tokens")
      .select("id,job_id,user_id,expires_at,download_count")
      .eq("token_hash", tokenHash)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (error || !grant) {
      return new Response("Tautan unduhan tidak valid atau sudah kedaluwarsa.", { status: 404 });
    }

    const { data: job, error: jobError } = await db.from("generation_jobs")
      .select("id,user_id,status,result_url,model_label,model")
      .eq("id", grant.job_id)
      .eq("user_id", grant.user_id)
      .maybeSingle();

    if (jobError || !job || job.status !== "completed" || !job.result_url) {
      return new Response("Video tidak tersedia lagi.", { status: 410 });
    }

    if (isSylnObject(job.result_url)) {
      const key = sylnKey(String(job.result_url));
      const range = req.headers.get("range") || undefined;
      const metadata = await headSylnObject(key);
      const object = req.method === "HEAD" ? null : await getSylnObject(key, range);
      const body = object?.Body;
      if (req.method === "GET" && !body) return new Response("Video tidak tersedia.", { status: 410 });
      if (req.method === "GET") {
        const { error: usageError } = await db.from("generation_download_tokens").update({
          last_used_at: new Date().toISOString(),
          download_count: Number(grant.download_count || 0) + 1
        }).eq("id", grant.id);
        if (usageError) console.error("[VIDEO_DOWNLOAD] usage update failed", usageError.message);
      }
      const headers = new Headers({
        "Content-Type": metadata.contentType || "video/mp4",
        "Content-Disposition": 'attachment; filename="' + safeFilename("BOT-RENNN-" + String(job.id).slice(0, 8) + ".mp4") + '"',
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Accept-Ranges": "bytes"
      });
      const length = object?.ContentLength ?? metadata.size;
      if (length) headers.set("Content-Length", String(length));
      if (object?.ContentRange) headers.set("Content-Range", object.ContentRange);
      return new Response(req.method === "HEAD" ? null : body!.transformToWebStream(), {
        status: object?.$metadata?.httpStatusCode === 206 ? 206 : 200,
        headers
      });
    }

    let sourceUrl: URL;
    try {
      sourceUrl = new URL(String(job.result_url));
    } catch {
      return new Response("Video tidak tersedia.", { status: 410 });
    }
    if (sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password) {
      return new Response("Video tidak tersedia.", { status: 410 });
    }

    const upstreamHeaders = new Headers();
    const range = req.headers.get("range");
    if (range) upstreamHeaders.set("Range", range);

    const upstream = await fetch(sourceUrl.toString(), {
      method: req.method,
      headers: upstreamHeaders,
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(120000)
    });

    if (!upstream.ok || (req.method === "GET" && !upstream.body)) {
      await upstream.body?.cancel();
      return new Response("Video sedang tidak dapat diunduh. Silakan coba lagi nanti.", { status: 502 });
    }

    const mime = (upstream.headers.get("content-type") || "video/mp4").split(";")[0].trim();
    if (!mime.startsWith("video/") && mime !== "application/octet-stream") {
      await upstream.body?.cancel();
      return new Response("File hasil tidak dikenali sebagai video.", { status: 502 });
    }

    if (req.method === "GET") {
      const { error: usageError } = await db.from("generation_download_tokens").update({
        last_used_at: new Date().toISOString(),
        download_count: Number(grant.download_count || 0) + 1
      }).eq("id", grant.id);
      if (usageError) console.error("[VIDEO_DOWNLOAD] usage update failed", usageError.message);
    }

    const headers = new Headers({
      "Content-Type": mime,
      "Content-Disposition": 'attachment; filename="' + safeFilename("BOT-RENNN-" + String(job.id).slice(0, 8) + ".mp4") + '"',
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes"
    });
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }

    return new Response(req.method === "HEAD" ? null : upstream.body, {
      status: upstream.status === 206 ? 206 : 200,
      headers
    });
  } catch (error) {
    console.error("[VIDEO_DOWNLOAD]", String(error).slice(0, 180));
    return new Response("Video sedang tidak dapat diunduh melalui BOT RENNN. Silakan coba lagi nanti.", { status: 502 });
  }
}

export async function GET(req: Request, context: { params: Promise<{ token: string }> }) {
  return proxy(req, context);
}

export async function HEAD(req: Request, context: { params: Promise<{ token: string }> }) {
  return proxy(req, context);
}
