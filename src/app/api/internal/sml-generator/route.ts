import { after } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { storeProviderVideo, isSylnObject, headSylnObject } from "@/lib/syln-storage";

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const SML_KEY = process.env.SML_API_KEY || "";
const TG = process.env.TELEGRAM_BOT_TOKEN || "";
const SML_BASE = "https://api.smlgen1.biz.id/sml-api/v1";
const db = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } });
const EdgeRuntime = { waitUntil: (task: Promise<unknown>) => after(async () => { await task; }) };

const BOT_RENNN_PUBLIC_URL = (process.env.BOT_RENNN_PUBLIC_URL || "https://bot-rennn.kosting.my.id").replace(/\/$/, "");
async function createDownloadLink(job: any) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes).map(x => x.toString(16).padStart(2, "0")).join("");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { error } = await db.from("generation_download_tokens").insert({
    token_hash: tokenHash, job_id: job.id, user_id: job.user_id, expires_at: expiresAt
  });
  if (error) throw new Error("Tautan unduhan BOT RENNN gagal disiapkan.");
  return { url: BOT_RENNN_PUBLIC_URL + "/api/video-download/" + token, expiresAt };
}

async function deliverWithPrivateLink(job: any, caption: string, attempt: number, inputMedia: any) {
  const link = await createDownloadLink(job);
  await telegram("sendMessage", {
    chat_id: Number(job.telegram_chat_id),
    text: caption + "\n\n📥 Video tidak dapat dikirim langsung ke Telegram. Unduh melalui tautan BOT RENNN berikut:\n<a href=\"" + link.url + "\">📥 UNDUH VIDEO</a>\n\nTautan unduhan berlaku selama 24 jam. Jangan bagikan tautan ini kepada orang lain.",
    parse_mode: "HTML"
  });
  const { error } = await db.from("generation_jobs").update({
    telegram_sent_at: new Date().toISOString(), delivery_status: "sent",
    output_expires_at: link.expiresAt,
    input_media: { ...inputMedia, __sml_result_storage_path: null, __sml_delivery_attempts: attempt }
  }).eq("id", job.id);
  if (error) throw error;
  await cleanupJobMedia(job);
  return link;
}


