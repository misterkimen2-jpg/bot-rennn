import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/kosting-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TABLES = new Set([
  "admin_broadcasts","admin_telegram_whitelist","affiliate_accounts","affiliate_commissions",
  "affiliate_pending_referrals","affiliate_referrals","affiliate_settings","affiliate_withdrawals",
  "credit_transactions","generation_download_tokens","generation_jobs","generation_pricing",
  "platform_settings","profiles","sml_generator_sessions","telegram_accounts","telegram_bot_messages",
  "telegram_generator_sessions","telegram_group_memberships","topup_payment_events","topup_requests","wallets"
]);
const RPCS = new Set([
  "admin_adjust_credits","admin_manual_topup","admin_save_generation_pricing",
  "admin_save_platform_setting","admin_update_affiliate_settings","admin_set_affiliate_status",
  "admin_record_affiliate_payout","admin_set_user_status","admin_review_topup"
]);
async function authorize(request: NextRequest, db: any) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok:false as const, status:401, message:"Sesi login tidak ditemukan." };
  const auth = await db.auth.getUser(token);
  if (auth.error || !auth.data.user?.id) return { ok:false as const, status:401, message:"Sesi login tidak valid." };
  const profile = await db.from("profiles").select("role,status").eq("id",auth.data.user.id).maybeSingle();
  if (profile.error || !profile.data || profile.data.role !== "admin" || profile.data.status !== "active") {
    return { ok:false as const, status:403, message:"Akses khusus administrator." };
  }
  return { ok:true as const, userId:auth.data.user.id };
}
export async function POST(request:NextRequest) {
  try {
    const db = createClient(process.env.SUPABASE_URL || "", process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "");
    const auth = await authorize(request, db);
    if (!auth.ok) return NextResponse.json({data:null,error:{message:auth.message}},{status:auth.status});
    db.setUserId(auth.userId);
    const body = await request.json();
    if (body?.kind === "rpc") {
      const name=String(body.name||"");
      if (!RPCS.has(name)) return NextResponse.json({data:null,error:{message:"Fungsi tidak diizinkan."}},{status:403});
      const result=await db.rpc(name,body.args||{});
      return NextResponse.json(result,{status:result.error?400:200});
    }
    if (body?.kind !== "query") return NextResponse.json({data:null,error:{message:"Jenis permintaan tidak valid."}},{status:400});
    const spec=body.spec||{};
    const table=String(spec.table||"");
    if (!TABLES.has(table) || spec.operation !== "select") return NextResponse.json({data:null,error:{message:"Operasi database tidak diizinkan."}},{status:403});
    let query:any=db.from(table).select(String(spec.selected||"*"),{count:spec.countMode||undefined,head:Boolean(spec.headOnly)});
    for(const f of (Array.isArray(spec.filters)?spec.filters:[])){
      const c=String(f.column||""), op=String(f.op||"");
      if(op==="OR") query=query.or(String(f.value||""));
      else if(op==="IN") query=query.in(c,Array.isArray(f.value)?f.value:[]);
      else if(op==="IS NULL") query=query.is(c,null);
      else if(op==="IS NOT NULL") query=query.not(c,"is",null);
      else if(op==="NOT IN") query=query.not(c,"in",f.value);
      else if(op==="=") query=query.eq(c,f.value);
      else if(op==="<>" ) query=query.neq(c,f.value);
      else if(op===">") query=query.gt(c,f.value);
      else if(op===">=") query=query.gte(c,f.value);
      else if(op==="<") query=query.lt(c,f.value);
      else if(op==="<=") query=query.lte(c,f.value);
      else return NextResponse.json({data:null,error:{message:"Filter tidak didukung."}},{status:400});
    }
    for(const order of (Array.isArray(spec.orders)?spec.orders:[])) query=query.order(String(order.column),{ascending:order.ascending!==false});
    if(Number.isInteger(spec.limit)&&spec.limit>=0) query=query.limit(spec.limit);
    if(Number.isInteger(spec.offset)&&spec.offset>=0) query=query.range(spec.offset,spec.offset+Math.max(0,(spec.limit??500)-1));
    if(spec.singleMode==="single") query=query.single();
    else if(spec.singleMode==="maybe") query=query.maybeSingle();
    const result=await query;
    return NextResponse.json(result,{status:result.error?400:200});
  } catch(error:any) {
    console.error("[KOSTING_DB_API]",error);
    return NextResponse.json({data:null,error:{message:error?.message||"Kesalahan database."}},{status:500});
  }
}
