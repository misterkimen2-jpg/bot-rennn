import type { NextRequest } from "next/server";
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

  let body: any;
  try { body = await req.json(); } catch { return Response.json({ ok: false, error: "Format permintaan tidak valid." }, { status: 400 }); }
  const message = String(body?.message || "").trim();
  if (!message || Array.from(message).length > 4000) {
    return Response.json({ ok: false, error: "Pesan wajib diisi dan maksimal 4.000 karakter." }, { status: 400 });
  }

  const { data: customers, error: customersError } = await adminDb.from("profiles")
    .select("id").eq("role", "user").eq("status", "active").limit(5000);
  if (customersError) return Response.json({ ok: false, error: "Daftar pelanggan gagal dimuat." }, { status: 500 });
  const userIds = (customers || []).map((x: any) => x.id);
  if (!userIds.length) return Response.json({ ok: true, total: 0, sent: 0, failed: 0, failures: [] });

  const { data: accounts, error: accountsError } = await adminDb.from("telegram_accounts")
    .select("telegram_user_id,user_id").in("user_id", userIds);
  if (accountsError) return Response.json({ ok: false, error: "Akun Telegram pelanggan gagal dimuat." }, { status: 500 });

  const targets = [...new Set((accounts || []).map((x: any) => Number(x.telegram_user_id)).filter((x: number) => Number.isSafeInteger(x) && x > 0))];
  let sent = 0;
  const failures: Array<{ chat_id: number; error: string }> = [];
  for (let i = 0; i < targets.length; i += 20) {
    const batch = targets.slice(i, i + 20);
    const results = await Promise.all(batch.map(async (chatId: number) => {
      try {
        const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text: message }),
          signal: AbortSignal.timeout(15000)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result?.ok) throw new Error(String(result?.description || "Telegram menolak pesan."));
        return { ok: true as const, chatId };
      } catch (error) {
        return { ok: false as const, chatId, error: String(error).slice(0, 180) };
      }
    }));
    for (const result of results) {
      if (result.ok) sent++;
      else failures.push({ chat_id: result.chatId, error: result.error });
    }
  }
  return Response.json({ ok: true, total: targets.length, sent, failed: failures.length, failures: failures.slice(0, 30) });
}
