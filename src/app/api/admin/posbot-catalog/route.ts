import type { NextRequest } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { readAdminSession } from "@/lib/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const POSBOT_BASE = "https://api.posbot.web.id/api/v1";
const SUPPORTED_BY_BOT = new Set([
  "wan3_ref_720p_30s", "kling4_ref_720p_15s", "happywan_ref_720p_30s",
  "happywan_ref_480p_30s", "happywan_ref_720p_45s", "happywan_ref_480p_45s",
  "happywan_480p_25s", "sd26_720p_30s", "kling_30_std", "upscale_video"
]);

function normalizeCatalog(payload: any) {
  const found = new Map<string, any>();
  const seen = new Set<any>();
  const idKeys = ["model", "model_id", "modelId", "model_key", "modelKey", "key", "id", "slug", "code"];
  const nameKeys = ["label", "name", "display_name", "displayName", "title", "model_name", "modelName"];
  const pick = (obj: any, keys: string[]) => {
    for (const key of keys) if (typeof obj?.[key] === "string" && obj[key].trim()) return obj[key].trim();
    return "";
  };
  const walk = (node: any, keyHint = "", depth = 0) => {
    if (depth > 12 || node == null) return;
    if (Array.isArray(node)) { for (const item of node) walk(item, "", depth + 1); return; }
    if (typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const id = pick(node, idKeys) || (/^[a-z0-9][a-z0-9_.:-]{2,100}$/i.test(keyHint) ? keyHint : "");
    if (id) {
      const label = pick(node, nameKeys) || id;
      const category = String(node.category || node.group || node.type || "").trim();
      const inputs = node.inputs ?? node.parameters ?? node.input_schema ?? node.inputSchema ?? [];
      const output = node.output ?? node.outputs ?? node.output_schema ?? node.outputSchema ?? {};
      found.set(id, { id, label, category, inputs: Array.isArray(inputs) ? inputs : [], output: output && typeof output === "object" ? output : {}, supported: SUPPORTED_BY_BOT.has(id) });
    }
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === "object") walk(value, key, depth + 1);
    }
  };
  walk(payload);
  return [...found.values()];
}

export async function POST(request: NextRequest) {
  const session = readAdminSession(request);
  if (!session) return Response.json({ ok: false, error: "Sesi admin tidak ditemukan atau sudah kedaluwarsa." }, { status: 401 });

  const db = createClient();
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("id,role,status").eq("id", session.userId).maybeSingle();
  if (profileError || !profile || profile.role !== "admin" || profile.status !== "active") {
    return Response.json({ ok: false, error: "Akses khusus administrator aktif." }, { status: 403 });
  }

  const apiKey = process.env.POSBOT_API_KEY || "";
  if (!apiKey) return Response.json({ ok: false, error: "POSBOT_API_KEY belum diatur di environment Kosting." }, { status: 503 });

  try {
    const response = await fetch(POSBOT_BASE + "/models", {
      method: "GET",
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(25000)
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.ok === false || payload?.success === false) {
      return Response.json({ ok: false, error: String(payload?.message || payload?.error || "PosBot gagal mengirim katalog (HTTP " + response.status + ").") }, { status: 502 });
    }

    const catalog = normalizeCatalog(payload);
    if (!catalog.length) {
      return Response.json({ ok: false, error: "Katalog PosBot berhasil dihubungi, tetapi format daftar model belum dikenali. Tidak ada data yang diubah.", raw_keys: payload && typeof payload === "object" ? Object.keys(payload) : [] }, { status: 502 });
    }

    const { data: existing, error: existingError } = await db.from("generation_pricing")
      .select("provider,model,label,credits_per_generation,enabled,config").eq("provider", "posbot").limit(500);
    if (existingError) return Response.json({ ok: false, error: "Daftar model lokal gagal dibaca: " + existingError.message }, { status: 500 });

    const existingById = new Map((existing || []).map((row: any) => [String(row.model), row]));
    const insertRows = catalog.filter(item => item.supported && !existingById.has(item.id)).map(item => ({
      provider: "posbot",
      model: item.id,
      label: item.label,
      credits_per_generation: 0,
      enabled: false,
      config: { category: item.category || "Belum dikategorikan", inputs: item.inputs, output: item.output, catalog_source: "posbot" }
    }));

    if (insertRows.length) {
      const { error: insertError } = await db.from("generation_pricing").insert(insertRows);
      if (insertError) return Response.json({ ok: false, error: "Katalog terbaca, tetapi penyimpanan model baru gagal: " + insertError.message }, { status: 500 });
    }

    return Response.json({
      ok: true,
      provider: "PosBot",
      catalog_count: catalog.length,
      supported_count: catalog.filter(item => item.supported).length,
      inserted_count: insertRows.length,
      existing_count: existingById.size,
      unsupported_count: catalog.filter(item => !item.supported).length,
      models: catalog.map(item => ({ id: item.id, label: item.label, supported: item.supported, already_configured: existingById.has(item.id) }))
    });
  } catch (error: any) {
    return Response.json({ ok: false, error: error?.name === "TimeoutError" ? "PosBot tidak merespons dalam 25 detik." : String(error?.message || "Gagal mengambil katalog PosBot.") }, { status: 502 });
  }
}
