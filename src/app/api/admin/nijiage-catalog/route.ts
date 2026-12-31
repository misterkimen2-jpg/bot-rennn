import type { NextRequest } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { readAdminSession } from "@/lib/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BASE = "https://api.nijiage.com/v1";
const SELECTED = [
  { id: "minimax-h3-线路5", label: "MiniMax H3", price: 7000, cost: 1108, category: "MiniMax H3", duration: "provider_default", resolution: "provider_default" },
  { id: "muye-happywan-720p", label: "HappyWan 45s 720p", price: 11500, cost: 5538, category: "HappyWan", duration: 45, resolution: "720p" },
  { id: "muye-seedance-2.6-flash-1080p", label: "Seedance 2.6 Flash 1080p", price: 12500, cost: 6368, category: "Seedance 2.6 Flash", duration: 30, resolution: "1080p" },
  { id: "muye-seedance-2.6-1080p", label: "Seedance 2.6 1080p", price: 13000, cost: 6922, category: "Seedance 2.6", duration: 30, resolution: "1080p" },
  { id: "seedance-2.5-line-e", label: "Seedance 2.5 E 720p", price: 15500, cost: 9691, category: "Seedance 2.5 E", duration: 5, resolution: "720p" },
  { id: "kling-v4.5-preview-line-t1080", label: "Kling 4.5 Preview 1080p", price: 0, cost: null, category: "Kling 4.5", duration: "provider_default", resolution: "1080p" }
];

export async function POST(request: NextRequest) {
  const session = readAdminSession(request);
  if (!session) return Response.json({ ok: false, error: "Sesi admin tidak ditemukan atau sudah kedaluwarsa." }, { status: 401 });
  const db = createClient();
  const { data: profile, error: profileError } = await db.from("profiles")
    .select("id,role,status").eq("id", session.userId).maybeSingle();
  if (profileError || !profile || profile.role !== "admin" || profile.status !== "active") {
    return Response.json({ ok: false, error: "Akses khusus administrator aktif." }, { status: 403 });
  }

  const apiKey = process.env.NIJIAGE_API_KEY || "";
  if (!apiKey) return Response.json({ ok: false, error: "NIJIAGE_API_KEY belum diatur di environment Kosting." }, { status: 503 });

  try {
    const response = await fetch(BASE + "/videos/models", {
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
      cache: "no-store", signal: AbortSignal.timeout(25000)
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.ok === false || payload?.success === false) {
      return Response.json({ ok: false, error: "Katalog model Nijiage gagal dibaca (HTTP " + response.status + ")." }, { status: 502 });
    }
    const catalog = Array.isArray(payload) ? payload :
      [payload?.data, payload?.models, payload?.result, payload?.items].find(Array.isArray) || [];
    const catalogById = new Map(catalog.map((x: any) => [String(typeof x === "string" ? x : x?.id || x?.model || x?.model_id || ""), x]));
    const available = new Set(catalogById.keys());
    const missing = SELECTED.filter(x => !available.has(x.id));
    if (missing.length) {
      return Response.json({ ok: false, error: "ID model pilihan tidak ditemukan di katalog Nijiage: " + missing.map(x => x.id).join(", "), missing }, { status: 409 });
    }

    const rows = SELECTED.map(x => ({
      provider: "nijiage",
      model: x.id,
      label: x.label,
      credits_per_generation: x.price,
      enabled: false,
      config: {
        category: x.category,
        inputs: [{ name: "prompt", type: "text", required: true }, { name: "reference_media", type: "media", required: false }],
        output: { resolution: x.resolution, duration: x.duration },
        provider_cost_idr: x.cost,
        gross_margin_idr: x.cost === null || !x.price ? null : x.price - x.cost,
        provider_catalog_pricing: (catalogById.get(x.id) as any)?.pricing || (catalogById.get(x.id) as any)?.price || null,
        pricing_status: x.price > 0 && x.cost !== null ? "configured" : "pending_admin_price_and_cost",
        currency: "IDR",
        catalog_source: "nijiage",
        integration: "nijiage",
        activation_note: "Nonaktif sampai alur generate dan pengiriman Telegram selesai diuji."
      }
    }));
    const { error } = await db.from("generation_pricing").upsert(rows, { onConflict: "provider,model" });
    if (error) return Response.json({ ok: false, error: "Sinkronisasi ke PostgreSQL gagal: " + error.message }, { status: 500 });

    return Response.json({
      ok: true, provider: "Nijiage", synced_count: rows.length,
      enabled_count: 0, status: "synced_inactive",
      models: rows.map(x => ({ model: x.model, label: x.label, provider_cost_idr: x.config.provider_cost_idr, sale_price_idr: x.credits_per_generation, gross_margin_idr: x.config.gross_margin_idr, pricing_status: x.config.pricing_status, enabled: x.enabled })),
      note: "Enam model disinkronkan ke PostgreSQL. Lima model mempertahankan harga yang sudah ditetapkan; Kling 4.5 Preview ditambahkan nonaktif dengan harga Rp0 sementara karena biaya provider dan harga jualnya belum dikonfirmasi. Semua model tetap nonaktif sampai alur generate dan pengiriman Telegram diuji."
    });
  } catch (error: any) {
    return Response.json({ ok: false, error: error?.name === "TimeoutError" ? "API Nijiage tidak merespons dalam 25 detik." : "Sinkronisasi Nijiage gagal menghubungi API." }, { status: 502 });
  }
}
