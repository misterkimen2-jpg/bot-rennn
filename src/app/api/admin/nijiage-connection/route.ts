import type { NextRequest } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { readAdminSession } from "@/lib/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NIJIAGE_BASE = "https://api.nijiage.com/v1";

export async function GET(request: NextRequest) {
  const session = readAdminSession(request);
  if (!session) {
    return Response.json(
      { ok: false, error: "Sesi admin tidak ditemukan atau sudah kedaluwarsa." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const db = createClient();
    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("id,role,status")
      .eq("id", session.userId)
      .maybeSingle();

    if (profileError || !profile || profile.role !== "admin" || profile.status !== "active") {
      return Response.json(
        { ok: false, error: "Akses khusus administrator aktif." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
  } catch {
    return Response.json(
      { ok: false, error: "Pemeriksaan sesi admin melalui database gagal." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  const apiKey = process.env.NIJIAGE_API_KEY || "";
  if (!apiKey) {
    return Response.json(
      { ok: false, error: "NIJIAGE_API_KEY belum diatur di environment Kosting." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const response = await fetch(NIJIAGE_BASE + "/videos/models", {
      method: "GET",
      headers: {
        Authorization: "Bearer " + apiKey,
        Accept: "application/json"
      },
      cache: "no-store",
      signal: AbortSignal.timeout(25000)
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.ok === false || payload?.success === false) {
      return Response.json(
        {
          ok: false,
          provider: "Nijiage",
          connection: "failed",
          http_status: response.status,
          error: "API Nijiage menolak permintaan daftar model. Periksa status API dan konfigurasi key."
        },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const candidates = Array.isArray(payload)
      ? payload
      : [payload?.data, payload?.models, payload?.result, payload?.items].find(Array.isArray) || [];

    const models = candidates.map((item: any) => {
      if (typeof item === "string") return { id: item };
      if (!item || typeof item !== "object") return null;
      return {
        id: String(item.id || item.model || item.model_id || item.name || ""),
        name: String(item.name || item.label || item.display_name || item.id || item.model || ""),
        resolutions: item.resolutions || item.supported_resolutions || undefined,
        durations: item.durations || item.supported_durations || undefined,
        pricing: item.pricing || item.price || undefined
      };
    }).filter((item: any) => item && item.id);

    return Response.json(
      {
        ok: true,
        provider: "Nijiage",
        connection: "connected",
        api_key_configured: true,
        endpoint: "/v1/videos/models",
        http_status: response.status,
        model_count: models.length,
        models,
        note: models.length
          ? "Koneksi API dan endpoint katalog berhasil. Belum ada model yang diaktifkan atau diubah di database."
          : "Endpoint merespons sukses, tetapi format daftar model belum dikenali. Tidak ada data yang diubah.",
        raw_response_keys: payload && typeof payload === "object" && !Array.isArray(payload)
          ? Object.keys(payload)
          : []
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error: any) {
    const timeout = error?.name === "TimeoutError";
    return Response.json(
      {
        ok: false,
        provider: "Nijiage",
        connection: "failed",
        error: timeout
          ? "API Nijiage tidak merespons dalam 25 detik."
          : "Server Kosting gagal menjangkau API Nijiage. Periksa jaringan server atau status API."
      },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
