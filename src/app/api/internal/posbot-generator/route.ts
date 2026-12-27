import { after } from "next/server";
import { createClient } from "@/lib/kosting-db";

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const POSBOT_KEY = process.env.POSBOT_API_KEY || "";
const TG = process.env.TELEGRAM_BOT_TOKEN || "";
const CRON_SWEEP_KEY = process.env.CRON_SWEEP_KEY || "";
const POSBOT_BASE = "https://api.posbot.web.id/api/v1";
const db = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } });
const EdgeRuntime = { waitUntil: (task: Promise<unknown>) => after(async () => { await task; }) };

const BOT_RENNN_PUBLIC_URL = (process.env.BOT_RENNN_PUBLIC_URL || "https://bot-rennn.kosting.my.id").replace(/\/$/, "");
async function createDownloadLink(job: any) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes).map(x => x.toString(16).padStart(2, "0")).join("");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await db.from("generation_download_tokens").insert({
    token_hash: tokenHash, job_id: job.id, user_id: job.user_id, expires_at: expiresAt
  });
  if (error) throw new Error("Tautan unduhan BOT RENNN gagal disiapkan.");
  return { url: BOT_RENNN_PUBLIC_URL + "/api/video-download/" + token, expiresAt };
}

async function deliverWithPrivateLink(job: any, label: string, keyboard: any) {
  const link = await createDownloadLink(job);
  await notify(Number(job.telegram_chat_id),
    "✅ <b>VIDEO SELESAI</b>\nModel: " + label +
    "\n\n📥 Video tidak dapat dikirim langsung ke Telegram. Unduh melalui tautan BOT RENNN berikut:\n" +
    '<a href="' + link.url + '">📥 UNDUH VIDEO</a>' +
    "\n\nTautan BOT RENNN berlaku maksimal 7 hari selama file masih tersedia dari layanan. Jangan bagikan tautan ini kepada orang lain.", keyboard);
  const { error } = await db.from("generation_jobs").update({
    telegram_sent_at: new Date().toISOString(), delivery_status: "sent",
    delivery_locked_at: null, output_expires_at: link.expiresAt
  }).eq("id", job.id);
  if (error) throw error;
  return link;
}

const ALLOWED = new Set([
  "wan3_ref_720p_30s","kling4_ref_720p_15s","happywan_ref_720p_30s",
  "happywan_ref_480p_30s","happywan_ref_720p_45s","happywan_ref_480p_45s",
  "happywan_480p_25s","sd26_720p_30s","kling_30_std","upscale_video"
]);

