export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ALLOWED = new Set(["minimax-h3-线路5","muye-happywan-720p","muye-seedance-2.6-flash-1080p","muye-seedance-2.6-1080p","seedance-2.5-line-e","kling-v4.5-preview-line-t1080","kling-v4.5按次","kling-v4.5-preview"]);
function collect(value: any, out: any[] = [], depth = 0): any[] {
  if (depth > 8 || value == null) return out;
  if (Array.isArray(value)) { for (const item of value) collect(item, out, depth + 1); return out; }
  if (typeof value !== "object") return out;
  const id = String(value.id || value.model || value.model_id || value.model_key || value.key || "");
  if (ALLOWED.has(id)) out.push(value);
  for (const [key, child] of Object.entries(value)) if (["models","data","items","results"].includes(key) || typeof child === "object") collect(child, out, depth + 1);
  return out;
}
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (!process.env.NIJIAGE_CATALOG_DIAG_TOKEN || url.searchParams.get("key") !== process.env.NIJIAGE_CATALOG_DIAG_TOKEN) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const key = process.env.NIJIAGE_API_KEY || "";
  if (!key) return Response.json({ ok: false, error: "Nijiage API key missing" }, { status: 503 });
  const response = await fetch("https://api.nijiage.com/v1/videos/models", { headers: { Authorization: "Bearer " + key, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(30000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return Response.json({ ok: false, status: response.status, error: body?.message || body?.error || "Catalog request failed" }, { status: 502 });
  return Response.json({ ok: true, matched: collect(body), top_level_keys: Object.keys(body || {}) });
}