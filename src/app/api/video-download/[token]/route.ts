export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";

async function proxy(req: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return new Response("Tautan unduhan tidak valid atau sudah kedaluwarsa.", { status: 404 });
  }
  if (!SUPABASE_URL) return new Response("Layanan unduhan BOT RENNN sedang tidak tersedia.", { status: 503 });

  try {
    const baseUrl = SUPABASE_URL.replace(/\/+$/, "");
    const upstreamUrl = new URL(baseUrl + "/functions/v1/video-download");
    upstreamUrl.searchParams.set("token", token);
    const headers = new Headers();
    const range = req.headers.get("range");
    if (range) headers.set("range", range);
    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(120000)
    });
    const responseHeaders = new Headers({
      "Cache-Control": "private, no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff"
    });
    for (const name of ["content-type", "content-length", "content-range", "content-disposition", "accept-ranges"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    return new Response(req.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers: responseHeaders
    });
  } catch {
    return new Response("Video sedang tidak dapat diunduh melalui BOT RENNN. Silakan coba lagi nanti.", { status: 502 });
  }
}

export async function GET(req: Request, context: { params: Promise<{ token: string }> }) {
  return proxy(req, context);
}

export async function HEAD(req: Request, context: { params: Promise<{ token: string }> }) {
  return proxy(req, context);
}