function b64url(input: string) {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/=/g, "").split("+").join("-").split("/").join("_");
}
function unb64url(input: string) {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
async function hmacKey() {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function mediaToken(fileId: string, kind: string) {
  const payload = b64url(JSON.stringify({ file_id: fileId, kind, exp: Date.now() + 45 * 60 * 1000 }));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(), new TextEncoder().encode(payload));
  const signature = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g, "").split("+").join("-").split("/").join("_");
  return payload + "." + signature;
}
async function mediaRelayUrl(marker: string) {
  const match = /^tgfile:(image|video):([^:]+)$/.exec(marker);
  if (!match) throw new Error("Referensi media Telegram tidak valid.");
  const token = await mediaToken(match[2], match[1]);
  return BOT_RENNN_PUBLIC_URL + "/api/internal/telegram-media?token=" + encodeURIComponent(token);
}
async function resolveMediaRefs(payload: any) {
  const out = { ...payload };
  for (const key of ["image_url", "video_url"]) {
    if (Array.isArray(out[key])) {
      if (out[key].length !== 1) throw new Error(key + " hanya menerima satu URL media.");
      out[key] = out[key][0];
    }
    if (typeof out[key] === "string" && out[key].startsWith("tgfile:")) out[key] = await mediaRelayUrl(out[key]);
  }
  for (const key of ["image_urls", "video_urls", "reference_image_urls", "images"]) {
    if (Array.isArray(out[key])) out[key] = await Promise.all(out[key].map((v: any) =>
      typeof v === "string" && v.startsWith("tgfile:") ? mediaRelayUrl(v) : v
    ));
  }
  return out;
}
async function streamTelegramMedia(token: string) {
  const parts = token.split(".");
  if (parts.length !== 2) return new Response("Invalid media token", { status: 401 });
  let payload: any;
  try { payload = JSON.parse(unb64url(parts[0])); } catch { return new Response("Invalid media token", { status: 401 }); }
  const signatureBytes = Uint8Array.from(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - parts[1].length % 4) % 4)), c => c.charCodeAt(0));
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(), signatureBytes, new TextEncoder().encode(parts[0]));
  if (!valid || !payload?.file_id || !["image", "video"].includes(payload.kind) || Number(payload.exp) < Date.now()) {
    return new Response("Media link expired or invalid", { status: 403 });
  }
  if (!TG) return new Response("Telegram bot is not configured", { status: 503 });
  const metaRes = await fetch("https://api.telegram.org/bot" + TG + "/getFile?file_id=" + encodeURIComponent(payload.file_id));
  const meta = await metaRes.json().catch(() => ({}));
  const path = String(meta?.result?.file_path || "");
  if (!metaRes.ok || !meta?.ok || !path) return new Response("Telegram file unavailable", { status: 502 });
  const fileRes = await fetch("https://api.telegram.org/file/bot" + TG + "/" + path);
  if (!fileRes.ok || !fileRes.body) return new Response("Telegram media download failed", { status: 502 });
  const ext = path.split(".").pop()?.toLowerCase();
  const contentType = fileRes.headers.get("content-type") || (payload.kind === "image" ? (ext === "png" ? "image/png" : "image/jpeg") : "video/mp4");
  return new Response(fileRes.body, { status: 200, headers: {
    "Content-Type": contentType,
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff"
  }});
}
async function posbot(path: string, init: RequestInit = {}) {
  if (!POSBOT_KEY) throw new Error("POSBOT_API_KEY belum diatur di Supabase Secrets.");
  const response = await fetch(POSBOT_BASE + path, {
    ...init,
    headers: { Authorization: "Bearer " + POSBOT_KEY, "Content-Type": "application/json", ...(init.headers || {}) }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.ok === false || body?.success === false) {
    const reason = providerReason(body) || ("HTTP " + response.status);
    throw new Error(reason + (response.status ? " (HTTP " + response.status + ")" : ""));
  }
  return body;
}
function posbotCatalogHasModel(catalog: any, modelId: string) {
  const wanted = modelId.trim().toLowerCase();
  const visited = new Set<any>();
  const walk = (node: any, depth = 0): boolean => {
    if (depth > 12 || node == null) return false;
    if (Array.isArray(node)) return node.some(item => walk(item, depth + 1));
    if (typeof node !== "object" || visited.has(node)) return false;
    visited.add(node);
    const ids = [node.model, node.model_id, node.modelId, node.model_key, node.modelKey, node.key, node.id, node.slug, node.code];
    if (ids.some((value: any) => typeof value === "string" && value.trim().toLowerCase() === wanted)) return true;
    for (const [key, value] of Object.entries(node)) {
      if (key.trim().toLowerCase() === wanted) return true;
      if (value && typeof value === "object" && walk(value, depth + 1)) return true;
    }
    return false;
  };
  return walk(catalog);
}

async function assertPosbotModelActive(modelId: string) {
  const statusCatalog = await posbot("/models/status");
  const wanted = modelId.trim().toLowerCase();
  const matches: any[] = [];
  const seen = new Set<any>();

  // PosBot may return either a list of model objects or a map keyed by model ID.
  // Collect both forms; the previous parser only recognized IDs inside object fields.
  const add = (value: any) => {
    let entry: any = value;
    if (typeof value === "string") entry = { status: value };
    else if (typeof value === "boolean") entry = { active: value };
    if (entry && typeof entry === "object" && !seen.has(entry)) {
      seen.add(entry);
      matches.push(entry);
    }
  };

  const walk = (node: any, depth = 0) => {
    if (depth > 12 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node !== "object") return;

    const ids = [
      node.model, node.model_id, node.modelId, node.model_key, node.modelKey,
      node.key, node.id, node.slug, node.code
    ];
    if (ids.some((value: any) => typeof value === "string" && value.trim().toLowerCase() === wanted)) add(node);

    for (const [key, value] of Object.entries(node)) {
      if (key.trim().toLowerCase() === wanted) add(value);
      if (value && typeof value === "object") walk(value, depth + 1);
    }
  };

  walk(statusCatalog);
  if (matches.length !== 1) {
    throw new Error(matches.length > 1
      ? "Status model PosBot ambigu untuk " + modelId
      : "Status model tidak ditemukan di /models/status: " + modelId);
  }

  const entry = matches[0];
  const rawStatus = entry.status ?? entry.state ?? entry.availability ?? entry.health ?? entry.condition;
  const status = String(rawStatus ?? "").trim().toLowerCase();
  const activeFlag = entry.is_active ?? entry.active ?? entry.enabled ?? entry.available;
  if (activeFlag === true || ["active","available","enabled","online","ready","operational","up"].includes(status)) {
    return { model: modelId, status: status || "active" };
  }
  if (activeFlag === false || ["maintenance","disabled","inactive","offline","unavailable","paused","down"].includes(status)) {
    const reason = entry.reason ?? entry.message ?? entry.note;
    throw new Error("Model " + modelId + " sedang " + (status || "nonaktif") + (reason ? ": " + String(reason) : "") + ".");
  }
  throw new Error("Status model " + modelId + " tidak dikenali; generate dihentikan agar saldo pelanggan tidak terpotong.");
}
async function notify(chatId: number, text: string, keyboard?: any) {
  if (!TG) return;
  const response = await fetch("https://api.telegram.org/bot" + TG + "/sendMessage", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: false, ...(keyboard ? { reply_markup: keyboard } : {}) })
  });
  if (!response.ok) console.error("Telegram notification failed", await response.text());
}
function esc(value: unknown) {
  return String(value ?? "").replace(/[&<>]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;" }[c]!));
}
function publicModelLabel(value: unknown) {
  const label = String(value || "").replace(/pos\s*bot/ig, "AI").replace(/provider/ig, "AI").trim();
  return esc(label || "Model Video");
}
function providerReason(value: any, depth = 0): string {
  if (depth > 5 || value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (Array.isArray(value)) return value.map(v => providerReason(v, depth + 1)).filter(Boolean).join("; ");
  if (typeof value === "object") {
    for (const key of ["error","message","reason","detail","description","failure_reason","fail_reason","msg","errors"]) {
      if (value[key] != null) { const found = providerReason(value[key], depth + 1); if (found) return found; }
    }
    for (const key of ["data","result","task","response"]) {
      if (value[key] != null) { const found = providerReason(value[key], depth + 1); if (found) return found; }
    }
    if (value.code != null || value.error_code != null) return "Kode error layanan: " + String(value.code ?? value.error_code);
  }
  return "";
}
function safeCustomerReason(value: unknown): string {
  // Never forward raw provider messages to Telegram customers. They can contain
  // provider names, model IDs, internal URLs, job identifiers, or credentials.
  const reason = String(value ?? "").toLowerCase();
  if (/maintenance|disabled|inactive|offline|unavailable|nonaktif|tidak aktif|status model tidak ditemukan/i.test(reason)) {
    return "Model yang dipilih sedang tidak tersedia. Silakan pilih model lain atau coba lagi nanti.";
  }
  if (/timeout|timed out|melewati batas waktu|polling/i.test(reason)) {
    return "Proses generate melewati batas waktu. Saldo akan dikembalikan otomatis jika sudah terpotong.";
  }
  if (/input wajib|prompt wajib|prompt terlalu panjang|format|validasi/i.test(reason)) {
    return "Input belum sesuai. Periksa prompt dan media yang dikirim, lalu coba kembali.";
  }
  return "Layanan AI sedang mengalami kendala saat memproses permintaan. Saldo yang terpotong sudah dikembalikan otomatis jika proses dinyatakan gagal.";
}
function validatePayload(model: string, config: any, payload: any) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Input harus berupa objek JSON.");
  const inputs = Array.isArray(config?.inputs) ? config.inputs : [];
  for (const input of inputs) {
    const name = String(input.name);
    const value = payload[name];
    if (input.required && (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0))) {
      throw new Error("Input wajib belum diisi: " + name);
    }
    if (value === undefined || value === null || value === "") continue;
    const count = Array.isArray(value) ? value.length : 1;
    if ((input.min != null || input.max != null) && (count < Number(input.min ?? 0) || count > Number(input.max ?? 999))) {
      throw new Error(name + " harus berjumlah " + (input.min ?? 0) + " sampai " + (input.max ?? "tak terbatas") + ".");
    }
    const values = Array.isArray(value) ? value : [value];
    if (["image_url","video_url","image_urls","video_urls"].includes(name)) {
      for (const item of values) {
        if (typeof item !== "string" || !/^https:\/\//i.test(item)) throw new Error(name + " harus berupa URL HTTPS.");
      }
    }
  }
  if (model === "wan3_ref_720p_30s" && !payload.image_urls?.length && !payload.video_urls?.length) {
    throw new Error("WAN 3.0 membutuhkan minimal satu gambar atau video referensi.");
  }
  if (model === "sd26_720p_30s") {
    if (!["t2v","i2v","r2v"].includes(String(payload.mode || ""))) {
      throw new Error("Seedance 2.6 wajib memilih mode t2v, i2v, atau r2v.");
    }
    if (payload.ratio == null || payload.ratio === "") payload.ratio = "16:9";
    if (!["16:9","9:16","1:1"].includes(String(payload.ratio))) {
      throw new Error("Rasio Seedance 2.6 hanya mendukung 16:9, 9:16, atau 1:1.");
    }
    if (["i2v","r2v"].includes(String(payload.mode)) && !payload.image_urls?.length) {
      throw new Error("Mode Seedance 2.6 i2v/r2v membutuhkan minimal satu gambar referensi.");
    }
  }
  if (model === "upscale_video") {
    if (payload.scale && !["2x","4x"].includes(payload.scale)) throw new Error("scale hanya boleh 2x atau 4x.");
    if (payload.fps && !["30","60",30,60].includes(payload.fps)) throw new Error("fps hanya boleh 30 atau 60.");
    if (!payload.scale) payload.scale = "2x";
    if (!payload.fps) payload.fps = "60";
  }
  return payload;
}
async function refund(job: any, reason: string) {
  if (job.refunded_at) return;
  const charged = Number(job.credits_charged || 0);
  let balance: any = null;
  if (charged > 0) {
    const result = await db.rpc("bot_rennn_refund", { p_user_id: job.user_id, p_credits: charged });
    if (result.error) throw result.error;
    balance = result.data;
    await db.from("credit_transactions").insert({
      user_id: job.user_id, amount: charged, balance_after: Number(balance),
      transaction_type: "refund", description: "Pengembalian saldo untuk job " + job.id,
      reference_id: job.id
    });
  }
  await db.from("generation_jobs").update({
    status: "failed", error_message: reason.slice(0, 1000),
    refunded_at: charged > 0 ? new Date().toISOString() : null,
    completed_at: new Date().toISOString()
  }).eq("id", job.id);
  if (job.telegram_chat_id) await notify(Number(job.telegram_chat_id),
    "❌ <b>Generate belum berhasil</b>\n" +
    "📌 <b>Alasan dari layanan:</b> " + esc(safeCustomerReason(reason)) + "\n\n" +
    (charged > 0 ? "💳 Saldo Rp" + charged.toLocaleString("id-ID") + " sudah dikembalikan otomatis." : "💳 Tidak ada saldo yang dipotong untuk job admin ini.") +
    "\nSilakan perbaiki input sesuai keterangan di atas atau coba lagi nanti.",
    { inline_keyboard: [[{ text: "🎬 Generate Lagi", callback_data: "menu_generate" }, { text: "🏠 Menu Utama", callback_data: "menu" }]] });
}

async function deliverCompletedJob(jobId: string) {
  const now = new Date();
  const stale = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  const { data: claimed, error: claimError } = await db.from("generation_jobs")
    .update({ delivery_locked_at: now.toISOString(), delivery_status: "sending" })
    .eq("id", jobId).eq("status", "completed").is("telegram_sent_at", null)
    .or("delivery_locked_at.is.null,delivery_locked_at.lt." + stale)
    .select("id").maybeSingle();
  if (claimError || !claimed) return;

  const { data: job, error } = await db.from("generation_jobs").select("*").eq("id", jobId).maybeSingle();
  if (error || !job || job.status !== "completed" || !job.result_url || !job.telegram_chat_id || job.telegram_sent_at) {
    await db.from("generation_jobs").update({ delivery_locked_at: null, delivery_status: "pending" }).eq("id", jobId);
    return;
  }
  if (!TG) {
    await db.from("generation_jobs").update({
      delivery_locked_at: null, delivery_status: "retrying",
      delivery_next_attempt_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      error_message: "TELEGRAM_BOT_TOKEN belum dikonfigurasi."
    }).eq("id", jobId);
    return;
  }

  const attempt = Number(job.telegram_send_attempts || 0) + 1;
  await db.from("generation_jobs").update({ telegram_send_attempts: attempt }).eq("id", jobId);
  const { data: modelRow } = await db.from("generation_pricing").select("label")
    .eq("provider", job.provider || "posbot").eq("model", job.model).maybeSingle();
  const label = publicModelLabel(modelRow?.label || job.model_label);
  const keyboard = { inline_keyboard: [[
    { text: "🎬 Generate Lagi", callback_data: "menu_generate" },
    { text: "🏠 Menu Utama", callback_data: "menu" }
  ]] };
  let storagePath = String(job.output_storage_path || "");
  let sent = false;
  let lastError = "";

  // Keep video files on the provider CDN. Do not copy generated videos into Supabase Storage.
  try {
    let providerUrl = String(job.result_url || "");
    let head = await fetch(providerUrl, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(15000) });
    if ([403, 404, 410].includes(head.status) && job.provider_job_id) {
      await head.body?.cancel();
      try {
        const statusBody = await posbot("/status/" + encodeURIComponent(String(job.provider_job_id)));
        const latest = statusBody?.result && typeof statusBody.result === "object"
          ? statusBody.result
          : statusBody?.data && typeof statusBody.data === "object" ? statusBody.data : statusBody;
        const refreshed = latest?.result_url || latest?.video_url || latest?.output_url || latest?.url;
        if (refreshed) {
          providerUrl = String(refreshed);
          await db.from("generation_jobs").update({ result_url: providerUrl }).eq("id", jobId);
          head = await fetch(providerUrl, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(15000) });
        }
      } catch (refreshError) {
        console.warn("[PROVIDER_URL_REFRESH_FAILED]", String(refreshError).slice(0, 180));
      }
    }
    const size = Number(head.headers.get("content-length") || 0);
    const headOk = head.ok;
    await head.body?.cancel();
    if (!headOk) throw new Error("CDN provider tidak dapat diakses: HTTP " + head.status);
    if (size > 50 * 1024 * 1024 || size <= 0) {
      await deliverWithPrivateLink({ ...job, result_url: providerUrl, output_storage_path: null }, label, keyboard);
      sent = true;
      lastError = "";
    } else {
      const direct = await fetch("https://api.telegram.org/bot" + TG + "/sendVideo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: job.telegram_chat_id, video: (await createDownloadLink({ ...job, result_url: providerUrl })).url,
          caption: "✅ Video selesai! Model: " + label, supports_streaming: true, reply_markup: keyboard
        }),
        signal: AbortSignal.timeout(60000)
      });
      const directBody = await direct.json().catch(() => ({}));
      if (!direct.ok || !directBody?.ok) throw new Error(directBody.description || "Pengiriman video dari CDN provider gagal.");
      sent = true;
      lastError = "";
    }
  } catch (deliveryError) {
    lastError = String(deliveryError).slice(0, 700);
  }

  if (sent) {
    const sentAt = new Date().toISOString();
    const { error: sentUpdateError } = await db.from("generation_jobs").update({
      telegram_sent_at: sentAt,
      delivery_status: "sent",
      delivery_locked_at: null,
      delivery_next_attempt_at: null,
      output_expires_at: null,
      error_message: null
    }).eq("id", jobId).is("telegram_sent_at", null);

    if (sentUpdateError) {
      // Keep the object so the next sweep can reconcile the delivery record safely.
      console.error("[TELEGRAM_SENT_MARK_FAILED]", JSON.stringify({ job_id: jobId, error: sentUpdateError.message }));
    }
    console.log("[TELEGRAM_DELIVERY_OK]", JSON.stringify({ job_id: jobId, attempt, temporary_video_deleted: !sentUpdateError && !storagePath }));
  } else {
    // Never abandon a completed generation because a finite retry counter was reached.
    // The minute cron sweep will resume delivery using exponential backoff.
    const delayMinutes = Math.min(60, Math.pow(2, Math.min(attempt - 1, 6)));
    await db.from("generation_jobs").update({
      delivery_status: "retrying",
      delivery_locked_at: null,
      delivery_next_attempt_at: new Date(Date.now() + delayMinutes * 60000).toISOString(),
      error_message: ("Telegram delivery attempt " + attempt + " failed: " + lastError).slice(0, 1000)
    }).eq("id", jobId);
    console.error("[TELEGRAM_DELIVERY_FAILED]", JSON.stringify({ job_id: jobId, attempt, error: lastError }));
  }
}
async function runDeliverySweep() {
  const now = new Date().toISOString();
  // Process one durable delivery per minute so a large queue cannot make the
  // cron invocation itself exceed the Edge Function wall-clock timeout.
  const { data: jobs, error } = await db.from("generation_jobs").select("id")
    .eq("status", "completed").is("telegram_sent_at", null)
    .in("delivery_status", ["pending","retrying","sending","failed"])
    .or("delivery_next_attempt_at.is.null,delivery_next_attempt_at.lte." + now)
    .order("completed_at", { ascending: true })
    .limit(1);
  if (error) throw error;
  for (const job of jobs || []) await deliverCompletedJob(String(job.id));
  return (jobs || []).length;
}
async function cleanupExpiredVideos() {
 const now=new Date().toISOString();
 const {data:expired,error}=await db.from("generation_jobs").select("id").not("output_expires_at","is",null).lte("output_expires_at",now).limit(200);
 if(error)throw error;
 for(const row of expired||[]) await db.from("generation_jobs").update({output_storage_path:null,output_expires_at:null}).eq("id",row.id);
 return (expired||[]).length;
}
async function scheduleDelivery(jobId: string) {
  await new Promise(resolve=>setTimeout(resolve,30000));
  const response=await fetch(BOT_RENNN_PUBLIC_URL+"/api/internal/posbot-generator",{method:"POST",headers:{Authorization:"Bearer "+SERVICE,"Content-Type":"application/json"},body:JSON.stringify({mode:"deliver",job_id:jobId})});
  if(!response.ok) console.error("[TELEGRAM_RETRY_SCHEDULE_FAILED]",response.status);
}

