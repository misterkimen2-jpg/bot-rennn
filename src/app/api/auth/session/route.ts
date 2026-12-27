import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { readAdminSession } from "@/lib/admin-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = readAdminSession(request);
  if (!session) return NextResponse.json({ session: null });
  const db = createClient();
  const result = await db.from("profiles").select("id,display_name,role,status").eq("id", session.userId).maybeSingle();
  if (result.error || !result.data || result.data.role !== "admin" || result.data.status !== "active") {
    const response = NextResponse.json({ session: null });
    response.cookies.delete("bot_rennn_admin_session");
    return response;
  }
  return NextResponse.json({ session: { user: { id: result.data.id, email: "Admin BOT RENNN" }, access_token: "kosting-cookie-session" } });
}