const SML_MEDIA_BUCKET = "sml-temp-media";
const TELEGRAM_MAX_FILE_BYTES = 20 * 1024 * 1024;
const SML_OUTPUT_MAX_BYTES = 50 * 1024 * 1024;
function fallbackMime(kind:string,path:string) {
 const ext=path.split("?")[0].split(".").pop()?.toLowerCase()||"";
 const map:Record<string,string>={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",gif:"image/gif",mp4:"video/mp4",mov:"video/quicktime",webm:kind==="audio"?"audio/webm":"video/webm",mp3:"audio/mpeg",m4a:"audio/mp4",aac:"audio/aac",ogg:"audio/ogg",opus:"audio/ogg",wav:"audio/wav"};
 return map[ext]||(kind==="image"?"image/jpeg":kind==="video"?"video/mp4":"audio/mpeg");
}
async function cleanupStoragePaths(_paths:string[]) { return; }
function mediaB64url(input:string) {
 const bytes=new TextEncoder().encode(input);let binary="";for(const b of bytes)binary+=String.fromCharCode(b);
 return btoa(binary).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
}
async function mediaHmacKey() { return crypto.subtle.importKey("raw",new TextEncoder().encode(SERVICE),{name:"HMAC",hash:"SHA-256"},false,["sign"]); }
async function mediaRelayToken(fileId:string,kind:string) {
 const payload=mediaB64url(JSON.stringify({file_id:fileId,kind,exp:Date.now()+45*60*1000}));
 const sig=await crypto.subtle.sign("HMAC",await mediaHmacKey(),new TextEncoder().encode(payload));
 const signature=btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
 return payload+"."+signature;
}
async function uploadTelegramMedia(marker:string) {
 const m=/^tgfile:(image|video|audio):([^:]+)$/.exec(marker);
 if(!m)throw new Error("Lampiran media tidak valid.");
 const token=await mediaRelayToken(m[2],m[1]);
 return {url:BOT_RENNN_PUBLIC_URL+"/api/internal/telegram-media?token="+encodeURIComponent(token),path:""};
}
async function resolveMedia(payload:any) {
 const out={...payload},paths:string[]=[],videoDurations:number[]=[],audioDurations:number[]=[];
 try {
  for(const key of ["images","videos","audios"]) {
   if(!Array.isArray(out[key]))continue;
   const values=[];
   for(const item of out[key]) {
    const marker=typeof item==="string"?item:String(item?.marker||"");
    if(key==="videos")videoDurations.push(Number(typeof item==="object"?item?.duration||0:0));
    if(key==="audios")audioDurations.push(Number(typeof item==="object"?item?.duration||0:0));
    if(marker.startsWith("tgfile:")){const up=await uploadTelegramMedia(marker);paths.push(up.path);values.push(up.url);}
    else if(typeof item==="string")values.push(item);
    else if(item?.url&&typeof item.url==="string")values.push(item.url);
    else throw new Error("Format referensi media tidak valid.");
   }
   out[key]=values;
  }
  out.__sml_video_durations=videoDurations;
  out.__sml_audio_durations=audioDurations;
  return {payload:out,storagePaths:paths};
 } catch(e){await cleanupStoragePaths(paths);throw e;}
}
async function cleanupJobMedia(_job:any) { return; }
async function sml(path: string, init: RequestInit = {}) {
  if (!SML_KEY) throw new Error("SML_API_KEY belum diatur di environment Kosting.");
  const res = await fetch(SML_BASE + path, {
    ...init,
    headers: { "X-SML-Key": SML_KEY, "Content-Type": "application/json", ...(init.headers || {}) },
    signal: init.signal || AbortSignal.timeout(45000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    const reason = String(data?.error || data?.message || data?.detail || ("SML HTTP " + res.status));
    const err: any = new Error(reason);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}
async function telegram(method: string, body: Record<string, unknown>) {
  if (!TG) throw new Error("TELEGRAM_BOT_TOKEN belum dikonfigurasi.");
  const res = await fetch("https://api.telegram.org/bot" + TG + "/" + method, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) throw new Error(data?.description || ("Telegram " + method + " gagal"));
  return data.result;
}
async function notify(chatId: number, message: string) {
  try { await telegram("sendMessage", { chat_id: chatId, text: message, parse_mode: "HTML" }); }
  catch (e) { console.error("[SML_NOTIFY]", String(e).slice(0, 200)); }
}

function scheduleDeliveryRetry(jobId: string) {
  EdgeRuntime.waitUntil((async () => {
    await new Promise(r => setTimeout(r, 30000));
    try {
      await fetch(BOT_RENNN_PUBLIC_URL + "/api/internal/sml-generator", {
        method: "POST",
        headers: { Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "retry_delivery", job_id: jobId }),
        signal: AbortSignal.timeout(25000)
      });
    } catch (e) { console.error("[SML_DELIVERY_RETRY]", String(e).slice(0, 200)); }
  })());
}
async function deliver(job: any, providerUrl: string) {
  if (!job.telegram_chat_id) return;
  const inputMedia = job.input_media && typeof job.input_media === "object" ? job.input_media : {};
  const attempt = Number(inputMedia.__sml_delivery_attempts || 0) + 1;
  const caption = "✅ <b>VIDEO SELESAI</b>\\nModel: " + String(job.model_label || job.model).replace(/[&<>]/g, "") + "\\nFormat hasil: MP4.";
  try {
    const stored = isSylnObject(providerUrl)
      ? { reference: providerUrl, size: (await headSylnObject(providerUrl.slice(5))).size }
      : await storeProviderVideo(providerUrl, String(job.id));
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const { error: storageUpdateError } = await db.from("generation_jobs").update({
      result_url: stored.reference, output_expires_at: expiresAt
    }).eq("id", job.id);
    if (storageUpdateError) throw storageUpdateError;
    const storedJob = { ...job, result_url: stored.reference };
    const link = await createDownloadLink(storedJob);
    if (stored.size > 50 * 1024 * 1024 || stored.size <= 0) {
      await deliverWithPrivateLink(storedJob, caption, attempt, inputMedia);
      return;
    }
    try {
      const sent = await telegram("sendVideo", {
        chat_id: Number(job.telegram_chat_id), video: link.url,
        caption, parse_mode: "HTML", supports_streaming: true
      });
      const mid = Number(sent?.message_id);
      if (Number.isSafeInteger(mid) && mid > 0) {
        await db.from("telegram_bot_messages").upsert(
          { chat_id: Number(job.telegram_chat_id), message_id: mid },
          { onConflict: "chat_id,message_id" }
        );
      }
      const { error } = await db.from("generation_jobs").update({
        telegram_sent_at: new Date().toISOString(), delivery_status: "sent",
        output_expires_at: expiresAt,
        input_media: { ...inputMedia, __sml_result_storage_path: null, __sml_delivery_attempts: attempt }
      }).eq("id", job.id);
      if (error) throw error;
      await cleanupJobMedia(job);
    } catch (telegramError) {
      console.warn("[SML_BOT_RENNN_SEND_VIDEO_FALLBACK]", String(telegramError).slice(0, 180));
      await deliverWithPrivateLink(storedJob, caption, attempt, inputMedia);
    }
  } catch (e) {
    console.error("[SML_DELIVERY]", String(e).slice(0, 300));
    await db.from("generation_jobs").update({
      delivery_status: "retrying",
      error_message: "Video selesai, pengiriman BOT RENNN perlu dicoba ulang."
    }).eq("id", job.id);
    if (attempt < 5) scheduleDeliveryRetry(String(job.id));
    else await notify(Number(job.telegram_chat_id),
      "⚠️ Video sudah selesai, tetapi pengiriman melalui BOT RENNN belum berhasil. Silakan hubungi admin BOT RENNN.");
  }
}
async function refund(jobId: string, reason: string) {
  const { data, error } = await db.rpc("sml_refund_generation_job", { p_job_id: jobId, p_error: reason.slice(0, 500) });
  if (error) throw error;
  const { data: job } = await db.from("generation_jobs").select("telegram_chat_id,model_label,input_media").eq("id", jobId).maybeSingle();
  if (job?.telegram_chat_id && data?.refunded) await notify(Number(job.telegram_chat_id), "❌ Generate gagal. Saldo dikembalikan otomatis.\nModel: " + String(job.model_label || "Video"));
  if(job)await cleanupJobMedia(job);
  return data;
}
function schedulePoll(jobId: string) {
  EdgeRuntime.waitUntil((async () => {
    await new Promise(r => setTimeout(r, 30000));
    try {
      await fetch(BOT_RENNN_PUBLIC_URL + "/api/internal/sml-generator", {
        method: "POST",
        headers: { Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "poll", job_id: jobId }),
        signal: AbortSignal.timeout(25000)
      });
    } catch (e) { console.error("[SML_SCHEDULE_POLL]", String(e).slice(0, 200)); }
  })());
}
async function pollJob(jobId: string) {
  const { data: job, error } = await db.from("generation_jobs").select("*").eq("id", jobId).eq("provider", "sml").maybeSingle();
  if (error || !job || ["completed", "failed", "cancelled"].includes(job.status)) return;
  if (!job.provider_job_id) { schedulePoll(jobId); return; }
  const attempt = Number(job.attempt_count || 0) + 1;
  try {
    const status = await sml("/status/" + encodeURIComponent(String(job.provider_job_id)));
    const state = String(status?.status || status?.data?.status || "").toLowerCase();
    const output = String(status?.output_url || status?.data?.output_url || status?.result?.output_url || "");
    if (state === "done" || state === "completed" || state === "succeeded") {
      if (!output) {
        await db.from("generation_jobs").update({ status: "processing", attempt_count: attempt, error_message: "Job selesai tetapi tautan hasil belum tersedia." }).eq("id", jobId);
        schedulePoll(jobId);
      } else {
        await db.from("generation_jobs").update({ status: "completed", result_url: output, completed_at: new Date().toISOString(), error_message: null }).eq("id", jobId);
        // Keep the generated file on the SML provider CDN; no Supabase Storage copy.
        await deliver(job, output);
      }
    } else if (state === "failed" || state === "error" || status?.ok === false) {
      await refund(jobId, String(status?.error || status?.message || "SML job failed"));
    } else {
      await db.from("generation_jobs").update({ status: "processing", attempt_count: attempt }).eq("id", jobId);
      schedulePoll(jobId);
    }
  } catch (e) {
    const msg = String(e);
    await db.from("generation_jobs").update({ status: "processing", attempt_count: attempt, error_message: msg.slice(0, 400) }).eq("id", jobId);
    schedulePoll(jobId);
  }
}
function isDefinitiveClientError(status: number) {
  return [400, 401, 402, 403, 422].includes(status);
}
async function submit(body: any) {
  const userId = String(body.user_id || "");
  const chatId = Number(body.chat_id);
  const modelId = String(body.model || "");
  const idempotencyKey = String(body.idempotency_key || "");
  if (!userId || !Number.isSafeInteger(chatId) || !modelId || !/^[a-f0-9-]{36}$/i.test(idempotencyKey)) {
    throw new Error("Permintaan SML tidak valid.");
  }
  const { data: model, error: modelError } = await db.from("generation_pricing")
    .select("model,label,credits_per_generation,enabled,config")
    .eq("provider", "sml").eq("model", modelId).eq("enabled", true).maybeSingle();
  if (modelError || !model) throw new Error("Model SML tidak aktif atau tidak ditemukan.");
  if (!SML_KEY) throw new Error("SML_API_KEY belum diatur di environment Kosting.");
  const config = model.config || {};
  const incomingPayload = body.payload || {};
  const payload = incomingPayload;
  const type = String(config.sml_type || "");
  const resolution = String(payload.resolution || "").toLowerCase();
  const duration = Number(payload.duration);
  const prompt = String(payload.prompt || "");
  if (!type || resolution !== String(config.resolution || "").toLowerCase()) throw new Error("Resolusi atau tipe model SML tidak valid.");
  const maxPrompt = Number(config.prompt_max_chars || 14000);
  if (!prompt.trim() || Array.from(prompt).length > maxPrompt) throw new Error("Prompt wajib diisi dan maksimal " + maxPrompt.toLocaleString("id-ID") + " karakter.");
  const durations = Array.isArray(config.duration_options) ? config.duration_options.map(Number) : [];
  if (durations.length && !durations.includes(duration)) throw new Error("Durasi tidak didukung model ini.");
  if (!durations.length && (!Number.isInteger(duration) || duration < Number(config.duration_min || 5) || duration > Number(config.duration_max || 30))) {
    throw new Error("Durasi di luar batas model ini.");
  }
  const ratioOptions = Array.isArray(config.aspect_ratio_options) ? config.aspect_ratio_options.map((x: any) => String(x).toLowerCase()) : [];
  if (ratioOptions.length && !ratioOptions.includes(String(payload.aspect_ratio || "").toLowerCase())) throw new Error("Rasio tidak didukung model ini.");
  const images = Array.isArray(payload.images) ? payload.images : [];
  const videos = Array.isArray(payload.videos) ? payload.videos : [];
  const audios = Array.isArray(payload.audios) ? payload.audios : [];
  const videoDurations = videos.map((x:any)=>Number(typeof x==="object"?x?.duration||0:0));
  const audioDurations = audios.map((x:any)=>Number(typeof x==="object"?x?.duration||0:0));
  if (type === "wan-3.0" && images.length < 1) throw new Error("WAN 3.0 wajib menggunakan minimal 1 foto.");
  if (images.length > (type.startsWith("happy-wan") ? 50 : type === "wan-3.0" ? 10 : (type === "seedance-2.5-vip" || type === "seedance-2.6") ? 30 : 10)) throw new Error("Jumlah foto melebihi batas model.");
  if (videos.length > (type === "wan-3.0" || type === "seedance-2.6-flash" ? 5 : 10)) throw new Error("Jumlah video referensi melebihi batas model.");
  if (audios.length > (type === "wan-3.0" || type === "seedance-2.6-flash" ? 5 : 10)) throw new Error("Jumlah audio referensi melebihi batas model.");
  if (videos.some((n:number,i:number)=>!Number.isFinite(videoDurations[i])||videoDurations[i]<=0)) throw new Error("Durasi video referensi tidak terbaca. Kirim ulang melalui tipe Video Telegram.");
  if (audios.some((n:number,i:number)=>!Number.isFinite(audioDurations[i])||audioDurations[i]<=0)) throw new Error("Durasi audio referensi tidak terbaca. Kirim ulang melalui tipe Audio atau Voice Telegram.");
  if (type === "wan-3.0" && videoDurations.reduce((a:number,b:number)=>a+b,0)>15) throw new Error("Total video referensi WAN 3.0 maksimal 15 detik.");
  if ((type === "seedance-2.5-vip" || type === "seedance-flash" || type === "seedance-2.6" || type === "seedance-2.6-flash") && videoDurations.reduce((a:number,b:number)=>a+b,0)>30) throw new Error("Total video referensi Seedance maksimal 30 detik.");
  if (type.startsWith("happy-wan") && (videoDurations.some((n:number)=>n>45)||audioDurations.some((n:number)=>n>45))) throw new Error("Video dan audio referensi Happy WAN maksimal 45 detik per file.");
  const price = Number(model.credits_per_generation);
  const cost = Number(config.provider_cost_idr || 0);
  if (!Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(cost) || cost < 0) throw new Error("Harga SML belum valid.");
  const { data: existing } = await db.from("generation_jobs").select("id,provider_job_id,status,input_media")
    .eq("provider", "sml").eq("idempotency_key", idempotencyKey).maybeSingle();
  let jobId = String(existing?.id || "");
  let storedPayload: any = existing?.input_media || null;
  if (!jobId) {
    const resolved = await resolveMedia(incomingPayload);
    storedPayload = { ...resolved.payload, __sml_storage_paths: resolved.storagePaths };
    const { data: created, error: createError } = await db.rpc("sml_create_generation_job", {
      p_user_id: userId, p_chat_id: chatId, p_model: modelId, p_label: String(model.label || modelId),
      p_prompt: prompt, p_price: price, p_cost: cost, p_payload: storedPayload, p_idempotency_key: idempotencyKey
    });
    if (createError) {
      await cleanupStoragePaths(resolved.storagePaths);
      throw new Error(createError.message.includes("insufficient_balance") ? "Saldo tidak cukup untuk model ini." : "Permintaan generate tidak dapat disimpan.");
    }
    jobId = String(created?.job_id || "");
    if (!jobId) { await cleanupStoragePaths(resolved.storagePaths); throw new Error("Permintaan generate gagal disimpan."); }
    if (created?.existing) {
      const { data: raced } = await db.from("generation_jobs").select("provider_job_id,status,input_media").eq("id",jobId).maybeSingle();
      await cleanupStoragePaths(resolved.storagePaths);
      if(raced)storedPayload=raced.input_media||storedPayload;
      if(raced?.provider_job_id){schedulePoll(jobId);return {ok:true,job_id:raced.provider_job_id,existing:true,status:raced.status};}
    }
  }
  const { data: job } = await db.from("generation_jobs").select("*").eq("id", jobId).maybeSingle();
  if (job?.provider_job_id) {
    EdgeRuntime.waitUntil(pollJob(jobId));
    return { ok: true, job_id: job.provider_job_id, existing: true, status: job.status };
  }
  storedPayload = job?.input_media || storedPayload || incomingPayload;
  const { __sml_storage_paths: _storedPaths, __sml_video_durations: _videoDurations, __sml_audio_durations: _audioDurations, ...providerPayload } = storedPayload || {};
  const outbound = { ...providerPayload, type };
  try {
    const response = await fetch(SML_BASE + "/render", {
      method: "POST",
      headers: { "X-SML-Key": SML_KEY, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(outbound),
      signal: AbortSignal.timeout(45000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.ok === false) {
      const err = new Error(String(result?.error || result?.message || ("SML HTTP " + response.status)));
      (err as any).status = response.status;
      throw err;
    }
    const providerJobId = String(result?.job_id || result?.data?.job_id || result?.result?.job_id || "");
    if (!providerJobId) throw new Error("SML tidak mengembalikan job_id; job tetap tersimpan untuk pemulihan.");
    await db.from("generation_jobs").update({ status: "processing", provider_job_id: providerJobId, started_at: new Date().toISOString() }).eq("id", jobId);
    const { data: current } = await db.from("generation_jobs").select("*").eq("id", jobId).maybeSingle();
    if (current?.telegram_chat_id) await notify(chatId, "⏳ <b>BOT RENNN sedang memproses video</b>\nModel: " + String(model.label) + "\nBiaya: Rp" + price.toLocaleString("id-ID") + "\nHasil akan dikirim otomatis setelah selesai.");
    EdgeRuntime.waitUntil(pollJob(jobId));
    return { ok: true, job_id: providerJobId, status: "processing", price: Number(job?.credits_charged || 0), list_price: price };
  } catch (error) {
    const status = Number((error as any)?.status || 0);
    if (isDefinitiveClientError(status)) {
      await refund(jobId, String(error));
      throw error;
    }
    await db.from("generation_jobs").update({ status: "processing", error_message: "Submit belum terkonfirmasi; retry dengan kunci idempotensi yang sama. " + String(error).slice(0, 300) }).eq("id", jobId);
    return { ok: true, pending_retry: true, job_id: jobId, message: "Permintaan tersimpan; submit akan dicoba ulang dengan kunci idempotensi yang sama." };
  }
}
async function handleRequest(req: Request) {
  const url = new URL(req.url);
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if ((req.headers.get("authorization") || "") !== "Bearer " + SERVICE) return new Response("Unauthorized", { status: 401 });
  try {
    const body = await req.json();
    if (body.mode === "preflight") {
      if (!SML_KEY) return Response.json({ ok: false, connection: "missing_key", api_key_configured: false, error: "SML_API_KEY belum diatur di environment Kosting." }, { status: 503 });
      const [types, prices, balance] = await Promise.all([sml("/types"), sml("/prices"), sml("/balance")]);
      return Response.json({
        ok: true, connection: "connected", api_key_configured: true, media_relay_ready: true, result_storage_ready: true, output_max_bytes: SML_OUTPUT_MAX_BYTES,
        types: types.types || types.data || types,
        prices: prices.prices || prices.data?.prices || {},
        balance: Number(balance.balance || balance.data?.balance || 0),
        checked_at: new Date().toISOString()
      });
    }
    if (body.mode === "retry_delivery") {
      if (!body.job_id) return Response.json({ ok: false, error: "job_id wajib." }, { status: 400 });
      const { data: job, error } = await db.from("generation_jobs").select("*").eq("id", String(body.job_id)).eq("provider", "sml").maybeSingle();
      if (error || !job || job.status !== "completed" || job.delivery_status === "sent") return Response.json({ ok: true, skipped: true });
      await deliver(job, String(job.result_url || ""));
      return Response.json({ ok: true, retried: true });
    }
    if (body.mode === "poll") {
      if (!body.job_id) return Response.json({ ok: false, error: "job_id wajib." }, { status: 400 });
      await pollJob(String(body.job_id));
      return Response.json({ ok: true });
    }
    const result = await submit(body);
    return Response.json(result);
  } catch (error) {
    console.error("[SML_GENERATOR]", String(error).slice(0, 500));
    return Response.json({ ok: false, error: String(error).slice(0, 500) }, { status: 400 });
  }
}

export async function POST(req: Request) { return handleRequest(req); }
