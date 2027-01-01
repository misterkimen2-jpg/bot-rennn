import type { NextRequest } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { readAdminSession } from "@/lib/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BASE = "https://api.nijiage.com/v1";
const SELECTED = [
  { id: "minimax-h3-线路5", label: "MiniMax H3" },
  { id: "muye-happywan-720p", label: "HappyWan 45s 720p" },
  { id: "muye-seedance-2.6-flash-1080p", label: "Seedance 2.6 Flash 1080p" },
  { id: "muye-seedance-2.6-1080p", label: "Seedance 2.6 1080p" },
  { id: "seedance-2.5-line-e", label: "Seedance 2.5 E 720p" },
  { id: "kling-v4.5-preview-line-t1080", label: "Kling 4.5 Preview 1080p" }
];

function collectModels(value: any, depth = 0): any[] {
  if (depth > 6 || value == null) return [];
  if (Array.isArray(value)) return value.flatMap(item =>
    typeof item === "string" ? [{ id: item }] : [item, ...collectModels(item?.models, depth + 1), ...collectModels(item?.data, depth + 1)]
  );
  if (typeof value === "object") {
    const own = value.id || value.model || value.model_id || value.name ? [value] : [];
    return [...own, ...["data", "models", "result", "items"].flatMap(key => collectModels(value[key], depth + 1))];
  }
  return [];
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
    const catalog = collectModels(payload);
    if (!catalog.length) {
      return Response.json({ ok: false, error: "Format katalog belum dikenali. Tidak ada konfigurasi atau harga yang diubah." }, { status: 502 });
    }
    const liveById = new Map(catalog.map((x: any) => [String(x.id || x.model || x.model_id || x.name || ""), x]));
    const ids = SELECTED.map(x => x.id);
    const { data: existing, error: existingError } = await db.from("generation_pricing")
      .select("model,label,credits_per_generation,enabled,config")
      .eq("provider", "nijiage").in("model", ids);
    if (existingError) throw existingError;
    const existingIds = new Set((existing || []).map((x: any) => String(x.model)));
    const missingRows = SELECTED.filter(x => !existingIds.has(x.id)).map(x => ({
      provider: "nijiage", model: x.id, label: x.label,
      credits_per_generation: 0, enabled: false,
      config: { integration: "nijiage", catalog_source: "nijiage", availability_status: "pending_admin_configuration",
        activation_note: "Harga dan spesifikasi wajib diverifikasi sebelum diaktifkan." }
    }));
    if (missingRows.length) {
      const { error } = await db.from("generation_pricing").insert(missingRows);
      if (error) throw error;
    }
    const models = SELECTED.map(x => {
      const live: any = liveById.get(x.id);
      const row: any = (existing || []).find((r: any) => String(r.model) === x.id);
      return {
        model: x.id,
        in_live_catalog: !!live,
        live_status: String(live?.status || live?.state || live?.availability || "not_provided"),
        configured: !!row,
        enabled: row?.enabled === true,
        sale_price_idr: Number(row?.credits_per_generation || 0)
      };
    });
    return Response.json({
      ok: true, provider: "Nijiage", checked_count: models.length,
      inserted_count: missingRows.length, models,
      note: "Pemeriksaan katalog tidak mengubah harga, spesifikasi, atau status aktif model yang sudah ada."
    });
  } catch (error: any) {
    return Response.json({ ok: false, error: error?.name === "TimeoutError" ? "API Nijiage tidak merespons dalam 25 detik." : "Pemeriksaan katalog Nijiage gagal." }, { status: 502 });
  }
}
