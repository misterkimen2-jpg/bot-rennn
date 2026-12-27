import { NextRequest } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { readAdminSession } from "@/lib/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = readAdminSession(req);
  if (!session) return Response.json({ ok: false, error: "Sesi admin tidak ditemukan atau sudah kedaluwarsa." }, { status: 401 });
  const botToken = process.env.TELEGRAM_BOT_TOKEN || "";
  if (!process.env.DATABASE_URL || !botToken) {
    return Response.json({ ok: false, error: "Konfigurasi PostgreSQL Kosting atau token bot belum lengkap." }, { status: 503 });
  }
  const adminDb = createClient();
  const { data: profile, error: profileError } = await adminDb.from("profiles")
    .select("id,role,status").eq("id", session.userId).maybeSingle();
  if (profileError || !profile || profile.role !== "admin" || profile.status !== "active") {
    return Response.json({ ok: false, error: "Akses khusus admin aktif." }, { status: 403 });
  }