async function schedulePoll(jobId: string) {
  await new Promise(resolve => setTimeout(resolve, 4000));
  const response = await fetch(BOT_RENNN_PUBLIC_URL + "/api/internal/posbot-generator", {
    method: "POST",
    headers: { Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "poll", job_id: jobId })
  });
  if (!response.ok) console.error("Poll scheduling failed", response.status, await response.text());
}
async function pollJob(jobId: string) {
  const { data: job, error } = await db.from("generation_jobs").select("*").eq("id", jobId).maybeSingle();
  if (error || !job || ["failed","cancelled"].includes(String(job.status))) return;
  if (job.status === "completed") { if (!job.telegram_sent_at) await deliverCompletedJob(jobId); return; }
  if (!job.provider_job_id) return;
  try {
    const responseBody = await posbot("/status/" + encodeURIComponent(job.provider_job_id));
    // PosBot may wrap job data in result/data; normalize both response shapes.
    const result = responseBody?.result && typeof responseBody.result === "object"
      ? responseBody.result
      : responseBody?.data && typeof responseBody.data === "object"
        ? responseBody.data
        : responseBody;
    const status = String(result.status || result.state || "").toLowerCase();
    const resultUrl = result.result_url || result.video_url || result.output_url || result.url;
    const attempt = Number(job.attempt_count || 0) + 1;
    if (["completed","success","succeeded","done"].includes(status) && resultUrl) {
      await db.from("generation_jobs").update({
        status: "completed", result_url: String(resultUrl), completed_at: new Date().toISOString(),
        attempt_count: attempt
      }).eq("id", job.id);
      if (job.telegram_chat_id) await deliverCompletedJob(job.id);
      return;
    }
    if (["failed", "failure", "error", "cancelled", "canceled", "rejected"].includes(status)) {
      const reason = providerReason(result) || ("Status tugas dari layanan: " + status);
      await refund({ ...job, attempt_count: attempt }, reason);
      return;
    }
    if (attempt >= 360) {
      await refund(job, "Polling melewati batas waktu 24 menit. Saldo dikembalikan otomatis.");
      return;
    }
    await db.from("generation_jobs").update({ status: "processing", attempt_count: attempt }).eq("id", job.id);
    EdgeRuntime.waitUntil(schedulePoll(job.id));
  } catch (error) {
    const attempt = Number(job.attempt_count || 0) + 1;
    console.error("[POSBOT_POLL_ERROR]", JSON.stringify({
      model: job.model,
      provider_job_id: job.provider_job_id,
      attempt,
      message: String(error).slice(0, 300)
    }));
    if (attempt >= 360 && /HTTP 404/i.test(String(error))) {
      // A 404 from the status endpoint is not proof that generation failed:
      // the provider may have a completed result page while its polling record is unavailable.
      // Keep the job recoverable and DO NOT refund automatically on this ambiguous response.
      await db.from("generation_jobs").update({
        status: "processing",
        attempt_count: attempt,
        error_message: "Status endpoint PosBot mengembalikan 404; hasil perlu pemulihan/manual verification."
      }).eq("id", job.id);
      if (job.telegram_chat_id) await notify(Number(job.telegram_chat_id),
        "⏳ <b>Video masih dalam pemeriksaan</b>\\nStatus dari layanan belum dapat dibaca. Permintaan tidak ditandai gagal otomatis. Tim admin perlu memeriksa hasilnya.",
        { inline_keyboard: [[{ text: "🏠 Menu Utama", callback_data: "menu" }]] });
    } else if (attempt >= 360) {
      await refund(job, "Polling PosBot gagal: " + String(error));
    } else {
      await db.from("generation_jobs").update({ status: "processing", attempt_count: attempt, error_message: String(error).slice(0,500) }).eq("id", job.id);
      EdgeRuntime.waitUntil(schedulePoll(job.id));
    }
  }
}
async function submit(body: any) {
  const userId = String(body.user_id || "");
  const chatId = Number(body.chat_id);
  const modelId = String(body.model || "");
  if (!userId || !Number.isSafeInteger(chatId) || !ALLOWED.has(modelId)) throw new Error("Permintaan generate tidak valid.");
  const { data: model, error: modelError } = await db.from("generation_pricing")
    .select("provider,model,label,credits_per_generation,enabled,config")
    .eq("provider","posbot").eq("model",modelId).eq("enabled",true).maybeSingle();
  if (modelError || !model) throw new Error("Model tidak aktif atau tidak ditemukan.");
  const payload = validatePayload(modelId, model.config || {}, await resolveMediaRefs(body.payload));
  const prompt = String(payload.prompt ?? (modelId === "upscale_video" ? "Upscale Video" : ""));
  const promptMax = Number(model.config?.prompt_max_chars ?? 40000);
  if (!Number.isSafeInteger(promptMax) || promptMax < 1) throw new Error("Konfigurasi batas prompt model tidak valid.");
  if (prompt.length > promptMax) throw new Error("Prompt terlalu panjang (maksimal " + promptMax.toLocaleString("id-ID") + " karakter untuk model ini).");
  if (!["upscale_video","kling_30_std"].includes(modelId) && !prompt.trim()) throw new Error("Prompt wajib diisi.");
  const price = Number(model.credits_per_generation);
  const cost = Number(model.config?.developer_price_idr || 0);
  if (!Number.isSafeInteger(price) || price <= 0) throw new Error("Harga jual model tidak valid.");
  const { data: profile, error: profileError } = await db.from("profiles").select("role,status").eq("id", userId).maybeSingle();
  if (profileError || !profile || profile.status !== "active") throw new Error("Akun belum aktif atau tidak ditemukan.");
  // The verified BOT RENNN owner is identified by the linked Telegram account.
  // This keeps owner generation free even when the legacy profile role is still "user".
  const { data: telegramLink, error: telegramLinkError } = await db.from("telegram_accounts")
    .select("telegram_user_id").eq("user_id", userId).maybeSingle();
  if (telegramLinkError) throw telegramLinkError;
  const isAdmin = profile.role === "admin" || Number(telegramLink?.telegram_user_id) === 1732799825;

  // Preflight provider endpoints before deducting a customer's balance.
  const [models, providerBalance] = await Promise.all([posbot("/models"), posbot("/balance")]);
  if (!posbotCatalogHasModel(models, modelId)) throw new Error("Model tidak ditemukan pada katalog PosBot: " + modelId);
  await assertPosbotModelActive(modelId);

  let balanceAfter: any = null;
  let debited = false;
  if (isAdmin) {
    const { data: wallet, error: walletError } = await db.from("wallets").select("balance").eq("user_id", userId).maybeSingle();
    if (walletError) throw walletError;
    balanceAfter = Number(wallet?.balance ?? 0);
  } else {
    const debit = await db.rpc("bot_rennn_debit", { p_user_id: userId, p_credits: price });
    if (debit.error) throw new Error(debit.error.message.includes("insufficient_balance") ? "Saldo kamu tidak cukup untuk model ini." : debit.error.message);
    balanceAfter = debit.data;
    debited = true;
  }
  const charged = isAdmin ? 0 : price;

  let job: any = null;
  try {
    const { data, error } = await db.from("generation_jobs").insert({
      user_id: userId, platform: "telegram", provider: "posbot", model: modelId, model_label: String(model.label || modelId),
      prompt, status: "queued", credits_charged: charged, input_media: [],
      provider_cost_idr: cost, profit_idr: charged - cost, telegram_chat_id: chatId,
      idempotency_key: crypto.randomUUID()
    }).select("*").single();
    if (error) throw error;
    job = data;
    if (charged > 0) await db.from("credit_transactions").insert({
      user_id: userId, amount: -charged, balance_after: Number(balanceAfter),
      transaction_type: "generation", description: "Generate " + String(model.label) + " (" + modelId + ")",
      reference_id: job.id
    });
    const outboundPayload = { ...payload, model: modelId };
    const safeModelParams = Object.fromEntries(Object.entries(outboundPayload).map(([key,value]) => {
      if (["image_url","video_url","image_urls","video_urls"].includes(key)) {
        const safe = (item: unknown) => {
          try { const u = new URL(String(item)); return u.origin + u.pathname + (u.search ? "?[signed-query-redacted]" : ""); }
          catch { return "[invalid-url]"; }
        };
        return [key, Array.isArray(value) ? value.map(safe) : safe(value)];
      }
      return [key,value];
    }));
    console.log("[POSBOT_OUTBOUND]",JSON.stringify({
      model: modelId,
      prompt_length: String(outboundPayload.prompt ?? "").length,
      parameters: safeModelParams
    }));
    const submitted = await posbot("/generate", { method: "POST", body: JSON.stringify(outboundPayload) });
    const submittedData = submitted?.result && typeof submitted.result === "object"
      ? submitted.result
      : submitted?.data && typeof submitted.data === "object"
        ? submitted.data
        : submitted;
    // Status API PosBot secara resmi memakai job_code, jadi prioritaskan kode ini.
    const providerTaskId = String(submittedData.job_code || submittedData.job_id || "");
    if (!providerTaskId) throw new Error("PosBot tidak mengembalikan job_code.");
    await db.from("generation_jobs").update({
      status: "processing", provider_job_id: providerTaskId, started_at: new Date().toISOString()
    }).eq("id", job.id);
    await notify(chatId, "⏳ <b>Generate sedang diproses</b>\nModel: " + publicModelLabel(model.label) +
      "\nBiaya: <b>" + (isAdmin ? "GRATIS (ADMIN)" : "Rp" + price.toLocaleString("id-ID")) + "</b>" +
      "\nAku akan mengirim hasil otomatis setelah selesai.");
    EdgeRuntime.waitUntil(schedulePoll(job.id));
    return { ok: true, job_id: providerTaskId, status: "processing", price: charged, list_price: price, admin_free: isAdmin };
  } catch (error) {
    if (job) await refund(job, String(error));
    else if (debited) {
      const { data: balance, error: refundError } = await db.rpc("bot_rennn_refund", { p_user_id: userId, p_credits: price });
      if (refundError) console.error("wallet refund failed after submit error", refundError);
      else await db.from("credit_transactions").insert({
        user_id: userId, amount: price, balance_after: Number(balance),
        transaction_type: "refund", description: "Pengembalian saldo karena gagal membuat job " + modelId
      });
    }
    throw error;
  }
}


