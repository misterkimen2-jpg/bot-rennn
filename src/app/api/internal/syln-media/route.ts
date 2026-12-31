import { getSylnObject, headSylnObject } from "@/lib/syln-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
function decode(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
async function hmacKey() {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
}
export async function GET(req: Request) {
  if (!SERVICE) return new Response("Media relay unavailable", { status: 503 });
  const token = new URL(req.url).searchParams.get("token") || "";
  if (!token || token.length > 4096) return new Response("Invalid media token", { status: 401 });
  const parts = token.split(".");
  if (parts.length !== 2) return new Response("Invalid media token", { status: 401 });
  try {
    const payload = JSON.parse(new TextDecoder().decode(decode(parts[0])));
    const valid = await crypto.subtle.verify("HMAC", await hmacKey(), decode(parts[1]), new TextEncoder().encode(parts[0]));
    if (!valid || typeof payload.key !== "string" || !payload.key.startsWith("references/") ||
        !/^[a-zA-Z0-9_./-]{1,500}$/.test(payload.key) || Number(payload.exp) < Date.now()) {
      return new Response("Media link expired or invalid", { status: 403 });
    }
    const metadata = await headSylnObject(payload.key);
    const range = req.headers.get("range") || undefined;
    const object = await getSylnObject(payload.key, range);
    if (!object.Body) return new Response("Media unavailable", { status: 404 });
    const headers = new Headers({
      "Content-Type": metadata.contentType || "application/octet-stream",
      "Content-Length": String(object.ContentLength || metadata.size),
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
      "Accept-Ranges": "bytes"
    });
    if (object.ContentRange) headers.set("Content-Range", object.ContentRange);
    return new Response(object.Body.transformToWebStream(), {
      status: object.$metadata?.httpStatusCode === 206 ? 206 : 200, headers
    });
  } catch (error) {
    console.error("[SYLN_MEDIA_RELAY]", String(error).slice(0, 180));
    return new Response("Media relay unavailable", { status: 502 });
  }
}
