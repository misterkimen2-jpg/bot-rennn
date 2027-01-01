import { after } from "next/server";
import { createClient } from "@/lib/kosting-db";
import { deleteSylnObject, getSylnObject, headSylnObject, storeProviderStream, isSylnObject } from "@/lib/syln-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TG = process.env.TELEGRAM_BOT_TOKEN || "";
const SERVICE = process.env.BOT_RENNN_SERVICE_SECRET || "";
const API_KEY = process.env.NIJIAGE_API_KEY || "";
const BASE = "https://api.nijiage.com/v1";
const PUBLIC_URL = (process.env.BOT_RENNN_PUBLIC_URL || "https://bot-rennn.kosting.my.id").replace(/\/$/, "");
const db = createClient(undefined, SERVICE, { auth: { persistSession: false } });
const EdgeRuntime = { waitUntil: (task: Promise<unknown>) => after(async () => { await task; }) };
const ALLOWED = new Set([
  "minimax-h3-线路5",
  "muye-happywan-720p",
  "muye-seedance-2.6-flash-1080p",
  "muye-seedance-2.6-1080p",
  "seedance-2.5-line-e",
  "kling-v4.5-preview-line-t1080"
]);

function esc(value: unknown) {
  return String(value ?? "").replace(/[&<>]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;" }[c]!));
}
function safeReason(value: any, depth = 0): string {
  if (depth > 5 || value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (Array.isArray(value)) return value.map(v => safeReason(v, depth + 1)).filter(Boolean).join("; ");
  if (typeof value === "object") {
    for (const key of ["message","error","reason","detail","description","code"]) {
      if (value[key] != null) {
        const result = safeReason(value[key], depth + 1);
        if (result) return result;
      }
    }
  }
  return "";
}
function publicLabel(value: unknown) {
  return esc(String(value || "Model Video").replace(/nijiage/ig, "").replace(/provider/ig, "").trim() || "Model Video");
}
async function nijiage(path: string, init: RequestInit = {}) {
  if (!API_KEY) throw new Error("Layanan video belum dikonfigurasi.");
  const response = await fetch(BASE + path, {
    ...init,
    headers: {
      Authorization: "Bearer " + API_KEY,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {})
    },
    cache: "no-store",
    signal: AbortSignal.timeout(120000)
  });
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body?.ok === false || body?.success === false) {
      throw new Error(safeReason(body?.error || body?.message || body) || ("HTTP " + response.status));
    }
    return body;
  }
  if (!response.ok) throw new Error("Layanan video merespons HTTP " + response.status + ".");
  return response;
}
function b64url(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function signedSylnUrl(reference: string) {
  if (!isSylnObject(reference)) throw new Error("Referensi media tidak tersimpan di penyimpanan privat.");
  const key = reference.slice(5);
  if (!key.startsWith("references/")) throw new Error("Objek referensi tidak valid.");
  const payload = b64url(JSON.stringify({ key, exp: Date.now() + 45 * 60 * 1000 }));
  const cryptoKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(payload));
  const signature = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return PUBLIC_URL + "/api/internal/syln-media?token=" + encodeURIComponent(payload + "." + signature);
}
async function createDownloadLink(job: any) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes).map(x => x.toString(16).padStart(2, "0")).join("");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { error } = await db.from("generation_download_tokens").insert({
    token_hash: tokenHash, job_id: job.id, user_id: job.user_id, expires_at: expiresAt
  });
  if (error) throw new Error("Tautan unduhan privat gagal disiapkan.");
  return { url: PUBLIC_URL + "/api/video-download/" + token, expiresAt };
}
async function sendMessage(chatId: number, text: string, keyboard?: any) {
  if (!TG) return;
  const response = await fetch("https://api.telegram.org/bot" + TG + "/sendMessage", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", ...(keyboard ? { reply_markup: keyboard } : {}) }),
    signal: AbortSignal.timeout(30000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.ok) throw new Error("Telegram gagal mengirim pesan hasil.");
}
async function deleteInputRefs(job: any) {
  const refs = Array.isArray(job?.input_media) ? job.input_media : [];
  for (const ref of refs) {
    if (isSylnObject(ref) && String(ref).startsWith("syln:references/")) {
      await deleteSylnObject(String(ref).slice(5)).catch(error =>
        console.error("[NIJIAGE_INPUT_CLEANUP]", String(error).slice(0, 160))
      );
    }
  }
  await db.from("generation_jobs").update({ input_media: [] }).eq("id", job.id);
}
async function refund(job: any, reason: string) {
  if (job.refunded_at || job.status === "failed") return;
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
    status: "failed", error_message: String(reason).slice(0, 1000),
    refunded_at: charged > 0 ? new Date().toISOString() : null,
    completed_at: new Date().toISOString()
  }).eq("id", job.id).is("refunded_at", null);
  await deleteInputRefs(job);
  if (job.telegram_chat_id) {
    await sendMessage(Number(job.telegram_chat_id),
      "❌ <b>Generate belum berhasil</b>\nAlasan: " + esc(reason).slice(0, 450) + "\n\n" +
      (charged > 0 ? "Saldo Rp" + charged.toLocaleString("id-ID") + " dikembalikan otomatis." : "Tidak ada saldo yang dipotong untuk job admin.") +
      "\nSilakan coba kembali nanti.",
      { inline_keyboard: [[{ text: "🎬 Generate Lagi", callback_data: "menu_generate" }, { text: "🏠 Menu Utama", callback_data: "menu" }]] }
    );
  }
}
async function deliverCompleted(job: any) {
  if (!job.telegram_chat_id || !job.result_url || !isSylnObject(job.result_url)) return;
  const link = await createDownloadLink(job);
  const label = publicLabel(job.model_label || job.model);
  const keyboard = { inline_keyboard: [[
    { text: "🎬 Generate Lagi", callback_data: "menu_generate" },
    { text: "🏠 Menu Utama", callback_data: "menu" }
  ]] };
  const key = job.result_url.slice(5);
  const meta = await headSylnObject(key);
  if (meta.size > 50 * 1024 * 1024 || meta.size <= 0) {
    await sendMessage(Number(job.telegram_chat_id),
      "✅ <b>VIDEO SELESAI</b>\nModel: " + label +
      "\n\n📥 Ukuran video tidak dapat dikirim langsung. Unduh melalui tautan privat BOT RENNN:\n" +
      '<a href="' + link.url + '">📥 UNDUH VIDEO</a>' +
      "\n\nTautan berlaku 24 jam.", keyboard);
  } else {
    const response = await fetch("https://api.telegram.org/bot" + TG + "/sendVideo", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: job.telegram_chat_id, video: link.url,
        caption: "✅ Video selesai! Model: " + label, supports_streaming: true, reply_markup: keyboard
      }),
      signal: AbortSignal.timeout(60000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.ok) {
      await sendMessage(Number(job.telegram_chat_id),
        "✅ <b>VIDEO SELESAI</b>\nModel: " + label +
        "\n\nTelegram tidak dapat mengirim file langsung. Unduh melalui tautan privat BOT RENNN:\n" +
        '<a href="' + link.url + '">📥 UNDUH VIDEO</a>' +
        "\n\nTautan berlaku 24 jam.", keyboard);
    } else if (Number(body?.result?.message_id) > 0) {
      await db.from("telegram_bot_messages").upsert(
        { chat_id: Number(job.telegram_chat_id), message_id: Number(body.result.message_id) },
        { onConflict: "chat_id,message_id" }
      );
    }
  }
  await db.from("generation_jobs").update({
    telegram_sent_at: new Date().toISOString(), delivery_status: "sent",
    delivery_locked_at: null, output_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    error_message: null
  }).eq("id", job.id).is("telegram_sent_at", null);
}
async function schedulePoll(jobId: string) {
  await new Promise(resolve => setTimeout(resolve, 8000));
  const response = await fetch(PUBLIC_URL + "/api/internal/nijiage-generator", {
    method: "POST",
    headers: { Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "poll", job_id: jobId })
  });
  if (!response.ok) console.error("[NIJIAGE_POLL_SCHEDULE]", response.status);
}
async function pollJob(jobId: string) {
  const { data: job, error } = await db.from("generation_jobs").select("*").eq("id", jobId).maybeSingle();
  if (error || !job || ["failed","cancelled"].includes(String(job.status))) return;
  if (job.status === "completed") {
    if (!job.telegram_sent_at) await deliverCompleted(job);
    return;
  }
  if (!job.provider_job_id) return;
  try {
    const result: any = await nijiage("/videos/" + encodeURIComponent(job.provider_job_id), { method: "GET" });
    const task = result?.data && typeof result.data === "object" ? result.data :
      result?.result && typeof result.result === "object" ? result.result : result;
    const status = String(task.status || task.state || "").toLowerCase();
    const attempt = Number(job.attempt_count || 0) + 1;
    if (["completed","success","succeeded","done"].includes(status)) {
      const contentPath = "/videos/" + encodeURIComponent(job.provider_job_id) + "/content";
      const fileResponse: any = await nijiage(contentPath, { method: "GET", headers: { Accept: "video/mp4, application/octet-stream" } });
      if (!fileResponse?.body) throw new Error("File hasil video belum tersedia dari layanan.");
      const stored = await storeProviderStream(fileResponse.body, fileResponse.headers.get("content-type") || "video/mp4", String(job.id));
      const completedAt = new Date().toISOString();
      const { error: updateError } = await db.from("generation_jobs").update({
        status: "completed", result_url: stored.reference, output_storage_path: stored.key,
        output_stored_at: completedAt, output_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        completed_at: completedAt, attempt_count: attempt, delivery_status: "pending"
      }).eq("id", job.id);
      if (updateError) throw updateError;
      await deleteInputRefs(job);
      const completedJob = { ...job, status: "completed", result_url: stored.reference, model_label: job.model_label };
      await deliverCompleted(completedJob);
      return;
    }
    if (["failed","failure","error","cancelled","canceled","rejected"].includes(status)) {
      await refund(job, safeReason(task.error || task.message) || "Tugas video ditolak oleh layanan.");
      return;
    }
    if (attempt >= 360) {
      await db.from("generation_jobs").update({
        status: "processing", attempt_count: attempt,
        error_message: "Pemeriksaan status melewati batas waktu; job dipertahankan untuk pemeriksaan admin."
      }).eq("id", job.id);
      if (job.telegram_chat_id) await sendMessage(Number(job.telegram_chat_id),
        "⏳ <b>Video masih diproses</b>\nStatus belum final. Permintaan tidak ditandai gagal otomatis dan tidak ada pengembalian saldo sebelum status layanan terkonfirmasi.");
      return;
    }
    await db.from("generation_jobs").update({ status: "processing", attempt_count: attempt }).eq("id", job.id);
    EdgeRuntime.waitUntil(schedulePoll(job.id));
  } catch (error) {
    const attempt = Number(job.attempt_count || 0) + 1;
    await db.from("generation_jobs").update({
      status: "processing", attempt_count: attempt,
      error_message: String(error).slice(0, 700)
    }).eq("id", job.id);
    if (attempt < 360) EdgeRuntime.waitUntil(schedulePoll(job.id));
    else if (job.telegram_chat_id) await sendMessage(Number(job.telegram_chat_id),
      "⏳ <b>Status video sedang diperiksa</b>\nBelum ada status final dari layanan. Job tidak ditandai gagal otomatis.");
    console.error("[NIJIAGE_POLL_ERROR]", String(error).slice(0, 250));
  }
}
async function submit(body: any) {
  const userId = String(body.user_id || "");
  const chatId = Number(body.chat_id);
  const modelId = String(body.model || "");
  if (!userId || !Number.isSafeInteger(chatId) || !ALLOWED.has(modelId)) throw new Error("Permintaan generate tidak valid.");
  const { data: model, error: modelError } = await db.from("generation_pricing")
    .select("provider,model,label,credits_per_generation,enabled,config")
    .eq("provider", "nijiage").eq("model", modelId).eq("enabled", true).maybeSingle();
  if (modelError || !model) throw new Error("Model tidak aktif atau tidak ditemukan.");
  const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
  const prompt = String(payload.prompt || "").trim();
  const promptMax = Number(model.config?.prompt_max_chars || 0);
  if (!prompt) throw new Error("Prompt wajib diisi.");
  if (promptMax > 0 && Array.from(prompt).length > promptMax) throw new Error("Prompt wajib diisi dan maksimal " + promptMax.toLocaleString("id-ID") + " karakter.");
const rawImages = Array.isArray(payload.image_urls) ? payload.image_urls : payload.image_url ? [payload.image_url] : [];
  const rawVideos = Array.isArray(payload.video_urls) ? payload.video_urls : payload.video_url ? [payload.video_url] : [];
  const rawAudios = Array.isArray(payload.audio_urls) ? payload.audio_urls : payload.audio_url ? [payload.audio_url] : [];
  const isPrivateRef = (value: any) => typeof value === "string" && value.startsWith("syln:references/");
  const images = rawImages.filter(isPrivateRef);
  const videos = rawVideos.filter(isPrivateRef);
  const audios = rawAudios.filter(isPrivateRef);
  if (rawImages.length !== images.length || rawVideos.length !== videos.length || rawAudios.length !== audios.length) {
    throw new Error("Semua referensi foto, video, dan audio harus tersimpan di SYLN.");
  }
  const firstFrame = payload.first_frame_url == null ? null : String(payload.first_frame_url);
  const lastFrame = payload.last_frame_url == null ? null : String(payload.last_frame_url);
  const supportsFrames = model.config?.supports_first_last_frames === true;
  if ((firstFrame || lastFrame) && !supportsFrames) throw new Error("Model ini tidak mendukung frame awal/akhir.");
  const frameDurations = Array.isArray(model.config?.frame_duration_options) ? model.config.frame_duration_options.map(Number) : [];
  if ((firstFrame || lastFrame) && frameDurations.length && !frameDurations.includes(Number(payload.duration))) throw new Error("Frame awal/akhir hanya tersedia untuk durasi " + frameDurations.join(", ") + " detik.");
  if (lastFrame && model.config?.last_frame_alone === false && !firstFrame) throw new Error("Frame Akhir memerlukan Frame Awal terlebih dahulu.");
  for (const ref of [firstFrame,lastFrame]) if (ref && !isPrivateRef(ref)) throw new Error("Frame harus tersimpan di SYLN.");
  const inputs = Array.isArray(model.config?.inputs) ? model.config.inputs : [];
  const limits = {
    image: Number(inputs.find((x: any) => x.type === "image")?.max_items || 0),
    video: Number(inputs.find((x: any) => x.type === "video")?.max_items || 0),
    audio: Number(inputs.find((x: any) => x.type === "audio")?.max_items || 0)
  };
  const minimums = {
    image: Math.max(Number(inputs.find((x: any) => x.type === "image")?.min_items || 0), inputs.find((x: any) => x.type === "image")?.required === true ? 1 : 0),
    video: Math.max(Number(inputs.find((x: any) => x.type === "video")?.min_items || 0), inputs.find((x: any) => x.type === "video")?.required === true ? 1 : 0),
    audio: Math.max(Number(inputs.find((x: any) => x.type === "audio")?.min_items || 0), inputs.find((x: any) => x.type === "audio")?.required === true ? 1 : 0)
  };
  if (images.length < minimums.image || videos.length < minimums.video || audios.length < minimums.audio) {
    throw new Error("Jumlah minimal media referensi belum terpenuhi sesuai spesifikasi model.");
  }
  if (images.length && !limits.image || videos.length && !limits.video || audios.length && !limits.audio) {
    throw new Error("Model ini tidak mendukung salah satu jenis media referensi yang dikirim.");
  }
  if (limits.image > 0 && images.length > limits.image) throw new Error("Jumlah foto referensi melebihi batas model (" + limits.image + ").");
  if (limits.video > 0 && videos.length > limits.video) throw new Error("Jumlah video referensi melebihi batas model (" + limits.video + ").");
  if (limits.audio > 0 && audios.length > limits.audio) throw new Error("Jumlah audio referensi melebihi batas model (" + limits.audio + ").");
  const videoAudioDurations = Array.isArray(model.config?.video_audio_duration_options) ? model.config.video_audio_duration_options.map(Number) : [];
  if ((videos.length || audios.length) && videoAudioDurations.length && !videoAudioDurations.includes(Number(payload.duration))) throw new Error("Referensi video/audio hanya didukung pada durasi " + videoAudioDurations.join(", ") + " detik untuk model ini.");
  const durationForLimit = Number(payload.duration || 0);
  const imageLimitByDuration = model.config?.image_limits_by_duration || {};
  const durationImageLimit = Number(imageLimitByDuration[String(durationForLimit)] || 0);
  if (durationImageLimit > 0 && images.length > durationImageLimit) throw new Error("Untuk durasi " + durationForLimit + " detik, maksimal foto referensi adalah " + durationImageLimit + ".");
  const videoAudioLimit = Number(model.config?.max_video_audio_items || 0);
  if (videoAudioLimit > 0 && videos.length + audios.length > videoAudioLimit) throw new Error("Jumlah gabungan video dan audio referensi maksimal " + videoAudioLimit + ".");
  const totalMediaLimit = Number(model.config?.max_total_media || 0);
  if (totalMediaLimit > 0 && images.length + videos.length + audios.length > totalMediaLimit) throw new Error("Jumlah seluruh media referensi maksimal " + totalMediaLimit + ".");
  const inputRefs = [...images, ...videos, ...audios, ...(firstFrame ? [firstFrame] : []), ...(lastFrame ? [lastFrame] : [])];
  const media = await Promise.all([
    ...images.map(async (reference: string) => ({ role: "reference_image", url: await signedSylnUrl(reference) })),
    ...videos.map(async (reference: string) => ({ role: "reference_video", url: await signedSylnUrl(reference) })),
    ...audios.map(async (reference: string) => ({ role: "reference_audio", url: await signedSylnUrl(reference) })),
    ...(firstFrame ? [signedSylnUrl(firstFrame).then(url => ({ role: "first_frame", url }))] : []),
    ...(lastFrame ? [signedSylnUrl(lastFrame).then(url => ({ role: "last_frame", url }))] : [])
  ]);
  // Validate all selected output parameters before checking balance or creating a job.
  const modelOutput = model.config?.output || {};
  const resolution = modelOutput.resolution;
  if (resolution && resolution !== "provider_default" && payload.resolution && String(payload.resolution) !== String(resolution)) {
    throw new Error("Resolusi tidak sesuai spesifikasi model (" + resolution + ").");
  }
  const durationOptions = Array.isArray(modelOutput.duration_options) ? modelOutput.duration_options.map(Number) : [];
  const durationText = String(modelOutput.duration || "").trim();
  const durationRange = durationText.match(/^(\d+)\s*[-–]\s*(\d+)\s*(?:s|sec(?:ond)?s?|detik)?$/i);
  const requestedDuration = Number(payload.duration || 0);
  if (durationOptions.length && !durationOptions.includes(requestedDuration)) {
    throw new Error("Durasi tidak tersedia. Pilih: " + durationOptions.join(", ") + " detik.");
  }
  if (durationRange && (!Number.isInteger(requestedDuration) || requestedDuration < Number(durationRange[1]) || requestedDuration > Number(durationRange[2]))) {
    throw new Error("Durasi harus " + durationRange[1] + "–" + durationRange[2] + " detik.");
  }
  if (!durationOptions.length && !durationRange && Number(modelOutput.duration) > 0 && requestedDuration !== Number(modelOutput.duration)) {
    throw new Error("Durasi model ini dikunci pada " + modelOutput.duration + " detik.");
  }
  const allowedRatios = Array.isArray(modelOutput.aspect_ratios) ? modelOutput.aspect_ratios.map(String) : [];
  const requestedRatio = String(payload.aspect_ratio || payload.ratio || "");
  if (allowedRatios.length && (!requestedRatio || !allowedRatios.includes(requestedRatio))) {
    throw new Error("Pilih rasio yang tersedia: " + allowedRatios.join(", ") + ".");
  }
  if (payload.first_frame_url || payload.last_frame_url) {
    throw new Error("Frame awal/akhir harus dikirim sebagai referensi media yang sudah dipilih pada wizard.");
  }
  const price = Number(model.credits_per_generation);
  const cost = Number(model.config?.provider_cost_idr || 0);
  if (!Number.isSafeInteger(price) || price <= 0) throw new Error("Harga jual model tidak valid.");
  // Live provider preflight MUST happen before wallet debit or job creation.
  const liveCatalog: any = await nijiage("/videos/models", { method: "GET" });
  const collectModels = (value: any, depth = 0): any[] => {
    if (depth > 5 || value == null) return [];
    if (Array.isArray(value)) return value.flatMap(item => typeof item === "string" ? [{ id: item }] : [item, ...collectModels(item?.models, depth + 1), ...collectModels(item?.data, depth + 1)]);
    if (typeof value === "object") {
      const own = value.id || value.model || value.model_id ? [value] : [];
      return [...own, ...["data","models","result","items"].flatMap(key => collectModels(value[key], depth + 1))];
    }
    return [];
  };
  const liveModels = collectModels(liveCatalog);
  if (!liveModels.length) {
    throw new Error("Katalog model belum dapat dibaca. Tidak ada saldo yang dipotong; coba lagi setelah layanan merespons.");
  }
  const liveModel = liveModels.find((item: any) => String(item.id || item.model || item.model_id || item.name || "") === modelId);
  const liveStatus = String(liveModel?.status || liveModel?.state || liveModel?.availability || "").toLowerCase();
  const explicitlyOffline = !!liveModel && (
    liveModel.enabled === false || liveModel.available === false || liveModel.active === false ||
    ["offline","disabled","inactive","unavailable","maintenance","下线","暂停"].includes(liveStatus)
  );
  if (!liveModel) {
    // Some catalog responses omit temporarily hidden models. Do not permanently
    // disable the DB row based on an unrecognized/filtered catalog response.
    throw new Error("Model belum terkonfirmasi tersedia pada katalog layanan. Tidak ada saldo yang dipotong.");
  }
  if (explicitlyOffline) {
    await db.from("generation_pricing").update({
      enabled: false,
      config: { ...(model.config || {}), availability_status: "offline", availability_checked_at: new Date().toISOString() }
    }).eq("provider", "nijiage").eq("model", modelId);
    throw new Error("Model sedang offline dari layanan dan dinonaktifkan sementara. Tidak ada saldo yang dipotong.");
  }
  await db.from("generation_pricing").update({
    config: { ...(model.config || {}), availability_status: "online", availability_checked_at: new Date().toISOString() }
  }).eq("provider", "nijiage").eq("model", modelId);
  const { data: profile, error: profileError } = await db.from("profiles").select("role,status").eq("id", userId).maybeSingle();
  if (profileError || !profile || profile.status !== "active") throw new Error("Akun belum aktif atau tidak ditemukan.");
  const { data: telegramLink, error: telegramLinkError } = await db.from("telegram_accounts")
    .select("telegram_user_id").eq("user_id", userId).maybeSingle();
  if (telegramLinkError) throw telegramLinkError;
  const isAdmin = profile.role === "admin" || Number(telegramLink?.telegram_user_id) === 1732799825;
  let balanceAfter: any = null;
  let debited = false;
  if (isAdmin) {
    const { data: wallet, error } = await db.from("wallets").select("balance").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    balanceAfter = Number(wallet?.balance || 0);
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
      user_id: userId, platform: "telegram", provider: "nijiage", model: modelId,
      model_label: String(model.label || modelId), prompt, status: "queued",
      credits_charged: charged, input_media: inputRefs, provider_cost_idr: cost,
      profit_idr: charged - cost, telegram_chat_id: chatId, idempotency_key: crypto.randomUUID()
    }).select("*").single();
    if (error) throw error;
    job = data;
    if (charged > 0) {
      const { error: ledgerError } = await db.from("credit_transactions").insert({
        user_id: userId, amount: -charged, balance_after: Number(balanceAfter),
        transaction_type: "generation", description: "Generate " + String(model.label) + " (" + modelId + ")",
        reference_id: job.id
      });
      if (ledgerError) throw ledgerError;
    }
    const output: any = { model: modelId, prompt, media };
    const modelOutput = model.config?.output || {};
    const resolution = modelOutput.resolution;
    const configuredDuration = modelOutput.duration;
    const durationRange = String(configuredDuration || "").match(/^(\d+)\s*[-–]\s*(\d+)s$/i);
    const durationOptions = Array.isArray(modelOutput.duration_options) ? modelOutput.duration_options.map(Number) : [];
    let duration = 0;
    if (durationOptions.length) {
      const requestedDuration = Number(payload.duration);
      if (!durationOptions.includes(requestedDuration)) throw new Error("Pilih durasi yang tersedia: " + durationOptions.join(", ") + " detik.");
      duration = requestedDuration;
    } else if (durationRange) {
      const requestedDuration = Number(payload.duration);
      const min = Number(durationRange[1]);
      const max = Number(durationRange[2]);
      if (!Number.isInteger(requestedDuration) || requestedDuration < min || requestedDuration > max) {
        throw new Error("Pilih durasi " + min + "–" + max + " detik sesuai model.");
      }
      duration = requestedDuration;
    } else if (Number.isFinite(Number(configuredDuration)) && Number(configuredDuration) > 0) {
      duration = Number(configuredDuration);
    }
    if (resolution && resolution !== "provider_default") output.resolution = resolution;
    if (duration > 0) output.duration = duration;
    const allowedRatios = Array.isArray(modelOutput.aspect_ratios) ? modelOutput.aspect_ratios.map(String) : [];
    const requestedRatio = String(payload.aspect_ratio || payload.ratio || "");
    if (allowedRatios.length) {
      if (!requestedRatio) throw new Error("Pilih rasio video sesuai opsi model.");
      if (!allowedRatios.includes(requestedRatio)) throw new Error("Rasio video tidak didukung model.");
      output.aspect_ratio = requestedRatio;
    }
    console.log("[NIJIAGE_SUBMIT_INPUT]", JSON.stringify({
      model: modelId, media_count: media.length, media_roles: media.map((item: any) => item.role), image_count: images.length, video_count: videos.length, audio_count: audios.length, first_frame: Boolean(firstFrame), last_frame: Boolean(lastFrame),
      prompt_chars: Array.from(prompt).length, resolution: output.resolution || null,
      duration: output.duration || null, aspect_ratio: output.aspect_ratio || null
    }));
    const submitted: any = await nijiage("/videos", {
      method: "POST",
      headers: { "Idempotency-Key": String(job.id) },
      body: JSON.stringify(output)
    });
    const task = submitted?.data && typeof submitted.data === "object" ? submitted.data :
      submitted?.result && typeof submitted.result === "object" ? submitted.result : submitted;
    const taskId = String(task.id || task.task_id || task.request_id || "");
    if (!taskId) throw new Error("Layanan tidak mengembalikan ID tugas.");
    await db.from("generation_jobs").update({
      status: "processing", provider_job_id: taskId, started_at: new Date().toISOString()
    }).eq("id", job.id);
    if (TG) await sendMessage(chatId,
      "⏳ <b>Generate sedang diproses</b>\nModel: " + publicLabel(model.label) +
      "\nBiaya: <b>" + (isAdmin ? "GRATIS (ADMIN)" : "Rp" + price.toLocaleString("id-ID")) + "</b>\nHasil akan dikirim otomatis setelah selesai.");
    EdgeRuntime.waitUntil(schedulePoll(job.id));
    return { ok: true, job_id: taskId, status: "processing", price: charged, list_price: price, admin_free: isAdmin };
  } catch (error) {
    if (job) await refund(job, String(error));
    else if (debited) {
      const result = await db.rpc("bot_rennn_refund", { p_user_id: userId, p_credits: price });
      if (!result.error) await db.from("credit_transactions").insert({
        user_id: userId, amount: price, balance_after: Number(result.data),
        transaction_type: "refund", description: "Pengembalian saldo karena submit Nijiage gagal"
      });
    }
    throw error;
  }
}
export async function POST(req: Request) {
  if (!SERVICE || req.headers.get("authorization") !== "Bearer " + SERVICE) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
    if (body.mode === "poll") {
      if (!body.job_id) return Response.json({ ok: false, error: "job_id wajib." }, { status: 400 });
      await pollJob(String(body.job_id));
      return Response.json({ ok: true });
    }
    if (body.mode === "deliver") {
      const { data: job } = await db.from("generation_jobs").select("*").eq("id", String(body.job_id || "")).maybeSingle();
      if (job?.status === "completed" && !job.telegram_sent_at) await deliverCompleted(job);
      return Response.json({ ok: true });
    }
    const result = await submit(body);
    return Response.json(result);
  } catch (error: any) {
    console.error("[NIJIAGE_GENERATOR]", String(error).slice(0, 500));
    return Response.json({ ok: false, error: String(error?.message || "Generate Nijiage gagal.") }, { status: 400 });
  }
}