async function handleRequest(req: Request) {
  const requestUrl = new URL(req.url);
  if (req.method === "GET" && requestUrl.pathname.endsWith("/media")) {
    const token = requestUrl.searchParams.get("token") || "";
    if (!token || token.length > 4096) return new Response("Missing media token", { status: 400 });
    try { return await streamTelegramMedia(token); }
    catch (error) { console.error("[MEDIA_RELAY] failed", String(error).slice(0, 250)); return new Response("Media relay unavailable", { status: 502 }); }
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const auth = req.headers.get("authorization") || "";
  const cronKey = req.headers.get("x-cron-key") || "";
  if (auth !== "Bearer " + SERVICE && !(CRON_SWEEP_KEY && cronKey === CRON_SWEEP_KEY)) return new Response("Unauthorized", { status: 401 });
  try {
    const body = await req.json();
    // Cron maintenance mode: retry completed Telegram deliveries and clean expired output files.
    // This path does not call the generation provider and must never fall through to submit().
    if (body.mode === "sweep") {
      const delivered = await runDeliverySweep();
      const cleaned = await cleanupExpiredVideos();
      return Response.json({ ok: true, mode: "sweep", delivery_candidates: delivered, expired_videos_cleaned: cleaned });
    }
    if (!POSBOT_KEY) return Response.json({ ok: false, error: "POSBOT_API_KEY belum diatur di Supabase Secrets." }, { status: 503 });
    if (body.mode === "preflight") {
      const [models, balance, statuses] = await Promise.all([posbot("/models"), posbot("/balance"), posbot("/models/status")]);
      const statusChecks = await Promise.all([...ALLOWED].map(async id => {
        if (!posbotCatalogHasModel(models, id)) return { model: id, status: "not_in_catalog" };
        try { return await assertPosbotModelActive(id); }
        catch (error) { return { model: id, status: "not_ready", reason: String(error instanceof Error ? error.message : error) }; }
      }));
      return Response.json({
        ok: true,
        connection: "connected",
        api_key_configured: true,
        models_endpoint: "ok",
        balance_endpoint: "ok",
        approved_models_found: statusChecks.filter(x => x.status !== "not_in_catalog").length,
        approved_models_total: ALLOWED.size,
        status_endpoint: "ok",
        model_statuses: statusChecks,
        active_models: statusChecks.filter(x => x.status === "active").length,
        checked_at: new Date().toISOString()
      });
    }
    if (body.mode === "poll") {
      if (!body.job_id) return Response.json({ ok: false, error: "job_id wajib." }, { status: 400 });
      await pollJob(String(body.job_id));
      return Response.json({ ok: true });
    }
    if (body.mode === "deliver") {
      if (!body.job_id) return Response.json({ ok: false, error: "job_id wajib." }, { status: 400 });
      await deliverCompletedJob(String(body.job_id));
      return Response.json({ ok: true });
    }
    const result = await submit(body);
    return Response.json(result);
  } catch (error) {
    console.error("posbot-generator error", error);
    return Response.json({ ok: false, error: String(error).slice(0, 500) }, { status: 400 });
  }
}

export async function POST(req: Request) { return handleRequest(req); }
export async function GET(req: Request) { return handleRequest(req); }
