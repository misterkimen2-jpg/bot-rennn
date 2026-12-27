import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@/lib/kosting-db";
import { ADMIN_SESSION_COOKIE, createAdminSession, sessionCookieOptions } from "@/lib/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const configured = process.env.ADMIN_PASSWORD || "";
    if (configured.length < 16) return NextResponse.json({ error: "ADMIN_PASSWORD belum diatur di Environment Variables Kosting (minimal 16 karakter)." }, { status: 503 });
    const body = await request.json().catch(() => ({}));
    const supplied = String(body?.password || "");
    const a = Buffer.from(configured);
    const b = Buffer.from(supplied);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "Password admin salah." }, { status: 401 });

    const db = createClient();
    const admins = await db.from("profiles").select("id,display_name,role,status").eq("role", "admin").eq("status", "active").order("created_at", { ascending: true }).limit(2);
    if (admins.error) return NextResponse.json({ error: "Database Kosting gagal memeriksa akun admin: " + admins.error.message }, { status: 503 });
    if (!admins.data?.length) return NextResponse.json({ error: "Belum ada profil admin aktif di database Kosting." }, { status: 403 });
    if (admins.data.length > 1) return NextResponse.json({ error: "Ditemukan lebih dari satu admin aktif. Tetapkan satu admin utama sebelum login password." }, { status: 409 });

    const admin = admins.data[0];
    const response = NextResponse.json({ ok: true, user: { id: admin.id, email: "Admin BOT RENNN" } });
    response.cookies.set(ADMIN_SESSION_COOKIE, createAdminSession(admin.id), sessionCookieOptions());
    return response;
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Login admin gagal." }, { status: 500 });
  }
}
