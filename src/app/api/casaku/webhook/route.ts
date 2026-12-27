import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/kosting-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const WEBHOOK_SECRET = process.env.CASAKU_WEBHOOK_SECRET || "";
const TG = process.env.TELEGRAM_BOT_TOKEN || "";
const KAZAMA_WEBHOOK_URL = "https://kazamaai.my.id/api/casaku/webhook";
const db = createClient(process.env.SUPABASE_URL || "", SERVICE);

function hex(bytes: Uint8Array) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2,"0")).join("");
}
function constantTimeEqual(a:string,b:string) {
  if(a.length!==b.length)return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function sign(raw:string) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(WEBHOOK_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(raw))));
}
async function notifyTelegram(userId:string,amount:number,balance:number) {
  if(!TG)return;
  const {data,error}=await db.from("telegram_accounts").select("telegram_user_id").eq("user_id",userId).maybeSingle();
  if(error||!data?.telegram_user_id)return;
  await fetch("https://api.telegram.org/bot"+TG+"/sendMessage",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({chat_id:data.telegram_user_id,text:"✅ <b>PEMBAYARAN BERHASIL</b>\n\nTop up QRIS Casaku sudah terverifikasi.\nSaldo bertambah: <b>Rp"+amount.toLocaleString("id-ID")+"</b>\nSaldo sekarang: <b>Rp"+balance.toLocaleString("id-ID")+"</b>\n\nTerima kasih sudah menggunakan BOT RENNN.",parse_mode:"HTML"})
  }).catch(error=>console.error("[CASAKU_TELEGRAM_NOTIFY]",error));
}
export async function POST(request:NextRequest) {
  if(!WEBHOOK_SECRET)return NextResponse.json({error:"Webhook belum dikonfigurasi."},{status:500});
  const raw=await request.text();
  const supplied=(request.headers.get("x-casaku-signature")||"").trim().toLowerCase();
  if(!/^[a-f0-9]{64}$/.test(supplied))return NextResponse.json({error:"Signature tidak valid."},{status:401});
  const expected=await sign(raw);
  if(!constantTimeEqual(supplied,expected))return NextResponse.json({error:"Signature tidak valid."},{status:401});
  let payload:any;try{payload=JSON.parse(raw);}catch{return NextResponse.json({error:"JSON tidak valid."},{status:400});}
  const transactionId=String(payload?.transactionId||"").trim();
  const amount=Number(payload?.amount);
  if(payload?.status!=="paid"||!transactionId||!Number.isSafeInteger(amount)||amount<=0)return NextResponse.json({ok:true,ignored:true});
  const {data:ownTopup,error:lookupError}=await db.from("topup_requests").select("id").eq("payment_method","casaku_qris").eq("payment_reference",transactionId).maybeSingle();
  if(lookupError){console.error("[CASAKU_ROUTE_LOOKUP]",lookupError.message);return NextResponse.json({error:"Pemeriksaan transaksi gagal."},{status:500});}
  if(!ownTopup){
    try{
      const forwarded=await fetch(KAZAMA_WEBHOOK_URL,{method:"POST",headers:{"content-type":request.headers.get("content-type")||"application/json","x-casaku-signature":supplied},body:raw,signal:AbortSignal.timeout(8000)});
      if(!forwarded.ok)return NextResponse.json({error:"Webhook tujuan lain gagal."},{status:502});
      return NextResponse.json({ok:true,routed:"other_app"});
    }catch(error){console.error("[CASAKU_FORWARD]",error);return NextResponse.json({error:"Webhook tujuan lain tidak tersedia."},{status:502});}
  }
  const paidAt=payload?.paidAt&&!Number.isNaN(Date.parse(payload.paidAt))?new Date(payload.paidAt).toISOString():new Date().toISOString();
  const {data,error}=await db.rpc("casaku_confirm_topup",{p_transaction_id:transactionId,p_paid_amount:amount,p_paid_at:paidAt});
  if(error){console.error("[CASAKU_CONFIRM]",error.message);return NextResponse.json({error:"Konfirmasi pembayaran gagal."},{status:500});}
  if(data?.ok&&!data?.already_processed&&data?.user_id)await notifyTelegram(String(data.user_id),Number(data.credited||0),Number(data.balance_after||0));
  return NextResponse.json({ok:true,routed:"bot_rennn",already_processed:Boolean(data?.already_processed)});
}
