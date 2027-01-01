import { createClient } from "@/lib/kosting-db";
import { storeTelegramReference, deleteSylnObject, isSylnObject } from "@/lib/syln-storage";
import { after } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get("setup") === "1") {
    const setupKey = process.env.TELEGRAM_WEBHOOK_SETUP_KEY;
    if (!setupKey || url.searchParams.get("key") !== setupKey) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!token || !secret) {
      return Response.json({ ok: false, error: "Konfigurasi webhook belum lengkap." }, { status: 503 });
    }
    const webhookUrl = process.env.TELEGRAM_WEBHOOK_URL || "https://bot-rennn.kosting.my.id/api/telegram/webhook";
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: secret,
          allowed_updates: ["message", "callback_query"],
          drop_pending_updates: false
        }),
        cache: "no-store"
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        return Response.json({ ok: false, error: data.description || "Telegram menolak pengaturan webhook." }, { status: 502 });
      }
      return Response.json({ ok: true, webhook_set: true, webhook_url: webhookUrl });
    } catch {
      return Response.json({ ok: false, error: "Tidak dapat menghubungi Telegram API." }, { status: 502 });
    }
  }
  if (url.searchParams.get("status") === "1") {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return Response.json({ ok: false, error: "Bot token belum dikonfigurasi." }, { status: 503 });
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.ok) return Response.json({ ok: false, error: data.description || "Gagal membaca status Telegram." }, { status: 502 });
      const info = data.result || {};
      return Response.json({
        ok: true,
        service: "BOT RENNN Telegram webhook status",
        webhook_url: info.url || "",
        is_kosting: String(info.url || "").startsWith("https://bot-rennn.kosting.my.id/"),
        pending_update_count: info.pending_update_count ?? 0,
        last_error_date: info.last_error_date ?? null,
        last_error_message: info.last_error_message ?? null,
        allowed_updates: info.allowed_updates ?? []
      });
    } catch {
      return Response.json({ ok: false, error: "Tidak dapat menghubungi Telegram API." }, { status: 502 });
    }
  }
  return Response.json({ ok: true, service: "BOT RENNN Telegram webhook", status: "ready" });
}

const TG = process.env.TELEGRAM_BOT_TOKEN!;
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET!;

const SERVICE = process.env.BOT_RENNN_SERVICE_SECRET!;
const BOT_RENNN_PUBLIC_URL = (process.env.BOT_RENNN_PUBLIC_URL || "https://bot-rennn.kosting.my.id").replace(/\/$/, "");
const GROUP = "@botrennn_community";
const GROUP_URL = "https://t.me/botrennn_community";
function getDb() { return createClient(undefined, SERVICE, { auth: { persistSession: false } }); }

async function telegram(method: string, body: Record<string, unknown>) {
  const res = await fetch(`https://api.telegram.org/bot${TG}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description || "Telegram API error");
  return data.result;
}
let menuReady = false;
let botUsernameCache = "";
async function configureBotMenu() {
  // Customer-facing commands only. Admin diagnostics stay hidden from customers.
  const commands = [
    { command: "start", description: "Mulai / buka BOT RENNN" },
    { command: "menu", description: "Tampilkan menu utama" },
    { command: "generate", description: "Buka pilihan generator video" },
    { command: "saldo", description: "Cek saldo kredit" },
    { command: "topup", description: "Buka pilihan isi saldo" },
    { command: "akun", description: "Lihat informasi akun" },
    { command: "bantuan", description: "Lihat panduan dan perintah bot" },
    { command: "help", description: "Lihat panduan BOT RENNN" }
  ];
  await telegram("setMyCommands", {
    commands,
    scope: { type: "all_private_chats" }
  });
  await telegram("setChatMenuButton", { menu_button: { type: "commands" } });
}
async function trackBotMessage(chatId: number, result: any) {
  const messageId = Number(result?.message_id);
  if (Number.isSafeInteger(messageId) && messageId > 0) {
    const { error } = await getDb().from("telegram_bot_messages").upsert(
      { chat_id: chatId, message_id: messageId },
      { onConflict: "chat_id,message_id" }
    );
    if (error) console.error("telegram message tracking failed", error);
  }
  return result;
}
async function send(chatId: number, text: string, keyboard?: unknown) {
  // Telegram sendMessage is limited to 4096 characters. Keep the complete text in one UTF-8 TXT document instead.
  const characterCount = Array.from(text).length;
  if (characterCount > 4000) {
    const bytes = new TextEncoder().encode(text);
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("caption", "BOT RENNN — Prompt/teks lengkap (" + characterCount.toLocaleString("id-ID") + " karakter)");
    if (keyboard) form.append("reply_markup", JSON.stringify(keyboard));
    form.append("document", new Blob([bytes], { type: "text/plain; charset=utf-8" }), "bot-rennn-prompt.txt");
    const response = await fetch("https://api.telegram.org/bot" + TG + "/sendDocument", { method: "POST", body: form });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.ok) throw new Error(body?.description || "Gagal mengirim file teks ke Telegram.");
    return await trackBotMessage(chatId, body.result);
  }
  const result = await telegram("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", ...(keyboard ? { reply_markup: keyboard } : {}) });
  return await trackBotMessage(chatId, result);
}
async function renderMenu(chatId: number, messageId: number | undefined, text: string, keyboard?: unknown) {
  if (messageId) {
    try {
      await telegram("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", ...(keyboard ? { reply_markup: keyboard } : {}) });
      return { message_id: messageId, edited: true };
    } catch (error) {
      const reason = String(error).toLowerCase();
      if (reason.includes("message is not modified")) return { message_id: messageId, edited: true };
      console.warn("telegram menu edit fallback", String(error));
    }
  }
  return await send(chatId, text, keyboard);
}
async function clearPreviousBotMessages(chatId: number) {
  const { data, error } = await getDb().from("telegram_bot_messages")
    .select("message_id").eq("chat_id", chatId).order("created_at", { ascending: false });
  if (error) {
    console.error("telegram message lookup failed", error);
    return;
  }
  for (const row of data ?? []) {
    try {
      await telegram("deleteMessage", { chat_id: chatId, message_id: row.message_id });
    } catch (deleteError) {
      // Telegram may reject messages that were already deleted or are too old.
      console.warn("telegram previous message could not be deleted", row.message_id, deleteError);
    }
  }
  const { error: cleanupError } = await getDb().from("telegram_bot_messages").delete().eq("chat_id", chatId);
  if (cleanupError) console.error("telegram message tracking cleanup failed", cleanupError);
}
const adminKeyboard = { inline_keyboard: [
  [{ text: "👥 DATA PELANGGAN", callback_data: "admin_customers" }, { text: "💳 TOP UP PENDING", callback_data: "admin_topups" }],
  [{ text: "🎬 MODEL & HARGA", callback_data: "admin_models" }, { text: "📊 RINGKASAN", callback_data: "admin_stats" }],
  [{ text: "💳 SALDO API", callback_data: "admin_provider_balance" }, { text: "👤 AKUN ADMIN", callback_data: "admin_account" }],
  [{ text: "🛍️ MODE PELANGGAN", callback_data: "admin_customer_mode" }]
] };
const menuKeyboard = {
  inline_keyboard: [
    [{ text: "🎬 GENERATE VIDEO", callback_data: "menu_generate" }],
    [{ text: "💰 CEK SALDO", callback_data: "menu_balance" }, { text: "➕ TOP UP", callback_data: "menu_topup" }],
    [{ text: "🎁 AFFILIATE PERMANEN 10%", callback_data: "affiliate_open" }],
    [{ text: "👤 AKUN SAYA", callback_data: "menu_account" }, { text: "❓ BANTUAN", callback_data: "menu_help" }],
    [{ text: "📞 HUBUNGI ADMIN", url: "https://t.me/Renovt" }]
  ]
};


const APPROVED_VIDEO_MODEL_IDS = new Set([
  "wan3_ref_720p_30s", "kling4_ref_720p_15s", "happywan_ref_720p_30s",
  "happywan_ref_480p_30s", "happywan_ref_720p_45s", "happywan_ref_480p_45s",
  "happywan_480p_25s", "sd26_720p_30s", "upscale_video", "motion_control_std"
]);
const NIJIAGE_VIDEO_MODEL_IDS = new Set([
  "minimax-h3-线路5", "muye-happywan-720p", "muye-seedance-2.6-flash-1080p",
  "muye-seedance-2.6-1080p", "seedance-2.5-line-e", "kling-v4.5-preview-line-t1080"
]);

let videoCatalogCache: { expiresAt: number; rows: Array<{ id: string; provider: string; name: string; category: string; raw: Record<string, never>; hay: string; price: number; label: string; config: any }> } | null = null;
async function getPricedVideoCatalog(): Promise<Array<{ id: string; provider: string; name: string; category: string; raw: Record<string, never>; hay: string; price: number; label: string; config: any }>> {
  // Cache the enabled customer catalog briefly to avoid repeating the same DB query on every button.
  if (videoCatalogCache && videoCatalogCache.expiresAt > Date.now()) return videoCatalogCache.rows;
  const { data, error } = await getDb().from("generation_pricing")
    .select("provider,model,label,credits_per_generation,enabled,config")
    .eq("enabled", true);
  if (error) throw error;
  const catalogRows = (data ?? [])
    .filter((r: any) => {
      const provider = String(r.provider || "").toLowerCase();
      const approved = provider === "posbot" ? APPROVED_VIDEO_MODEL_IDS.has(String(r.model)) :
        provider === "nijiage" ? NIJIAGE_VIDEO_MODEL_IDS.has(String(r.model)) : false;
      return approved && Number.isSafeInteger(Number(r.credits_per_generation)) && Number(r.credits_per_generation) > 0 &&
        String(r.config?.integration || "").toLowerCase() !== "sml";
    })
    .map((r: any) => ({
      id: String(r.model), provider: String(r.provider).toLowerCase(), name: publicModelLabel(r.label),
      category: String(r.config?.category || "other"), raw: {},
      hay: String(r.model).toLowerCase(),
      price: Number(r.credits_per_generation), label: publicModelLabel(r.label),
      config: r.config || {}
    }));
  // A stale/duplicate pricing row must never create a second button for the same provider model.
  const uniqueRows = new Map<string, (typeof catalogRows)[number]>();
  for (const row of catalogRows) {
    const key = row.provider + ":" + row.id;
    const existing = uniqueRows.get(key);
    if (!existing || row.price < existing.price) uniqueRows.set(key, row);
  }
  const rows = [...uniqueRows.values()]
    .sort((a: any, b: any) => a.price - b.price || a.label.localeCompare(b.label, "id"));
  videoCatalogCache = { rows, expiresAt: Date.now() + 5000 };
  return rows;
}
async function showVideoCategories(chatId: number, messageId?: number) {
  try {
    const models = (await getPricedVideoCatalog())
      .sort((a: any, b: any) => a.price - b.price || a.label.localeCompare(b.label, "id"));
    if (!models.length) return send(chatId, "🎬 <b>GENERATE VIDEO</b>\nBelum ada model aktif saat ini. Silakan coba lagi nanti.", menuKeyboard);
    const modelColor = (model: any) => {
      const name = String(model.label || "").toLowerCase();
      if (name.includes("kling")) return "🟣";
      if (name.includes("seedance")) return "🔵";
      if (name.includes("wan")) return "🟢";
      if (name.includes("motion control")) return "🟠";
      if (name.includes("upscale")) return "🟡";
      return "⚪";
    };
    const rows = models.slice(0, 45).map((m, index) => {
      const callback = "modelpick_" + encodeURIComponent(m.id);
      return [{ text: (modelColor(m) + " " + m.label + " · Rp" + m.price.toLocaleString("id-ID")).slice(0, 55),
        callback_data: callback }];
    });
    rows.push([{ text: "⬅️ KEMBALI KE MENU", callback_data: "menu" }]);
    return renderMenu(chatId, messageId, "🎬 <b>DAFTAR MODEL VIDEO</b>\nPilih model yang ingin kamu gunakan. Diurutkan dari harga termurah:", { inline_keyboard: rows });
  } catch (e) {
    console.error("show video models failed:", e);
    return send(chatId, "❌ Daftar model belum bisa dimuat. Silakan coba lagi nanti.", menuKeyboard);
  }
}
async function showSelectedModel(chatId: number, modelId: string, category?: string, messageId?: number) {
  try {
    const models = await getPricedVideoCatalog();
    const model = models.find(m => m.id === modelId);
    if (!model) return send(chatId, "Model tidak ditemukan atau sudah tidak aktif. Buka kembali daftar model.", menuKeyboard);
    const cfg = model.config || {};
    const inputs = Array.isArray(cfg.inputs) ? cfg.inputs.map((x: any) => {
      const required = x.required ? "wajib" : "opsional";
      const range = x.min || x.max ? " (" + (x.min ?? "—") + "–" + (x.max ?? "—") + ")" : "";
      const options = Array.isArray(x.options) ? " [" + x.options.join("/") + "]" : "";
      return "• " + String(x.name || "input") + ": " + required + range + options;
    }).join("\n") : "• Prompt dan media mengikuti ketentuan model.";
    const output = cfg.output || {};
    const outputLines = Object.entries(output).map(([k,v]) => "• " + String(k).replace(/_/g," ") + ": " + String(v)).join("\n");
    const examples: Record<string, string> = {
      "wan3_ref_720p_30s": '/generate wan3_ref_720p_30s {"prompt":"Kamera bergerak pelan","image_urls":["https://domain.com/ref.jpg"]}',
      "kling4_ref_720p_15s": '/generate kling4_ref_720p_15s {"prompt":"Karakter berjalan","image_urls":["https://domain.com/ref.jpg"],"video_urls":["https://domain.com/motion.mp4"]}',
      "happywan_ref_720p_30s": '/generate happywan_ref_720p_30s {"prompt":"Gerakan kamera sinematik","image_urls":["https://domain.com/ref.jpg"]}',
      "happywan_ref_480p_30s": '/generate happywan_ref_480p_30s {"prompt":"Gerakan kamera sinematik","image_urls":["https://domain.com/ref.jpg"]}',
      "happywan_ref_720p_45s": '/generate happywan_ref_720p_45s {"prompt":"Gerakan kamera sinematik","image_urls":["https://domain.com/ref.jpg"]}',
      "happywan_ref_480p_45s": '/generate happywan_ref_480p_45s {"prompt":"Gerakan kamera sinematik","image_urls":["https://domain.com/ref.jpg"]}',
      "happywan_480p_25s": '/generate happywan_480p_25s {"prompt":"Kamera mengikuti subjek","image_url":"https://domain.com/ref.jpg"}',
      "sd26_720p_30s": '/generate sd26_720p_30s {"prompt":"Pemandangan kota futuristik","mode":"t2v"}',
            "upscale_video": '/generate upscale_video {"video_url":"https://domain.com/video.mp4","scale":"2x","fps":"60"}'
    };
    return renderMenu(chatId, messageId, "✅ <b>" + model.label.replace(/[&<>]/g, "") + "</b>" +
      "\nHarga: <b>" + "Rp" + model.price.toLocaleString("id-ID") + "</b>\n\n📥 <b>INPUT</b>\n" + inputs +
      "\n\n📤 <b>OUTPUT</b>\n" + (outputLines || "• Mengikuti spesifikasi model.") +
      "\n\n<b>CONTOH PERINTAH</b>\n<code>" + (examples[model.id] || "") + "</code>" +
      "\n\nKirim perintah /generate beserta JSON input. Pastikan tautan gambar/video dapat diakses. Lampiran Telegram langsung belum didukung pada mode ini.", {
        inline_keyboard: [[{ text: "⬅️ PILIH MODEL LAIN", callback_data: "menu_generate" }],
          [{ text: "🏠 MENU UTAMA", callback_data: "menu" }]]
      });
  } catch { return send(chatId, "❌ Tidak bisa memeriksa model saat ini.", menuKeyboard); }
}

function customerSafeError(value: unknown) {
  const raw = String(value || "").toLowerCase();
  if (/insufficient_balance|saldo.{0,30}(tidak cukup|kurang)/i.test(raw)) return "Saldo kamu tidak cukup untuk model ini.";
  if (/prompt.{0,30}(terlalu panjang|maksimal)/i.test(raw)) return "Prompt terlalu panjang. Periksa batas karakter model yang dipilih.";
  if (/prompt wajib|input wajib|input harus|format json|json input|media telegram tidak valid/i.test(raw)) return "Input belum sesuai. Periksa kembali prompt, format, dan media yang kamu kirim.";
  if (/model.{0,80}(maintenance|disabled|inactive|offline|unavailable|nonaktif|tidak aktif|tidak ditemukan)/i.test(raw) ||
      /(maintenance|disabled|inactive|offline|unavailable|nonaktif).{0,80}model/i.test(raw)) return "Model yang dipilih sedang tidak tersedia. Silakan pilih model lain atau coba lagi nanti.";
  if (/akun belum aktif|akun tidak ditemukan/i.test(raw)) return "Akun belum aktif. Hubungi admin BOT RENNN.";
  if (/permintaan generate tidak valid/i.test(raw)) return "Permintaan tidak valid. Silakan buka menu Generate dan coba kembali.";
  return "Layanan AI sedang mengalami kendala. Saldo yang terpotong akan dikembalikan otomatis jika proses generate gagal.";
}
function publicModelLabel(value: unknown, fallback = "Model Video") {
  // Provider brands are internal routing details and must never appear in customer model names.
  const label = String(value || "").replace(/pos\s*bot|nijiage|\bsml\b|\bprovider\b/ig, "").replace(/\s{2,}/g, " ").replace(/^[\s·|—-]+|[\s·|—-]+$/g, "").trim();
  return label || fallback;
}
const POSBOT_BASE = "https://api.posbot.web.id/api/v1";
async function posbot(path: string, init: RequestInit = {}) {
  const key = process.env.POSBOT_API_KEY;
  if (!key) throw new Error("POSBOT_API_KEY tidak ditemukan di Environment Variables Kosting.");
  const response = await fetch(POSBOT_BASE + path, { ...init, headers: {
    "Authorization": "Bearer " + key, "Content-Type": "application/json", ...(init.headers ?? {})
  }});
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.ok === false) throw new Error(body?.error || body?.message || ("PosBot HTTP " + response.status));
  return body;
}
async function isTelegramAdmin(telegramId: number) {
  // The verified BOT RENNN owner Telegram ID is the source of truth.
  // Do not let a missing/unsynced whitelist row lock the owner out of admin access.
  return telegramId === 1732799825;
}
async function adminBalance(chatId: number) {
  try {
    const data = await posbot("/balance");
    const safeData = JSON.stringify(data, null, 2)
      .replace(/pos\s*bot/ig, "layanan AI")
      .replace(/provider/ig, "layanan AI")
      .replace(/https?:\/\/[^\s"'<>]+/ig, "[tautan disembunyikan]")
      .replace(/[&<>]/g, "");
    return send(chatId, "💳 <b>SALDO LAYANAN AI</b>\n<pre>" + safeData.slice(0, 2200) + "</pre>", adminKeyboard);
  } catch (e) { return send(chatId, "❌ Gagal membaca saldo layanan: " + customerSafeError(e), adminKeyboard); }
}
async function adminCustomers(chatId: number) {
  const { data, error } = await getDb().from("telegram_accounts")
    .select("telegram_user_id,telegram_username,user_id,linked_at")
    .order("linked_at", { ascending: false }).limit(12);
  if (error) return send(chatId, "❌ Data pelanggan gagal dimuat.", adminKeyboard);
  const ids = (data ?? []).map((x: any) => x.user_id);
  const [profiles, wallets] = await Promise.all([
    ids.length ? getDb().from("profiles").select("id,display_name,status,role").in("id", ids) : Promise.resolve({data:[],error:null}),
    ids.length ? getDb().from("wallets").select("user_id,balance").in("user_id", ids) : Promise.resolve({data:[],error:null})
  ]);
  if (profiles.error || wallets.error) return send(chatId, "❌ Detail pelanggan gagal dimuat.", adminKeyboard);
  const pm = new Map((profiles.data ?? []).map((x: any) => [x.id,x]));
  const wm = new Map((wallets.data ?? []).map((x: any) => [x.user_id,x.balance]));
  const lines = (data ?? []).map((x: any,i: number) => {
    const p: any = pm.get(x.user_id);
    return `${i+1}. @${String(x.telegram_username || "-").replace(/[&<>]/g,"")} — ${x.telegram_user_id}\\n   ${p?.status ?? "?"} | Saldo Rp${Number(wm.get(x.user_id) ?? 0).toLocaleString("id-ID")}`;
  });
  return send(chatId, "👥 <b>PELANGGAN TERBARU</b>\\n\\n" + (lines.join("\\n\\n") || "Belum ada pelanggan.") + "\\n\\nPengubahan saldo dan status dilakukan dari panel web admin.", adminKeyboard);
}
async function adminTopups(chatId: number) {
  const { data, error } = await getDb().from("topup_requests")
    .select("id,user_id,amount_idr,payment_reference,status,created_at")
    .eq("status","pending").order("created_at",{ascending:false}).limit(10);
  if (error) return send(chatId, "❌ Top up pending gagal dimuat.", adminKeyboard);
  const ids = (data ?? []).map((x: any)=>x.user_id);
  const links = ids.length ? await getDb().from("telegram_accounts").select("user_id,telegram_username,telegram_user_id").in("user_id",ids) : {data:[],error:null};
  if (links.error) return send(chatId, "❌ Data akun top up gagal dimuat.", adminKeyboard);
  const lm = new Map((links.data ?? []).map((x: any)=>[x.user_id,x]));
  const lines = (data ?? []).map((x: any,i: number)=>{
    const a: any=lm.get(x.user_id);
    return `${i+1}. Rp${Number(x.amount_idr).toLocaleString("id-ID")} — @${String(a?.telegram_username || "-").replace(/[&<>]/g,"")}\\n   Ref: ${String(x.payment_reference || "-").replace(/[&<>]/g,"")}\\n   <code>${x.id}</code>`;
  });
  return send(chatId,"💳 <b>TOP UP MENUNGGU VERIFIKASI</b>\\n\\n"+(lines.join("\\n\\n") || "Tidak ada top up pending.")+"\\n\\nVerifikasi dan penambahan saldo dilakukan melalui panel web agar ledger tetap tercatat.",adminKeyboard);
}
async function adminModels(chatId: number) {
  const {data,error}=await getDb().from("generation_pricing").select("model,label,credits_per_generation,enabled").order("label");
  if(error) return send(chatId,"❌ Model dan harga gagal dimuat.",adminKeyboard);
  const lines=(data ?? []).map((x:any)=>`${x.enabled ? "🟢":"⚪"} ${String(x.label || x.model).replace(/[&<>]/g,"")} — Rp${Number(x.credits_per_generation).toLocaleString("id-ID")}`);
  return send(chatId,"🎬 <b>MODEL & HARGA PELANGGAN</b>\\n\\n"+(lines.join("\\n") || "Belum ada model.")+"\\n\\nPengaturan harga dan status model dilakukan melalui panel web admin.",adminKeyboard);
}
async function adminStats(chatId: number) {
  const [u,t,j,c]=await Promise.all([
    getDb().from("telegram_accounts").select("id",{count:"exact",head:true}),
    getDb().from("topup_requests").select("id",{count:"exact",head:true}).eq("status","pending"),
    getDb().from("generation_jobs").select("id",{count:"exact",head:true}),
    getDb().from("generation_jobs").select("id",{count:"exact",head:true}).eq("status","completed")
  ]);
  if(u.error||t.error||j.error||c.error) return send(chatId,"❌ Ringkasan gagal dimuat.",adminKeyboard);
  return send(chatId,"📊 <b>RINGKASAN BOT RENNN</b>\\n\\nPelanggan: <b>"+(u.count ?? 0)+"</b>\\nTop up pending: <b>"+(t.count ?? 0)+"</b>\\nTotal job: <b>"+(j.count ?? 0)+"</b>\\nJob selesai: <b>"+(c.count ?? 0)+"</b>",adminKeyboard);
}
async function isMember(telegramId: number) {
  const { data: link } = await getDb().from("telegram_accounts").select("user_id").eq("telegram_user_id", telegramId).maybeSingle();
  if (link?.user_id) {
    const { data: profile } = await getDb().from("profiles").select("role,status").eq("id", link.user_id).maybeSingle();
    if (profile?.role === "admin" && profile.status === "active") return true;
  }
  const member = await telegram("getChatMember", { chat_id: GROUP, user_id: telegramId });
  return ["creator", "administrator", "member"].includes(member.status) ||
    (member.status === "restricted" && member.is_member === true);
}
async function showJoin(chatId: number) {
  await send(chatId, "👋 Selamat datang di <b>BOT RENNN</b>!\n\nUntuk mengaktifkan dan menggunakan bot, kamu wajib bergabung ke grup komunitas terlebih dahulu.", {
    inline_keyboard: [
      [{ text: "📢 GABUNG GRUP", url: GROUP_URL }],
      [{ text: "✅ CEK KEANGGOTAAN", callback_data: "check_membership" }]
    ]
  });
}
async function getAccount(from: any) {
  const tid = Number(from.id);
  const { data: link } = await getDb().from("telegram_accounts").select("user_id,telegram_username").eq("telegram_user_id", tid).maybeSingle();
  if (!link) return null;
  // Sync Telegram profile details on every interaction, including accounts created before name tracking existed.
  const nameUpdate: Record<string, unknown> = { telegram_username: from.username ?? null };
  if (typeof from.first_name === "string" && from.first_name.trim()) nameUpdate.telegram_first_name = from.first_name.trim();
  if (typeof from.last_name === "string" && from.last_name.trim()) nameUpdate.telegram_last_name = from.last_name.trim();
  const { error: nameSyncError } = await getDb().from("telegram_accounts").update(nameUpdate).eq("telegram_user_id", tid);
  if (nameSyncError) console.error("telegram profile sync failed", nameSyncError);
  const { data: profile } = await getDb().from("profiles").select("display_name,status,role").eq("id", link.user_id).maybeSingle();
  if (!profile || profile.status !== "active" || !["user", "admin"].includes(profile.role)) return { blocked: true };
  // The Telegram owner is an admin through the explicit whitelist. Keep that
  // privilege effective even if the linked profile was originally created as a normal user.
  const telegramAdmin = await isTelegramAdmin(tid);
  const effectiveRole = telegramAdmin ? "admin" : profile.role;
  const { data: wallet } = await getDb().from("wallets").select("balance").eq("user_id", link.user_id).maybeSingle();
  return { userId: link.user_id, username: link.telegram_username, profile, role: effectiveRole, balance: Number(wallet?.balance ?? 0) };
}
async function activateUser(from: any) {
  const tid = Number(from.id);
  const { data: existing } = await getDb().from("telegram_accounts").select("user_id").eq("telegram_user_id", tid).maybeSingle();
  let userId = existing?.user_id;
  if (!userId) {
    const email = `tg_${tid}@telegram.bot-rennn.invalid`;
    const password = `${crypto.randomUUID()}A9!`;
    const { data, error } = await getDb().auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { source: "telegram", telegram_user_id: tid, telegram_username: from.username ?? null }
    });
    if (error) throw error;
    userId = data.user.id;
    const { error: linkError } = await getDb().from("telegram_accounts").insert({
      user_id: userId, telegram_user_id: tid, telegram_username: from.username ?? null,
      telegram_first_name: from.first_name ?? null, telegram_last_name: from.last_name ?? null
    });
    if (linkError) throw linkError;
  } else {
    await getDb().from("telegram_accounts").update({
      telegram_username: from.username ?? null,
      ...(from.first_name ? { telegram_first_name: from.first_name } : {}),
      ...(from.last_name ? { telegram_last_name: from.last_name } : {})
    }).eq("telegram_user_id", tid);
  }
  await getDb().from("telegram_group_memberships").upsert({
    telegram_user_id: tid, telegram_username: from.username ?? null, is_member: true,
    checked_at: new Date().toISOString(), updated_at: new Date().toISOString()
  });
  if (userId) await applyPendingReferral(tid, userId);
  const account = await getAccount(from);
  return account;
}
async function requireMember(chatId: number, from: any) {
  let joined = false;
  try { joined = await isMember(Number(from.id)); } catch { joined = false; }
  if (!joined) {
    await getDb().from("telegram_group_memberships").upsert({
      telegram_user_id: Number(from.id), telegram_username: from.username ?? null, is_member: false,
      checked_at: new Date().toISOString(), updated_at: new Date().toISOString()
    });
    await showJoin(chatId);
    return false;
  }
  const { data: link } = await getDb().from("telegram_accounts").select("user_id").eq("telegram_user_id", Number(from.id)).maybeSingle();
  if (!link) {
    const account = await activateUser(from);
    if (account?.blocked) { await send(chatId, "⛔ Akun kamu sedang dinonaktifkan. Hubungi admin jika merasa ini keliru."); return false; }
    await send(chatId, `✅ <b>Akun BOT RENNN aktif!</b>\n\nSaldo kamu: <b>Rp${Number(account?.balance ?? 0).toLocaleString("id-ID")}</b>\nPilih menu di bawah untuk mulai.`, menuKeyboard);
    return false;
  }
  return true;
}
async function showMenu(chatId: number, from: any, messageId?: number) {
  const acc = await getAccount(from);
  if (acc?.blocked) return send(chatId, "⛔ Akun kamu sedang dinonaktifkan. Hubungi admin jika merasa ini keliru.");
  if (!acc) return showJoin(chatId);
  await renderMenu(chatId, messageId, `🤖 <b>BOT RENNN — MENU UTAMA</b>\nSaldo: <b>Rp${acc.balance.toLocaleString("id-ID")}</b>\n\nPilih layanan yang kamu butuhkan:`, menuKeyboard);
}
async function requireVideoCredit(chatId: number, from: any, messageId?: number) {
  const account = await getAccount(from);
  if (!account || account.blocked) return false;
  if (account.role === "admin" || account.balance > 0) return true;
  const text = "🔒 <b>GENERATE VIDEO TERKUNCI</b>\n\nKamu perlu melakukan top-up terlebih dahulu sebelum membuka menu video. Setelah saldo masuk, menu Generate Video akan terbuka otomatis.";
  const keyboard = { inline_keyboard: [
    [{ text: "➕ TOP UP SEKARANG", callback_data: "menu_topup" }],
    [{ text: "⬅️ KEMBALI KE MENU", callback_data: "menu" }]
  ] };
  await renderMenu(chatId, messageId, text, keyboard);
  return false;
}
function buildGeneratorIntro(modelLabel:string,price:number,description:string,startCallback:string,backCallback:string){
  const safeLabel=modelLabel.replace(/[&<>]/g,"");
  return {
    text:"🎬 <b>"+safeLabel+"</b>\nHarga: <b>Rp"+price.toLocaleString("id-ID")+"</b>\n\n"+description,
    keyboard:{inline_keyboard:[[{text:"▶️ Mulai",callback_data:startCallback},{text:"⬅️ Kembali",callback_data:backCallback}]]}
  };
}
function renderGeneratorIntro(chatId:number,messageId:number|undefined,modelLabel:string,price:number,description:string,startCallback:string,backCallback:string){
  const intro=buildGeneratorIntro(modelLabel,price,description,startCallback,backCallback);
  return renderMenu(chatId,messageId,intro.text,intro.keyboard);
}
async function handleAction(chatId: number, from: any, action: string, messageId?: number) {
  const acc = await getAccount(from);
  if (!acc) return showJoin(chatId);
  if (acc.blocked) return send(chatId, "⛔ Akun kamu sedang dinonaktifkan. Hubungi admin.");
  if (action === "menu_history" || action === "menu_download") return send(chatId, "🚫 Fitur Riwayat Video dan Download Video sudah dinonaktifkan.");
  if ((action === "menu_generate" || action.startsWith("modelpick_")) && !(await requireVideoCredit(chatId, from, messageId))) return;
  if (action.startsWith("admin_")) {
    if (!(await isTelegramAdmin(Number(from.id)))) return send(chatId, "⛔ Akses admin ditolak.", menuKeyboard);
    if (action === "admin_customers") return adminCustomers(chatId);
    if (action === "admin_topups") return adminTopups(chatId);
    if (action === "admin_models") return adminModels(chatId);
    if (action === "admin_stats") return adminStats(chatId);
    if (action === "admin_provider_balance") return adminBalance(chatId);
    if (action === "admin_account") return send(chatId, "👤 <b>AKUN ADMIN</b>\nTelegram ID: <code>" + from.id + "</code>\nUsername: @" + String(from.username ?? "-").replace(/[&<>]/g, "") + "\nStatus: Aktif\nMode: Admin", adminKeyboard);
    if (action === "admin_customer_mode") return showMenu(chatId, from, messageId);
  }
  if (action.startsWith("modelpick_")) {
    const modelId=decodeURIComponent(action.slice("modelpick_".length));
    const models=await getPricedVideoCatalog();
    const m=models.find(x=>x.id===modelId);
    if(!m)return send(chatId,"Model tidak aktif.",menuKeyboard);
    if(m.provider==="nijiage")return wzStart(chatId,from,modelId);
    const req:Record<string,string>={
      "motion_control_std":"Input: 1 foto karakter + 1 video gerakan (maks. 30 detik). Tidak perlu prompt.",
      "upscale_video":"Input: 1 video (maks. 30 detik). Pilih upscale 2x/4x dan FPS 60/30.",
      "happywan_480p_25s":"Input: 1–10 gambar referensi + prompt gerakan. Pilih rasio 9:16 atau 16:9. Durasi tetap 25 detik.",
      "kling4_ref_720p_15s":"Input: 1–10 gambar, 0–5 video referensi opsional, lalu prompt. Gunakan @Image1 dan @Video1 dalam prompt.",
      "wan3_ref_720p_30s":"Input: 1–9 gambar dan/atau 1–5 video referensi, lalu prompt. Durasi output + total video referensi maksimal 30 detik.",
      "sd26_720p_30s":"Pilih mode teks/gambar/referensi. Untuk mode gambar/referensi, kirim hingga 10 gambar lalu prompt. Wajah orang asli ditolak filter."
    };
    const desc=req[modelId]||"Input: 1–50 gambar referensi + prompt. Rasio mengikuti media referensi.";
    return renderGeneratorIntro(chatId,messageId,m.label,m.price,desc,"wz_start_"+modelId,"menu_generate");
  }
  if (action === "topup_qris") {
    return renderMenu(chatId, messageId,
      "⚡ <b>TOP UP OTOMATIS VIA QRIS</b>\n\nPilih nominal kredit yang ingin kamu terima. Total pembayaran akan ditampilkan setelah QRIS dibuat.",
      { inline_keyboard: [
        [{ text: "Rp10.000", callback_data: "topup_amount_10000" }, { text: "Rp25.000", callback_data: "topup_amount_25000" }],
        [{ text: "Rp50.000", callback_data: "topup_amount_50000" }, { text: "Rp100.000", callback_data: "topup_amount_100000" }],
        [{ text: "Rp200.000", callback_data: "topup_amount_200000" }, { text: "Rp500.000", callback_data: "topup_amount_500000" }],
        [{ text: "⬅️ Kembali", callback_data: "menu_topup" }]
      ]});
  }
  if (action === "topup_admin") {
    return renderMenu(chatId, messageId,
      "📞 <b>TOP UP MELALUI ADMIN</b>\n\nUntuk top-up secara manual, silakan hubungi admin BOT RENNN. Admin akan membantu pembayaran dan menambahkan kredit setelah pembayaran dikonfirmasi.\n\nAdmin: <b>@Renovt</b>",
      { inline_keyboard: [[{ text: "💬 HUBUNGI ADMIN @Renovt", url: "https://t.me/Renovt" }], [{ text: "⬅️ Kembali", callback_data: "menu_topup" }]]});
  }
  if (action.startsWith("topup_amount_")) {
    const amount = Number(action.slice("topup_amount_".length));
    return createTopup(chatId, from, [String(amount)]);
  }
  if (action.startsWith("topup_check_")) {
    const topupId = action.slice("topup_check_".length);
    const { data: row, error: rowError } = await getDb().from("topup_requests")
      .select("payment_reference,status,amount_idr")
      .eq("id", topupId).eq("user_id", acc.userId).maybeSingle();
    if (rowError || !row) return send(chatId, "Transaksi top up tidak ditemukan.", menuKeyboard);
    if (row.status === "approved") return send(chatId, "✅ Pembayaran sudah diterima dan saldo telah ditambahkan.", menuKeyboard);

    const key = process.env.CASAKU_LICENSE_KEY || "";
    if (!key) return send(chatId, "❌ Pemeriksaan pembayaran belum dikonfigurasi. Hubungi admin.", menuKeyboard);
    let check: Response;
    try {
      check = await fetch("https://api.casaku.id/api/generate/check-status", {
        method: "POST",
        headers: { "content-type": "application/json", "x-license-key": key },
        body: JSON.stringify({ transactionId: row.payment_reference }),
        signal: AbortSignal.timeout(10000)
      });
    } catch (e) {
      console.error("Casaku status request failed", String(e));
      return send(chatId, "⚠️ Belum bisa menghubungi Casaku. Coba cek kembali beberapa saat lagi.", menuKeyboard);
    }
    const statusBody = await check.json().catch(() => ({}));
    if (!check.ok || statusBody?.success === false || Number(statusBody?.status || 200) >= 400) {
      console.error("Casaku status check rejected", check.status, JSON.stringify(statusBody).slice(0, 500));
      return send(chatId, "⚠️ Status pembayaran belum bisa diperiksa. Coba lagi nanti.", menuKeyboard);
    }

    const paymentData = statusBody?.data?.transaction || statusBody?.data || statusBody?.result || statusBody;
    const state = String(paymentData?.status || statusBody?.statusText || "").toLowerCase();
    if (state === "paid") {
      const reportedAmount = Number(paymentData?.amount ?? paymentData?.totalAmount ?? paymentData?.total_amount ?? row.amount_idr);
      if (Number.isSafeInteger(reportedAmount) && reportedAmount !== Number(row.amount_idr)) {
        console.error("Casaku paid amount mismatch", row.payment_reference, reportedAmount, row.amount_idr);
        return send(chatId, "⚠️ Nominal pembayaran tidak cocok dengan tagihan. Saldo belum ditambahkan; hubungi admin.", menuKeyboard);
      }
      const paidAtValue = paymentData?.paidAt || paymentData?.paid_at;
      const paidAt = paidAtValue && !Number.isNaN(Date.parse(paidAtValue))
        ? new Date(paidAtValue).toISOString() : new Date().toISOString();
      const { data: confirmed, error: confirmError } = await getDb().rpc("casaku_confirm_topup", {
        p_transaction_id: row.payment_reference,
        p_paid_amount: Number(row.amount_idr),
        p_paid_at: paidAt
      });
      if (confirmError) {
        console.error("Casaku topup confirmation failed", confirmError.message);
        return send(chatId, "⚠️ Pembayaran terdeteksi lunas, tetapi saldo belum berhasil disinkronkan. Coba cek lagi atau hubungi admin.", menuKeyboard);
      }
      if (confirmed?.already_processed) return send(chatId, "✅ Pembayaran sudah pernah diproses. Saldo tidak ditambahkan dua kali.", menuKeyboard);
      if (confirmed?.ok) {
        return send(chatId,
          "✅ <b>PEMBAYARAN BERHASIL</b>\n\nSaldo bertambah: <b>Rp" + Number(confirmed.credited || 0).toLocaleString("id-ID") +
          "</b>\nSaldo sekarang: <b>Rp" + Number(confirmed.balance_after || 0).toLocaleString("id-ID") +
          "</b>\n\nTerima kasih sudah menggunakan BOT RENNN.",
          menuKeyboard);
      }
      return send(chatId, "⚠️ Pembayaran terdeteksi, tetapi hasil konfirmasi belum jelas. Hubungi admin sebelum mencoba lagi.", menuKeyboard);
    }
    if (state === "expired" || state === "cancel") {
      return send(chatId, "⌛ QRIS sudah " + state + ". Buat transaksi baru dari menu Top Up.", menuKeyboard);
    }
    return send(chatId, "🕒 Pembayaran masih menunggu. Total: Rp" + Number(row.amount_idr).toLocaleString("id-ID") +
      ". Setelah membayar, tekan tombol <b>Cek status</b> untuk memeriksa pembayaran.", menuKeyboard);
  }
  switch (action) {
    case "menu":
      return showMenu(chatId, from, messageId);
    case "menu_balance":
      return renderMenu(chatId, messageId, `💰 <b>SALDO RUPIAH</b>\nSaldo kamu saat ini: <b>Rp${acc.balance.toLocaleString("id-ID")}</b>`, menuKeyboard);
    case "menu_generate":
      return showCombinedVideoCategories(chatId, messageId);
    case "menu_topup":
      return renderMenu(chatId, messageId, "💳 <b>TOP UP SALDO BOT RENNN</b>\n\nPilih metode top-up yang kamu inginkan:", {inline_keyboard:[
        [{text:"⚡ TOP UP OTOMATIS (QRIS)",callback_data:"topup_qris"}],
        [{text:"📞 TOP UP MELALUI ADMIN",callback_data:"topup_admin"}],
        [{text:"⬅️ Kembali",callback_data:"menu"}]
      ]});
    case "affiliate_open":
    case "affiliate_link":
    case "affiliate_referrals":
    case "affiliate_commissions":
    case "affiliate_payout":
      return handleAffiliateAction(chatId, from, action, messageId);
    case "menu_history": {
      const { data: jobs } = await getDb().from("generation_jobs").select("id,status,model,credits_charged,result_url,created_at").eq("user_id", acc.userId).order("created_at", { ascending: false }).limit(8);
      if (!jobs?.length) return send(chatId, "📜 <b>RIWAYAT VIDEO</b>\n\nBelum ada riwayat pembuatan video.", menuKeyboard);
      const lines = jobs.map((j: any, i: number) => `${i+1}. <b>${String(j.status).toUpperCase()}</b> — ${j.model ?? "Model belum ditentukan"}\n   Biaya: Rp${Number(j.credits_charged ?? 0).toLocaleString("id-ID")} | ${new Date(j.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}${j.result_url ? `\n   <a href="${j.result_url}">Lihat hasil</a>` : ""}`);
      return renderMenu(chatId, messageId, "📜 <b>RIWAYAT VIDEO TERAKHIR</b>\n\n" + lines.join("\n\n"), menuKeyboard);
    }
    case "menu_download": {
      const { data: jobs } = await getDb().from("generation_jobs").select("id,result_url,created_at").eq("user_id", acc.userId).eq("status", "completed").not("result_url", "is", null).order("created_at", { ascending: false }).limit(5);
      if (!jobs?.length) return send(chatId, "📥 Belum ada video selesai yang bisa diunduh.", menuKeyboard);
      return renderMenu(chatId, messageId, "📥 <b>HASIL VIDEO TERSEDIA</b>\n\n" + jobs.map((j: any, i: number) => `${i+1}. <a href="${j.result_url}">Buka / unduh video</a>`).join("\n"), menuKeyboard);
    }
    case "menu_account":
      return renderMenu(chatId, messageId, `👤 <b>AKUN SAYA</b>\nID Telegram: <code>${from.id}</code>\nUsername: @${from.username ?? "-"}\nStatus: Aktif\nSaldo: <b>Rp${acc.balance.toLocaleString("id-ID")}</b>`, menuKeyboard);
    case "menu_help":
      return renderMenu(chatId, messageId, "❓ <b>BANTUAN BOT RENNN</b>\n\n/start — Aktivasi / buka bot\n/menu — Tampilkan menu utama\n/generate — Pilih kategori dan model video\n/saldo — Cek saldo kredit\n/topup — Buka pilihan top up (opsional: /topup 50000)\n/akun — Informasi akun Telegram\n/bantuan atau /help — Panduan bot\n\nPerintah admin tidak ditampilkan kepada pelanggan. Pilih model melalui menu agar input dan harga mengikuti pengaturan admin. Jangan pernah berikan password, OTP, atau PIN kepada siapa pun.", menuKeyboard);
  }
}

async function savePendingReferral(telegramUserId: number, rawCode: string) {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(code)) return;
  const { data: existing } = await getDb().from("telegram_accounts").select("user_id")
    .eq("telegram_user_id", telegramUserId).maybeSingle();
  if (existing?.user_id) return;
  const [{ data: referrer }, { data: settings }] = await Promise.all([
    getDb().from("affiliate_accounts").select("user_id").eq("referral_code", code).eq("status", "active").maybeSingle(),
    getDb().from("affiliate_settings").select("enabled").eq("key", "program").maybeSingle()
  ]);
  if (!referrer || settings?.enabled === false) return;
  const { error } = await getDb().from("affiliate_pending_referrals").upsert({
    telegram_user_id: telegramUserId, referral_code: code,
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  }, { onConflict: "telegram_user_id" });
  if (error) console.error("affiliate pending referral save failed", error.message);
}

async function applyPendingReferral(telegramUserId: number, referredUserId: string) {
  const { data: pending, error } = await getDb().from("affiliate_pending_referrals")
    .select("referral_code,expires_at").eq("telegram_user_id", telegramUserId).maybeSingle();
  if (error) { console.error("affiliate pending referral lookup failed", error.message); return; }
  if (!pending) return;
  if (new Date(pending.expires_at).getTime() > Date.now()) {
    const { data, error: bindError } = await getDb().rpc("affiliate_bind_referral", {
      p_referred_user_id: referredUserId, p_referral_code: pending.referral_code
    });
    if (bindError) console.error("affiliate referral bind failed", bindError.message);
    else if (data?.ok) console.log("affiliate referral bound", { telegram_user_id: telegramUserId });
  }
  await getDb().from("affiliate_pending_referrals").delete().eq("telegram_user_id", telegramUserId);
}

async function getOrCreateAffiliate(userId: string) {
  let { data, error } = await getDb().from("affiliate_accounts")
    .select("user_id,referral_code,status,balance,total_earned,total_paid,created_at")
    .eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) {
    const created = await getDb().from("affiliate_accounts").insert({ user_id: userId });
    if (created.error && !String(created.error.code || "").includes("23505")) throw created.error;
    const fetched = await getDb().from("affiliate_accounts")
      .select("user_id,referral_code,status,balance,total_earned,total_paid,created_at")
      .eq("user_id", userId).single();
    if (fetched.error) throw fetched.error;
    data = fetched.data;
  }
  return data;
}

async function affiliateLink(code: string) {
  if (!botUsernameCache) {
    const me: any = await telegram("getMe", {});
    botUsernameCache = String(me?.username || "");
  }
  if (!botUsernameCache) throw new Error("Username bot Telegram belum tersedia.");
  return "https://t.me/" + botUsernameCache + "?start=ref_" + encodeURIComponent(code);
}

async function showAffiliatePage(chatId: number, from: any, messageId?: number) {
  const acc = await getAccount(from);
  if (!acc || acc.blocked) return send(chatId, "Akun belum aktif atau sedang dinonaktifkan.", menuKeyboard);
  try {
    const [affiliate, settings, referralCount] = await Promise.all([
      getOrCreateAffiliate(acc.userId),
      getDb().from("affiliate_settings").select("enabled,commission_percent,contact_username").eq("key", "program").maybeSingle(),
      getDb().from("affiliate_referrals").select("id", { count: "exact", head: true }).eq("referrer_user_id", acc.userId)
    ]);
    if (referralCount.error) throw referralCount.error;
    const active = settings.data?.enabled !== false;
    const percent = Number(settings.data?.commission_percent ?? 10);
    const contact = String(settings.data?.contact_username || "Renovt").replace(/^@/, "");
    const link = await affiliateLink(String(affiliate.referral_code));
    const text = "🎁 <b>AFFILIATE PERMANEN BOT RENNN</b>\n\n" +
      (active
        ? "🔥 <b>AJAK SEKALI, KOMISI TERUS MENGALIR!</b>\nDapatkan komisi <b>" + percent + "%</b> dari setiap top-up referral kamu yang berhasil. Referral terikat permanen selama program aktif.\n"
        : "⏸️ Program affiliate sedang dinonaktifkan sementara.\n") +
      "\n━━━━━━━━━━━━━━━━━━\n" +
      "👥 Total Referral: <b>" + Number(referralCount.count || 0).toLocaleString("id-ID") + "</b>\n" +
      "💰 Saldo Komisi: <b>Rp" + Number(affiliate.balance || 0).toLocaleString("id-ID") + "</b>\n" +
      "📈 Total Komisi Didapat: <b>Rp" + Number(affiliate.total_earned || 0).toLocaleString("id-ID") + "</b>\n" +
      "💸 Total Dicairkan: <b>Rp" + Number(affiliate.total_paid || 0).toLocaleString("id-ID") + "</b>\n\n" +
      "🔗 <b>LINK REFERRAL KAMU</b>\n<code>" + link + "</code>\n\n" +
      "♾️ Setiap referral yang terdaftar melalui link ini tetap terhubung dengan akunmu. Komisi otomatis masuk setelah top-up berhasil diverifikasi.\n\n" +
      "💸 Pencairan saldo dilakukan melalui admin @" + contact + ".";
    return renderMenu(chatId, messageId, text, { inline_keyboard: [
      [{ text: "📋 TAMPILKAN LINK REFERRAL", callback_data: "affiliate_link" }],
      [{ text: "👥 DAFTAR REFERRAL", callback_data: "affiliate_referrals" }],
      [{ text: "📊 RIWAYAT KOMISI", callback_data: "affiliate_commissions" }],
      [{ text: "💸 INFORMASI PENCAIRAN", callback_data: "affiliate_payout" }],
      [{ text: "📞 HUBUNGI ADMIN", url: "https://t.me/" + contact }],
      [{ text: "⬅️ MENU UTAMA", callback_data: "menu" }]
    ]});
  } catch (error) {
    console.error("affiliate page failed", error);
    return send(chatId, "❌ Halaman affiliate belum bisa dimuat. Coba lagi nanti.", menuKeyboard);
  }
}

async function handleAffiliateAction(chatId: number, from: any, action: string, messageId?: number) {
  const acc = await getAccount(from);
  if (!acc || acc.blocked) return send(chatId, "Akun belum aktif atau sedang dinonaktifkan.", menuKeyboard);
  const affiliate = await getOrCreateAffiliate(acc.userId);
  const settingsResult = await getDb().from("affiliate_settings")
    .select("enabled,commission_percent,contact_username").eq("key", "program").maybeSingle();
  const contact = String(settingsResult.data?.contact_username || "Renovt").replace(/^@/, "");
  if (action === "affiliate_open") return showAffiliatePage(chatId, from, messageId);
  if (action === "affiliate_link") {
    const link = await affiliateLink(String(affiliate.referral_code));
    return renderMenu(chatId, messageId,
      "🔗 <b>LINK REFERRAL PRIBADI</b>\n\n<code>" + link + "</code>\n\nSalin link di atas dan bagikan kepada teman. Referral baru hanya bisa terikat saat pertama kali mendaftar.",
      { inline_keyboard: [[{ text: "🔗 BUKA LINK", url: link }], [{ text: "⬅️ KEMBALI", callback_data: "affiliate_open" }]] });
  }
  if (action === "affiliate_referrals") {
    const { data: refs, error } = await getDb().from("affiliate_referrals")
      .select("referred_user_id,created_at").eq("referrer_user_id", acc.userId)
      .order("created_at", { ascending: false }).limit(30);
    if (error) throw error;
    const ids = (refs || []).map((x: any) => x.referred_user_id);
    const { data: accounts } = ids.length
      ? await getDb().from("telegram_accounts").select("user_id,telegram_username,telegram_first_name,telegram_last_name").in("user_id", ids)
      : { data: [] };
    const accountMap = new Map((accounts || []).map((x: any) => [x.user_id, x]));
    const lines = (refs || []).map((x: any, i: number) => {
      const a: any = accountMap.get(x.referred_user_id);
      const username = a?.telegram_username ? "@" + String(a.telegram_username).replace(/^@/, "") :
        [a?.telegram_first_name, a?.telegram_last_name].filter(Boolean).join(" ") || "Pelanggan";
      return (i + 1) + ". " + String(username).replace(/[&<>]/g, "") + "\n   Bergabung: " +
        new Date(x.created_at).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" });
    });
    return renderMenu(chatId, messageId,
      "👥 <b>DAFTAR REFERRAL</b>\n\n" + (lines.join("\n\n") || "Belum ada referral yang bergabung.") +
      "\n\nTotal ditampilkan: " + lines.length,
      { inline_keyboard: [[{ text: "⬅️ KEMBALI", callback_data: "affiliate_open" }]] });
  }
  if (action === "affiliate_commissions") {
    const { data: items, error } = await getDb().from("affiliate_commissions")
      .select("referred_user_id,topup_credits,commission_amount,status,created_at")
      .eq("affiliate_user_id", acc.userId).order("created_at", { ascending: false }).limit(20);
    if (error) throw error;
    const ids = [...new Set((items || []).map((x: any) => x.referred_user_id))];
    const { data: accounts } = ids.length
      ? await getDb().from("telegram_accounts").select("user_id,telegram_username").in("user_id", ids)
      : { data: [] };
    const accountMap = new Map((accounts || []).map((x: any) => [x.user_id, x]));
    const lines = (items || []).map((x: any, i: number) => {
      const a: any = accountMap.get(x.referred_user_id);
      const username = a?.telegram_username ? "@" + String(a.telegram_username).replace(/^@/, "") : "Referral";
      return (i + 1) + ". " + String(username).replace(/[&<>]/g, "") +
        "\n   Top-up: Rp" + Number(x.topup_credits).toLocaleString("id-ID") +
        "\n   Komisi: Rp" + Number(x.commission_amount).toLocaleString("id-ID") +
        "\n   Status: " + String(x.status).toUpperCase() +
        "\n   " + new Date(x.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
    });
    return renderMenu(chatId, messageId,
      "📊 <b>RIWAYAT KOMISI</b>\n\n" + (lines.join("\n\n") || "Belum ada komisi."),
      { inline_keyboard: [[{ text: "⬅️ KEMBALI", callback_data: "affiliate_open" }]] });
  }
  if (action === "affiliate_payout") {
    return renderMenu(chatId, messageId,
      "💸 <b>PENCAIRAN KOMISI</b>\n\nSaldo tersedia: <b>Rp" + Number(affiliate.balance || 0).toLocaleString("id-ID") +
      "</b>\n\nKomisi masuk otomatis setiap referral berhasil top-up. Untuk mencairkan saldo, hubungi admin @" + contact + ".",
      { inline_keyboard: [[{ text: "📞 HUBUNGI ADMIN", url: "https://t.me/" + contact }], [{ text: "⬅️ KEMBALI", callback_data: "affiliate_open" }]] });
  }
  return showAffiliatePage(chatId, from, messageId);
}

async function createGeneration(chatId: number, from: any, raw: string[]) {
  const acc = await getAccount(from);
  if (!acc || acc.blocked) return send(chatId, "Akun belum aktif atau sedang dinonaktifkan. Gunakan /start.");
  if (!raw.length) return send(chatId, "Format: <code>/generate MODEL_ID JSON_INPUT</code>\nPilih model dari menu untuk melihat contoh lengkap.");
  const modelId = raw[0];
  const jsonText = raw.slice(1).join(" ").trim();
  if (!jsonText) return send(chatId, "Input JSON belum diisi. Buka model di menu untuk melihat contoh perintah.");
  let payload: any;
  try { payload = JSON.parse(jsonText); }
  catch { return send(chatId, "Format JSON tidak valid. Gunakan tanda kutip ganda. Contoh: <code>/generate upscale_video {&quot;video_url&quot;:&quot;https://domain.com/video.mp4&quot;}</code>"); }
  try {
    const response = await fetch(BOT_RENNN_PUBLIC_URL + "/api/internal/posbot-generator", {
      method: "POST",
      headers: { Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: acc.userId, chat_id: chatId, model: modelId, payload })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.ok === false) {
      return send(chatId, "❌ <b>Generate belum dapat dimulai</b>\n" + customerSafeError(result?.error || "Terjadi kesalahan.").replace(/[&<>]/g,"").slice(0,350), menuKeyboard);
    }
    return;
  } catch (error) {
    return send(chatId, "❌ Koneksi generator gagal: " + customerSafeError(error), menuKeyboard);
  }
}
async function createTopup(chatId: number, from: any, args: string[]) {
  const acc = await getAccount(from);
  if (!acc || acc.blocked) return send(chatId, "Akun belum aktif atau sedang dinonaktifkan. Gunakan /start.");
  const amount = Number(args[0]);
  if (!Number.isSafeInteger(amount) || amount < 5000 || amount > 10000000) {
    return send(chatId, "Nominal top up harus angka bulat Rp5.000–Rp10.000.000.\nContoh: <code>/topup 50000</code>", menuKeyboard);
  }
  const licenseKey = process.env.CASAKU_LICENSE_KEY;
  const qrId = process.env.CASAKU_QRIS_ID;
  const rawPackages = process.env.CASAKU_PACKAGE_IDS || "";
  if (!licenseKey || !qrId || !rawPackages) {
    console.error("Casaku secrets are incomplete");
    return send(chatId, "❌ Pembayaran QRIS belum dikonfigurasi. Hubungi admin BOT RENNN.", menuKeyboard);
  }
  let packageIds: string[] = [];
  try {
    const parsed = JSON.parse(rawPackages);
    packageIds = Array.isArray(parsed) ? parsed.map((x:any)=>String(x).trim()).filter(Boolean) : [];
  } catch { packageIds = rawPackages.split(",").map(x=>x.trim()).filter(Boolean); }
  if (!packageIds.length) return send(chatId, "❌ Konfigurasi aplikasi pembayaran belum valid.", menuKeyboard);

  const response = await fetch("https://api.casaku.id/api/generate/v2/qris", {
    method: "POST",
    headers: { "content-type": "application/json", "x-license-key": licenseKey },
    body: JSON.stringify({ paymentMethod:"qris", qr_id:qrId, amount, packageIds, useUniqueCode:true, expiredInMinutes:15, qrType:"dynamic", useQris:true, prefix:"RENNN" })
  });
  const body = await response.json().catch(()=>({}));
  if (!response.ok || body?.success === false || Number(body?.status || 200) >= 400) {
    console.error("Casaku QRIS generation failed", response.status, JSON.stringify(body).slice(0,600));
    return send(chatId, "❌ QRIS belum berhasil dibuat. Pastikan aplikasi listener Casaku aktif, lalu coba lagi.", menuKeyboard);
  }
  const d = body?.data ?? body?.result ?? body;
  const transactionId = String(d?.transactionId || d?.transaction_id || d?.id || "").trim();
  const totalAmount = Number(d?.totalAmount ?? d?.total_amount ?? d?.amount ?? amount);
  const qrString = String(d?.qr_string || d?.qrString || d?.qr_code || d?.qrCode || "").trim();
  const paymentUrl = String(d?.paymentUrl || d?.payment_url || d?.checkoutUrl || d?.url || "").trim();
  if (!transactionId || !Number.isSafeInteger(totalAmount) || totalAmount < amount) {
    console.error("Unexpected Casaku response", JSON.stringify(body).slice(0,900));
    return send(chatId, "❌ Respons QRIS belum lengkap. Jangan lakukan pembayaran dulu dan hubungi admin.", menuKeyboard);
  }

  const { data: topup, error } = await getDb().from("topup_requests").insert({
    user_id:acc.userId, amount_idr:totalAmount, credits_requested:amount,
    payment_method:"casaku_qris", payment_reference:transactionId, status:"pending"
  }).select("id").single();
  if (error) {
    console.error("Casaku topup insert failed", error);
    await fetch("https://api.casaku.id/api/generate/cancel-status", {
      method:"POST", headers:{"content-type":"application/json","x-license-key":licenseKey},
      body:JSON.stringify({transactionId})
    }).catch(()=>{});
    return send(chatId, "❌ Data pembayaran gagal disimpan. QRIS dibatalkan; coba lagi.", menuKeyboard);
  }

  const expiry = d?.expiredAt || d?.expired_at || d?.expiresAt || "";
  const expiryText = expiry && !Number.isNaN(Date.parse(expiry))
    ? new Date(expiry).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"}) : "15 menit sejak dibuat";
  const caption = "💳 <b>QRIS TOP UP BOT RENNN</b>\n\nNominal saldo: <b>Rp"+amount.toLocaleString("id-ID")+"</b>\nTotal pembayaran: <b>Rp"+totalAmount.toLocaleString("id-ID")+"</b>\nID transaksi: <code>"+transactionId.replace(/[&<>]/g,"")+"</code>\nBerlaku sampai: "+expiryText+"\n\nScan QRIS ini. Setelah pembayaran selesai, tekan tombol <b>Cek status</b> untuk memeriksa dan menyinkronkan saldo.";
  if (qrString) {
    const qrImage = "https://larabert-qrgen.hf.space/v1/create-qr-code?size=500x500&style=2&color=111111&data="+encodeURIComponent(qrString);
    const sent = await telegram("sendPhoto", { chat_id:chatId, photo:qrImage, caption, parse_mode:"HTML",
      reply_markup:{inline_keyboard:[[{text:"🔄 Cek status",callback_data:"topup_check_"+topup.id}],[{text:"🏠 Menu Utama",callback_data:"menu"}]]}
    });
    await trackBotMessage(chatId,sent);
  } else {
    const urlText = paymentUrl ? "\n\nHalaman pembayaran: "+paymentUrl : "";
    await send(chatId, caption+urlText+"\n\nQRIS tidak tersedia pada respons Casaku. Hubungi admin sebelum membayar.", menuKeyboard);
  }
}

const WIZ_BUCKET="telegram-generator-inputs";
async function wzCleanupMedia(state:any){const d=state?.data||{};const refs=[...(Array.isArray(d.image_urls)?d.image_urls:[]),...(Array.isArray(d.video_urls)?d.video_urls:[]),...(Array.isArray(d.audio_urls)?d.audio_urls:[]),d.image_url,d.video_url,d.first_frame_url,d.last_frame_url].filter((x:any)=>isSylnObject(x)&&String(x).startsWith("syln:references/"));for(const ref of new Set(refs)){await deleteSylnObject(String(ref).slice(5)).catch(error=>console.error("[WZ_MEDIA_CLEANUP]",String(error).slice(0,180)));}}
async function wzGet(uid:number){const {data,error}=await getDb().from("telegram_generator_sessions").select("*").eq("telegram_user_id",uid).maybeSingle();if(error)throw error;if(data&&new Date(data.expires_at).getTime()<Date.now()){await wzCleanupMedia(data.state);await getDb().from("telegram_generator_sessions").delete().eq("telegram_user_id",uid);return null;}return data;}
async function wzPut(uid:number,chat:number,userId:string,model:string,step:string,state:any){const {error}=await getDb().from("telegram_generator_sessions").upsert({telegram_user_id:uid,chat_id:chat,user_id:userId,model_id:model,step,state,updated_at:new Date().toISOString(),expires_at:new Date(Date.now()+7200000).toISOString()},{onConflict:"telegram_user_id"});if(error)throw error;}
async function wzDel(uid:number){await getDb().from("telegram_generator_sessions").delete().eq("telegram_user_id",uid);}
const wzEsc=(x:any)=>String(x??"").replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"} as any)[c]);
function wzNijiageOutput(s:any){return s?.state?.config?.output||{};}
function wzNijiageDurationOptions(s:any){const values=wzNijiageOutput(s).duration_options;return Array.isArray(values)?values.map(Number).filter((n:number)=>Number.isInteger(n)&&n>0):[];}
function wzNijiageDurationRange(s:any){const value=String(wzNijiageOutput(s).duration||"").trim();const match=value.match(/^(\d+)\s*[-–]\s*(\d+)\s*(?:s|sec(?:ond)?s?|detik)?$/i);if(match){const min=Number(match[1]),max=Number(match[2]);return Number.isInteger(min)&&Number.isInteger(max)&&min>0&&max>=min&&max-min<=120?{min,max}:null;}const minMatch=value.match(/(?:min(?:imum)?\s*)?(\d+)\s*(?:s|sec(?:ond)?s?|detik)\s*(?:ke atas|or more|\+)?$/i);return minMatch?{min:Number(minMatch[1]),max:Number(minMatch[1])}:null;}
function wzNijiageAspectRatios(s:any){const values=wzNijiageOutput(s).aspect_ratios;return Array.isArray(values)?values.map((x:any)=>String(x)).filter(Boolean):[];}
function wzAfterPrompt(s:any){if(String(s?.state?.provider||"")!=="nijiage")return s.model_id==="wan3_ref_720p_30s"?"duration":s.model_id==="happywan_480p_25s"?"ratio":"summary";if(wzNijiageDurationRange(s)||wzNijiageDurationOptions(s).length)return "duration";if(wzNijiageAspectRatios(s).length)return "ratio";return "summary";}
function wzPlan(id:string,provider:string,config:any){if(provider==="nijiage"){const plan:string[]=[];const output=config?.output||{};const hasDuration=wzNijiageDurationOptions({state:{config}}).length>0||!!wzNijiageDurationRange({state:{config}})||(Number.isFinite(Number(output.duration))&&Number(output.duration)>0&&String(output.duration)!=="provider_default");if(hasDuration)plan.push("duration");if(Array.isArray(output.aspect_ratios)&&output.aspect_ratios.length)plan.push("ratio");const mediaInputs=Array.isArray(config?.inputs)?config.inputs.filter((x:any)=>["image","video","audio"].includes(String(x.type))&&Number(x.max_items||0)>0):[];if(mediaInputs.length)plan.push("images");plan.push("prompt");return plan;}if(id==="motion_control_std")return ["character","motion"];if(id==="upscale_video")return ["video","scale","fps"];if(id==="happywan_480p_25s")return ["images","prompt","ratio"];if(id==="kling4_ref_720p_15s")return ["images","videos","prompt"];if(id==="wan3_ref_720p_30s")return ["wanmedia","prompt","duration"];if(id==="sd26_720p_30s")return ["mode"];return ["images","prompt"];}
function wzNijiageMediaText(s:any){const d=s.state?.data||{};const inputs=Array.isArray(s.state?.config?.inputs)?s.state.config.inputs.filter((x:any)=>["image","video","audio"].includes(String(x.type))&&Number(x.max_items||0)>0):[];const labels:any={image:"Foto",video:"Video",audio:"Audio"};const counts:any={image:(d.image_urls||[]).length,video:(d.video_urls||[]).length,audio:(d.audio_urls||[]).length};const lines=inputs.map((x:any)=>{const type=String(x.type);let max=Number(x.max_items||0);if(type==="image"&&s.state?.config?.image_limits_by_duration&&d.duration)max=Number(s.state.config.image_limits_by_duration[String(d.duration)]||max);const min=Math.max(Number(x.min_items||0),x.required===true?1:0);return "• "+labels[type]+": <b>"+counts[type]+"/"+(max||"—")+"</b>"+(min?" (minimal "+min+")":" (opsional)");});const frameDurations=s.state?.config?.frame_duration_options;const frames=s.state?.config?.supports_first_last_frames===true&&(!Array.isArray(frameDurations)||frameDurations.includes(Number(d.duration)));const notes=[];if(Number(s.state?.config?.max_video_audio_items||0)>0)notes.push("Gabungan video + audio maksimal "+s.state.config.max_video_audio_items+" file.");if(Number(s.state?.config?.max_total_media||0)>0)notes.push("Seluruh media maksimal "+s.state.config.max_total_media+" file.");if(frames)notes.push("Frame awal/akhir tersedia"+(Array.isArray(frameDurations)&&frameDurations.length?" untuk durasi "+frameDurations.join(", ")+" detik":"")+".");const selected=String(d.selected_media_kind||"");const selectedLabel=selected==="image"?"Foto":selected==="video"?"Video":selected==="audio"?"Audio":"Belum dipilih";return "📥 <b>MEDIA REFERENSI</b>\n"+lines.join("\n")+(notes.length?"\n\n"+notes.join("\n"):"")+"\n\nJenis input aktif: <b>"+selectedLabel+"</b>\nPilih tombol jenis media di bawah, lalu kirim file. Kamu bisa mengganti jenis kapan saja. Setelah semua referensi terkirim, tekan Selesai / Lanjut.";}
async function wzAdvanceNijiage(chat:number,from:any,s:any,current:string){const plan=Array.isArray(s.state?.plan)?s.state.plan:wzPlan(s.model_id,"nijiage",s.state?.config||{});const index=plan.indexOf(current);const next=index>=0?plan[index+1]:undefined;if(next)return wzNext(chat,from,s,next);return wzSummary(chat,from,{...s,step:"summary"});}
function wzText(s:any){const d=s.state.data;switch(s.step){case "character":return "📷 <b>FOTO KARAKTER</b>\nKirim 1 gambar (JPG/PNG/WEBP).";case "motion":return "🎞️ <b>VIDEO GERAKAN</b>\nKirim 1 video maksimal 30 detik.";case "video":return "🎞️ <b>VIDEO UPSCALE</b>\nKirim 1 video maksimal 30 detik.";case "images":if(s.state?.provider==="nijiage")return wzNijiageMediaText(s);{const inputs=s.state?.config?.inputs||[];const im=inputs.find((x:any)=>x.type==="image"),vi=inputs.find((x:any)=>x.type==="video"),au=inputs.find((x:any)=>x.type==="audio");const frameDurations=s.state?.config?.frame_duration_options;const frames=s.state?.config?.supports_first_last_frames&&(!Array.isArray(frameDurations)||frameDurations.includes(Number(d.duration)));const imageMax=s.model_id==="kling-v4.5-preview-line-t1080"?10:Number(s.state?.config?.image_limits_by_duration?.[String(d.duration)]||im?.max_items||0);return "📥 <b>MEDIA REFERENSI</b>\nFoto: <b>"+d.image_urls.length+"/"+(imageMax||"-")+"</b> · Video: <b>"+d.video_urls.length+"/"+(Number(vi?.max_items)||"-")+"</b> · Audio: <b>"+(d.audio_urls||[]).length+"/"+(Number(au?.max_items)||"-")+"</b>\nFrame awal: "+(d.first_frame_url?"tersimpan":"belum dipilih")+" · Frame akhir: "+(d.last_frame_url?"tersimpan":"belum dipilih")+"\n"+(frames?"Kirim foto, video, atau audio sesuai kebutuhan. Untuk frame awal/akhir, pilih tombol frame sebelum mengirim foto.":"Kirim foto, video, atau audio yang didukung model.")+"\nSetelah selesai, tekan Selesai / Lanjut."; }case "videos":return "🎞️ <b>VIDEO REFERENSI OPSIONAL</b>\nJumlah: "+d.video_urls.length+"/5\nKirim video atau tekan Lewati Video.";case "wanmedia":return "📷🎞️ <b>MEDIA REFERENSI WAN 3.0</b>\nGambar "+d.image_urls.length+"/9 · Video "+d.video_urls.length+"/5\nKirim minimal satu media, lalu tekan Selesai.";case "prompt":{const modelName=String(s.state?.label||s.model_id||"Model");const maxChars=Number(s.state?.prompt_max_chars||0);const manualMax=Math.min(4000,maxChars||4000);return "✍️ <b>TULIS PROMPT ADEGAN / GERAKAN</b>\n\n"+"Model: <b>"+wzEsc(modelName)+"</b>\n\n"+"Tulis apa yang ingin terlihat di video: subjek, aksi/gerakan, suasana, dan gerakan kamera. Tulis jelas dan berurutan.\n\n"+"📨 <b>CARA MENGIRIM</b>\n"+"• Ketik langsung di chat: maksimal <b>"+manualMax.toLocaleString("id-ID")+" karakter</b>.\n"+"• Prompt lebih panjang: kirim satu file <b>.txt UTF-8</b> (maksimal <b>1 MB</b>).\n\n"+"📏 <b>BATAS PROMPT</b>\n"+(maxChars?"Maksimal <b>"+maxChars.toLocaleString("id-ID")+" karakter</b> sesuai spesifikasi model.":"Batas karakter khusus model belum tercantum pada spesifikasi yang tersedia; validasi akhir mengikuti provider.")+"\n\n"+"Contoh: “Seorang karakter berjalan perlahan ke depan, kamera mengikuti dari samping, suasana sinematik, gerakan natural.”\n\n"+"Kirim teks atau file .txt sekarang."; }case "scale":return "Pilih resolusi upscale:";case "fps":return "Pilih FPS:";case "ratio":{const ratios=wzNijiageAspectRatios(s);return ratios.length?"Pilih rasio video yang didukung model ini:\n"+ratios.join(" · "):s.model_id==="sd26_720p_30s"?"Pilih rasio output Seedance 2.6:\n\n16:9 — Landscape\n9:16 — Portrait / Vertikal":"Pilih rasio video:";}case "mode":return "Pilih mode Seedance 2.6.\n⚠️ Wajah orang asli ditolak filter. Gunakan objek, produk, lanskap, atau karakter AI.";case "duration":{const range=wzNijiageDurationRange(s);return range?"Pilih durasi video: "+range.min+"–"+range.max+" detik.":"Pilih durasi output. Total durasi video referensi: "+(d.video_total||0)+" detik.";}default:return "Periksa ringkasan sebelum generate.";}}
const wzCancel={inline_keyboard:[[{text:"✖️ Batal",callback_data:"wz_cancel"},{text:"⬅️ Kembali",callback_data:"wz_back"}]]};
async function wzStart(chat:number,from:any,model:string){if(!(await requireVideoCredit(chat,from)))return;const a=await getAccount(from);if(!a||a.blocked)return send(chat,"Akun belum aktif.",menuKeyboard);const models=await getPricedVideoCatalog();const m=models.find(x=>x.id===model);if(!m)return send(chat,"Model tidak aktif.",menuKeyboard);const config={...(m.config||{})};const plan=wzPlan(model,m.provider,config);const requiredImage=Array.isArray(config.inputs)&&config.inputs.some((x:any)=>x.type==="image"&&(x.required===true||Number(x.min_items||0)>0));const state={data:{image_urls:[],video_urls:[],audio_urls:[]},provider:m.provider,config,plan,images_required:m.provider==="nijiage"?requiredImage:true,price:m.price,label:publicModelLabel(m.label),prompt_max_chars:m.config?.prompt_max_chars?Number(m.config.prompt_max_chars):(m.provider==="nijiage"?null:40000)};const previous=await wzGet(Number(from.id));if(previous)await wzCleanupMedia(previous.state);await smlDel(Number(from.id));if(m.provider==="nijiage"){await wzPut(Number(from.id),chat,a.userId,model,"intro",state);const output=config.output||{};const duration=Array.isArray(output.duration_options)?output.duration_options.join(", ")+" detik":String(output.duration||"Mengikuti model");const ratios=Array.isArray(output.aspect_ratios)&&output.aspect_ratios.length?output.aspect_ratios.join(", "):"Mengikuti model";const inputs=(config.inputs||[]).filter((x:any)=>["image","video","audio"].includes(String(x.type))&&Number(x.max_items||0)>0).map((x:any)=>{const name=x.type==="image"?"Foto":x.type==="video"?"Video":"Audio";return name+" maks. "+x.max_items+(x.required===true||Number(x.min_items||0)>0?" (wajib)":" (opsional)");});const max=Number(config.prompt_max_chars||0);const intro="🎬 <b>"+wzEsc(publicModelLabel(m.label))+"</b>\n\nHarga: <b>Rp"+m.price.toLocaleString("id-ID")+"</b>\nResolusi: <b>"+wzEsc(output.resolution||"Mengikuti model")+"</b>\nDurasi: <b>"+wzEsc(duration)+"</b>\nRasio: <b>"+wzEsc(ratios)+"</b>\n\n📥 <b>REFERENSI</b>\n"+(inputs.length?inputs.join("\n"):"Tidak memerlukan media referensi.")+"\n\n✍️ Batas prompt: <b>"+(max?max.toLocaleString("id-ID")+" karakter":"mengikuti batas model")+"</b>\n\nTekan Mulai untuk mengatur video langkah demi langkah.";return send(chat,intro,{inline_keyboard:[[{text:"▶️ MULAI",callback_data:"wz_nijiage_start"}],[{text:"⬅️ Kembali ke Model",callback_data:"wz_back"},{text:"✖️ Batal",callback_data:"wz_cancel"}]]});}const step=plan[0]||"prompt";await wzPut(Number(from.id),chat,a.userId,model,step,state);let kb:any=wzCancel;if(step==="mode")kb={inline_keyboard:[[{text:"Teks ke Video",callback_data:"wz_mode_t2v"}],[{text:"Gambar ke Video",callback_data:"wz_mode_i2v"},{text:"Referensi",callback_data:"wz_mode_r2v"}],[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]]};if(step==="video"||step==="character")kb=wzCancel;return send(chat,"🎬 <b>"+wzEsc(publicModelLabel(m.label))+"</b>\nHarga: <b>Rp"+m.price.toLocaleString("id-ID")+"</b>\n\n"+wzText({step,model_id:model,state}),kb);}
async function wzUpload(fileId:string,uid:number,kind:string,provider:string){
  if(!fileId||!["image","video","audio"].includes(kind))throw new Error("Media Telegram tidak valid.");
  if(provider==="nijiage"){
    const stored=await storeTelegramReference(fileId,kind as "image"|"video"|"audio",uid);
    console.log("[WZ_UPLOAD] stored_syln",JSON.stringify({kind,size:stored.size}));
    return stored.reference;
  }
  console.log("[WZ_UPLOAD] media_reference_accepted",JSON.stringify({kind}));
  return "tgfile:"+kind+":"+fileId;
}
function wzBuildPayload(model:string,d:any){
 const payload:any={...d};
 delete payload.video_total;
 delete payload.next_image_role;
 delete payload.last_media_kind;
 delete payload.prompt_file_name;
 delete payload.selected_media_kind;
 if(model==="motion_control_std"){payload.image_url=d.image_url;payload.video_url=d.video_url;delete payload.image_urls;delete payload.video_urls;}
 if(model==="happywan_480p_25s"){payload.image_url=Array.isArray(d.image_urls)?d.image_urls[0]:d.image_urls;delete payload.image_urls;}
 if(model==="upscale_video"){payload.video_url=d.video_url;delete payload.video_urls;}
 if(model==="wan3_ref_720p_30s"){payload.duration=d.duration;if(!d.image_urls.length)delete payload.image_urls;if(!d.video_urls.length)delete payload.video_urls;}
 if(model==="sd26_720p_30s"){delete payload.aspect_ratio;payload.ratio=String(d.ratio||"16:9");if(d.mode==="t2v")delete payload.image_urls;}
 return payload;
}
function wzPreviewParams(payload:any){
 return Object.entries(payload).filter(([key])=>key!=="prompt").map(([key,value])=>{
  if(["image_url","video_url","audio_url","image_urls","video_urls","audio_urls"].includes(key)){
   const count=Array.isArray(value)?value.length:(value?1:0);
   return key+": "+count+" media reference";
  }
  return key+": "+(typeof value==="string"?value:JSON.stringify(value));
 }).join("\n")||"-";
}
function wzModelFacts(model:string,d:any,config:any={}){
 const id=model.toLowerCase();
 const resolution=(id.match(/(?:^|[-_])(\d{3,4}p)(?:[-_]|$)/i)||[])[1]||String(config?.output?.resolution||"Mengikuti model");
 let duration=Number(d.duration||0);
 if(!duration){const match=id.match(/(?:^|_)(\d{1,2})s(?:_|$)/);if(match)duration=Number(match[1]);}
 if(!duration&&id==="happywan_480p_25s")duration=25;if(!duration&&Number.isFinite(Number(config?.output?.duration)))duration=Number(config.output.duration);
 const ratio=String(d.aspect_ratio||d.ratio||"");
 const images=Array.isArray(d.image_urls)?d.image_urls.length:(d.image_url?1:0);
 const videos=Array.isArray(d.video_urls)?d.video_urls.length:(d.video_url?1:0);
 const audios=Array.isArray(d.audio_urls)?d.audio_urls.length:(d.audio_url?1:0);
 return {resolution,duration:duration?duration+" detik":"Sesuai model",ratio:ratio||"Mengikuti model",images,videos,audios,firstFrame:Boolean(d.first_frame_url),lastFrame:Boolean(d.last_frame_url)};
}
async function wzSummary(chat:number,from:any,s:any){
 const a=await getAccount(from);
 const m=(await getPricedVideoCatalog()).find(x=>x.id===s.model_id);
 if(!a||!m)return send(chat,"Sesi tidak valid.",menuKeyboard);
 const d=s.state.data||{};
 const facts=wzModelFacts(s.model_id,d,s.state?.config||{});
 const isAdmin=a.role==="admin";
 const enough=isAdmin||a.balance>=m.price;
 const after=isAdmin?a.balance:Math.max(0,a.balance-m.price);
 const prompt=String(d.prompt||"");
 const fileName=String(d.prompt_file_name||"");
 const promptInfo=fileName
   ?"📄 <b>Prompt dari file:</b> "+wzEsc(fileName)+"\nSeluruh isi file berhasil dibaca ("+prompt.length.toLocaleString("id-ID")+" karakter).\nIsi prompt lengkap akan digunakan saat generate."
   :"📝 <b>Prompt:</b> "+(prompt?"Input manual · "+prompt.length.toLocaleString("id-ID")+" karakter":"Tidak diperlukan oleh model.");
 const lines=
   "🧾 <b>KONFIRMASI GENERATE VIDEO</b>\n\n"+
   "Model: <b>"+wzEsc(m.label)+"</b>\n"+
   "Resolusi: <b>"+wzEsc(facts.resolution)+"</b>\n"+
   "Harga: <b>"+(isAdmin?"GRATIS ADMIN":"Rp"+m.price.toLocaleString("id-ID"))+"</b>\n"+
   "Saldo sekarang: <b>Rp"+Number(a.balance).toLocaleString("id-ID")+"</b>\n"+
   "Sisa setelah generate: <b>Rp"+after.toLocaleString("id-ID")+"</b>\n"+
   "Durasi: <b>"+wzEsc(facts.duration)+"</b>\n"+
   "Rasio: <b>"+wzEsc(facts.ratio)+"</b>\n"+
   "Referensi: <b>"+facts.images+" foto · "+facts.videos+" video · "+facts.audios+" audio</b>\nFrame awal: <b>"+(facts.firstFrame?"tersedia":"-")+"</b> · Frame akhir: <b>"+(facts.lastFrame?"tersedia":"-")+"</b>\n\n"+
   promptInfo;
 await wzPut(Number(from.id),chat,a.userId,s.model_id,"summary",s.state);
 const note=isAdmin
   ?"\n\n🛡️ Generate admin gratis. Saldo tidak akan dipotong."
   :enough?"":"\n\n⚠️ <b>Saldo tidak mencukupi.</b> Silakan isi saldo sebelum generate.";
 const footer="\n\nVideo hanya akan dibuat setelah tombol konfirmasi ditekan.";
 return send(chat,lines+note+footer,{inline_keyboard:[
   ...(enough?[[{text:"✅ KONFIRMASI GENERATE",callback_data:"wz_generate"}]]:[]),
   [{text:"⬅️ Kembali",callback_data:"wz_back"},{text:"✖️ Batal",callback_data:"wz_cancel"}],
   ...(!enough?[[{text:"➕ Isi Saldo",callback_data:"menu_topup"}]]:[])
 ]});
}
async function wzNext(chat:number,from:any,s:any,step:string){
 s.step=step;await wzPut(Number(from.id),chat,s.user_id,s.model_id,step,s.state);
 let kb:any=wzCancel;
 if(["images","videos","wanmedia"].includes(step)){const rows:any[]=[];if(step==="images"&&s.state?.provider==="nijiage"){const inputs=(s.state?.config?.inputs||[]).filter((x:any)=>["image","video","audio"].includes(String(x.type))&&Number(x.max_items||0)>0);const labels:any={image:"📷 Foto",video:"🎬 Video",audio:"🎵 Audio"};for(let i=0;i<inputs.length;i+=2)rows.push(inputs.slice(i,i+2).map((x:any)=>({text:(s.state.data?.selected_media_kind===x.type?"✓ ":"")+labels[x.type],callback_data:"wz_media_"+x.type})));}if(step==="images"&&s.state?.config?.supports_first_last_frames&&(!Array.isArray(s.state?.config?.frame_duration_options)||s.state.config.frame_duration_options.includes(Number(s.state.data?.duration)))){rows.push([{text:"🎞️ Atur foto sebagai Frame Awal",callback_data:"wz_frame_first"},{text:"🎞️ Atur foto sebagai Frame Akhir",callback_data:"wz_frame_last"}]);rows.push([{text:"Hapus Frame Awal",callback_data:"wz_frame_clear_first"},{text:"Hapus Frame Akhir",callback_data:"wz_frame_clear_last"}]);}rows.push([{text:step==="videos"?"Lewati Video":"✅ Selesai / Lanjut",callback_data:step==="videos"?"wz_skip":"wz_done"},{text:"🗑️ Hapus Terakhir",callback_data:"wz_remove"}]);rows.push([{text:"✖️ Batal",callback_data:"wz_cancel"},{text:"⬅️ Kembali",callback_data:"wz_back"}]);kb={inline_keyboard:rows};}
 if(step==="scale")kb={inline_keyboard:[[{text:"2x",callback_data:"wz_scale_2x"},{text:"4x",callback_data:"wz_scale_4x"}],[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]]};
 if(step==="fps")kb={inline_keyboard:[[{text:"60 FPS",callback_data:"wz_fps_60"},{text:"30 FPS",callback_data:"wz_fps_30"}],[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]]};
 if(step==="duration"){const range=wzNijiageDurationRange(s);const discrete=wzNijiageDurationOptions(s);const opts=discrete.length?discrete:range?Array.from({length:range.max-range.min+1},(_,i)=>range.min+i):[];if(opts.length)kb={inline_keyboard:[...Array.from({length:Math.ceil(opts.length/3)},(_,i)=>opts.slice(i*3,i*3+3).map(n=>({text:n+" detik",callback_data:"wz_duration_"+n}))),[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]]};}
 if(step==="ratio"){const ratios=wzNijiageAspectRatios(s);if(ratios.length)kb={inline_keyboard:[...Array.from({length:Math.ceil(ratios.length/2)},(_,i)=>ratios.slice(i*2,i*2+2).map((r:string)=>({text:r,callback_data:"wz_ratio_"+r}))),[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]]};else kb={inline_keyboard:[[{text:"9:16",callback_data:"wz_ratio_9:16"},{text:"16:9",callback_data:"wz_ratio_16:9"}],[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]]};}
 return send(chat,wzText(s),kb);
}
async function wzMedia(m:any,s:any){
 const d=s.state.data||{};let kind="",fid="",dur=0;
 const photoArray=Array.isArray(m.photo)?m.photo:[];
 const docMime=String(m.document?.mime_type||"").toLowerCase().split(";")[0].trim();
 const docName=String(m.document?.file_name||"").toLowerCase();
 const documentIsImage=docMime.startsWith("image/")||(!docMime||docMime==="application/octet-stream")&&/\.(jpe?g|png|webp)$/i.test(docName);
 const documentIsVideo=docMime.startsWith("video/")||/\.(mp4|mov|webm)$/i.test(docName);
 const documentIsAudio=docMime.startsWith("audio/")||/\.(mp3|m4a|wav|ogg|oga|opus|aac|flac|amr)$/i.test(docName);
 if(photoArray.length){kind="image";fid=String(photoArray[photoArray.length-1]?.file_id||"");}
 else if(m.video?.file_id){kind="video";fid=String(m.video.file_id);dur=Number(m.video.duration||0);}
 else if(m.audio?.file_id){kind="audio";fid=String(m.audio.file_id);dur=Number(m.audio.duration||0);}
 else if(m.voice?.file_id){kind="audio";fid=String(m.voice.file_id);dur=Number(m.voice.duration||0);}
 else if(m.document?.file_id&&documentIsImage){kind="image";fid=String(m.document.file_id);}
 else if(m.document?.file_id&&documentIsVideo){kind="video";fid=String(m.document.file_id);dur=Number(m.document.duration||0);}
 else if(m.document?.file_id&&documentIsAudio){kind="audio";fid=String(m.document.file_id);dur=Number(m.document.duration||0);}
 if(!kind||!fid)return send(m.chat.id,"❌ Format media tidak dikenali. Kirim foto, video, atau audio sesuai instruksi model.\n"+wzText(s),wzCancel);
 const mediaSize=Number(m.document?.file_size||m.video?.file_size||m.audio?.file_size||m.voice?.file_size||photoArray[photoArray.length-1]?.file_size||0);
 if(mediaSize>20*1024*1024)return send(m.chat.id,"❌ Ukuran media maksimal 20 MB per file.",wzCancel);
 const isNijiage=s.state?.provider==="nijiage";
 if(kind==="video"&&dur>30&&!isNijiage)return send(m.chat.id,"❌ Video maksimal 30 detik.",wzCancel);
 const im=["character","images","wanmedia"].includes(s.step);
 const vi=["motion","video","videos","wanmedia"].includes(s.step)||(isNijiage&&s.step==="images"&&(s.state?.config?.inputs||[]).some((x:any)=>x.type==="video"&&Number(x.max_items||0)>0));
  const au=isNijiage&&s.step==="images"&&(s.state?.config?.inputs||[]).some((x:any)=>x.type==="audio"&&Number(x.max_items||0)>0);
 if((kind==="image"&&!im)||(kind==="video"&&!vi)||(kind==="audio"&&!au))return send(m.chat.id,"❌ Jenis media tidak sesuai langkah ini.\n"+wzText(s),wzCancel);if(s.state?.provider==="nijiage"&&s.step==="images"&&s.state?.data?.selected_media_kind&&s.state.data.selected_media_kind!==kind)return send(m.chat.id,"❌ Kamu sedang memilih "+(s.state.data.selected_media_kind==="image"?"foto":s.state.data.selected_media_kind==="video"?"video":"audio")+". Pilih tombol jenis media yang sesuai terlebih dahulu.\n"+wzText(s),wzCancel);
 if(isNijiage){
   if(s.step!=="images")return send(m.chat.id,"Kirim referensi pada langkah media model ini.",wzCancel);
   const input=(s.state?.config?.inputs||[]).find((x:any)=>x.type===kind&&Number(x.max_items||0)>0);
   if(!input)return send(m.chat.id,"Model ini tidak mendukung jenis referensi tersebut.",wzCancel);
   const videoAudioDurations=s.state?.config?.video_audio_duration_options;
   if((kind==="video"||kind==="audio")&&Array.isArray(videoAudioDurations)&&!videoAudioDurations.includes(Number(d.duration)))return send(m.chat.id,"Referensi video/audio hanya didukung pada durasi "+videoAudioDurations.join(", ")+" detik untuk model ini.",wzCancel);
   const list=kind==="image"?d.image_urls:kind==="video"?d.video_urls:d.audio_urls;
   const configuredMax=Number(input.max_items||0);
   let max=configuredMax;
   if(kind==="image"&&s.state?.config?.image_limits_by_duration&&d.duration){
     max=Number(s.state.config.image_limits_by_duration[String(d.duration)]||max);
   }
   if(max>0&&list.length>=max)return send(m.chat.id,"Batas "+(kind==="image"?"foto":kind==="video"?"video":"audio")+" referensi model ini adalah "+max+" file.",wzCancel);
   const nextImages=d.image_urls.length+(kind==="image"?1:0);
   const nextVideos=d.video_urls.length+(kind==="video"?1:0);
   const nextAudios=(d.audio_urls||[]).length+(kind==="audio"?1:0);
   const combinedLimit=Number(s.state?.config?.max_video_audio_items||0);
   const totalLimit=Number(s.state?.config?.max_total_media||0);
   if(combinedLimit>0&&nextVideos+nextAudios>combinedLimit)return send(m.chat.id,"Batas gabungan video dan audio referensi adalah "+combinedLimit+" file.",wzCancel);
   if(totalLimit>0&&nextImages+nextVideos+nextAudios>totalLimit)return send(m.chat.id,"Batas seluruh media referensi adalah "+totalLimit+" file.",wzCancel);
 }else if(kind==="image"){
   const imageInput=(s.state?.config?.inputs||[]).find((x:any)=>x.type==="image"||x.name==="reference_images"||x.name==="reference_media");const max=s.state?.provider==="nijiage"?Number(imageInput?.max_items||0):s.step==="wanmedia"?9:s.step==="character"?1:s.model_id==="happywan_480p_25s"?1:s.model_id==="kling4_ref_720p_15s"||s.model_id==="sd26_720p_30s"?10:50;
   if(max>0&&d.image_urls.length>=max)return send(m.chat.id,"Batas foto referensi "+max+" file tercapai sesuai konfigurasi model.",wzCancel);
 }else if(kind==="video"){
   const max=s.step==="wanmedia"||s.step==="videos"?5:1;
   if(d.video_urls.length>=max)return send(m.chat.id,"Batas video "+max+" tercapai.",wzCancel);
 }
 try{
   const acceptedStep=s.step;
   const frameRole=String(d.next_image_role||"");
   if(frameRole&&kind!=="image")return send(m.chat.id,"Frame awal/akhir harus berupa foto.",wzCancel);
   const mediaUrl=await wzUpload(fid,Number(m.from.id),kind,String(s.state?.provider||"posbot"));
   if(kind==="image"){
     if(frameRole==="first_frame")d.first_frame_url=mediaUrl;
     else if(frameRole==="last_frame")d.last_frame_url=mediaUrl;
     else d.image_urls.push(mediaUrl);
     d.next_image_role=null;
     if(acceptedStep==="character")d.image_url=mediaUrl;
   }else if(kind==="video")d.video_urls.push(mediaUrl);
   else {if(!Array.isArray(d.audio_urls))d.audio_urls=[];d.audio_urls.push(mediaUrl);}
   d.last_media_kind=frameRole||kind;
   if(acceptedStep==="motion"||acceptedStep==="video")d.video_url=mediaUrl;
   if(acceptedStep==="wanmedia"&&kind==="video")d.video_total=(d.video_total||0)+dur;
   s.state.data=d;
   await wzPut(Number(m.from.id),m.chat.id,s.user_id,s.model_id,acceptedStep,s.state);
   console.log("[WZ_MEDIA] session_saved",JSON.stringify({kind,step:acceptedStep,model:s.model_id,images:d.image_urls.length,videos:d.video_urls.length,audios:(d.audio_urls||[]).length,stored_syln:isSylnObject(mediaUrl)}));
   if(acceptedStep==="character"&&kind==="image")return wzNext(m.chat.id,m.from,s,"motion");
   if(acceptedStep==="motion"&&kind==="video")return wzSummary(m.chat.id,m.from,{...s,step:"summary"});
   const acceptedLabel=kind==="image"?(frameRole==="first_frame"?"🎞️ Frame awal berhasil disimpan.":frameRole==="last_frame"?"🎞️ Frame akhir berhasil disimpan.":"📸 Foto referensi berhasil disimpan."):kind==="video"?"🎞️ Video referensi berhasil disimpan.":"🔊 Audio referensi berhasil disimpan.";
   if(isNijiage&&acceptedStep==="images"){await send(m.chat.id,acceptedLabel);return wzNext(m.chat.id,m.from,s,"images");}
   return send(m.chat.id,acceptedLabel+"\n"+wzText(s),["images","videos","wanmedia"].includes(acceptedStep)?{inline_keyboard:[[{text:"Selesai / Lanjut",callback_data:"wz_done"},{text:"Hapus Terakhir",callback_data:"wz_remove"}],[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]]}:wzCancel);
 }catch(e){
   console.error("[WZ_MEDIA_UPLOAD_FAILED]",JSON.stringify({kind,step:s.step,model:s.model_id,error:String(e).slice(0,300)}));
   return send(m.chat.id,"❌ Media belum berhasil disimpan ke penyimpanan sementara. "+wzEsc(String(e).slice(0,220))+"\nSilakan kirim ulang.",wzCancel);
 }
}
async function readTelegramTxtDocument(document:any):Promise<string>{
  const fileName=String(document?.file_name||"");
  if(!/\.txt$/i.test(fileName)) throw new Error("Lampiran harus berupa file .txt.");
  const declaredSize=Number(document?.file_size||0);
  if(declaredSize>1024*1024) throw new Error("Ukuran file .txt maksimal 1 MB.");
  if(document?.mime_type && !["text/plain","application/octet-stream"].includes(String(document.mime_type).toLowerCase())) {
    throw new Error("File harus berupa teks UTF-8 .txt.");
  }
  const metaResponse=await fetch("https://api.telegram.org/bot"+TG+"/getFile?file_id="+encodeURIComponent(String(document.file_id||"")));
  const meta=await metaResponse.json().catch(()=>({}));
  const filePath=String(meta?.result?.file_path||"");
  if(!metaResponse.ok||!meta?.ok||!filePath) throw new Error("File Telegram tidak dapat diakses.");
  const fileResponse=await fetch("https://api.telegram.org/file/bot"+TG+"/"+filePath);
  if(!fileResponse.ok) throw new Error("Gagal mengunduh file .txt dari Telegram.");
  const contentLength=Number(fileResponse.headers.get("content-length")||0);
  if(contentLength>1024*1024) throw new Error("Ukuran file .txt maksimal 1 MB.");
  const bytes=new Uint8Array(await fileResponse.arrayBuffer());
  if(bytes.byteLength>1024*1024) throw new Error("Ukuran file .txt maksimal 1 MB.");
  try { return new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
  catch { throw new Error("Encoding file tidak valid. Simpan file dengan encoding UTF-8 lalu kirim ulang."); }
}
async function wzTextInput(m:any,s:any,textOverride?:string,isTxtFile=false){if(s.step!=="prompt")return send(m.chat.id,"ℹ️ "+wzText(s),wzCancel);const p=String(textOverride??m.text??"");const promptChars=Array.from(p).length;const configuredMax=Number(s.state?.prompt_max_chars||0);const modelMax=configuredMax>0?configuredMax:(s.state?.provider==="nijiage"?0:40000);const manualMax=Math.min(4000,modelMax||4000);if(!p.trim())return send(m.chat.id,"Prompt tidak boleh kosong.",wzCancel);if(modelMax>0&&promptChars>modelMax)return send(m.chat.id,"Prompt terlalu panjang untuk model "+wzEsc(s.state?.label||s.model_id)+". Batasnya "+modelMax.toLocaleString("id-ID")+" karakter; prompt kamu "+promptChars.toLocaleString("id-ID")+" karakter.",wzCancel);if(!isTxtFile&&promptChars>manualMax)return send(m.chat.id,"Teks chat maksimal "+manualMax.toLocaleString("id-ID")+" karakter. Untuk prompt lebih panjang, kirim file .txt UTF-8."+(modelMax>0?" Batas total model ini "+modelMax.toLocaleString("id-ID")+" karakter.":""),wzCancel);s.state.data.prompt=p;if(s.state?.provider==="nijiage")return wzSummary(m.chat.id,m.from,{...s,step:"summary"});const next=wzAfterPrompt(s);if(next==="duration"&&s.state?.provider==="nijiage")return wzNext(m.chat.id,m.from,s,"duration");if(next==="duration"){const max=30-Number(s.state.data.video_total||0);const opts=[5,10,15,20,25,30].filter(x=>x<=max);if(!opts.length)return send(m.chat.id,"Durasi referensi menyisakan waktu kurang dari 5 detik; pilih video referensi lebih pendek.",wzCancel);await wzPut(Number(m.from.id),m.chat.id,s.user_id,s.model_id,"duration",s.state);return send(m.chat.id,"Pilih durasi output. Total video referensi "+(s.state.data.video_total||0)+" detik.",{inline_keyboard:opts.map(x=>[{text:x+" detik",callback_data:"wz_duration_"+x}]).concat([[{text:"Batal",callback_data:"wz_cancel"},{text:"Kembali",callback_data:"wz_back"}]])});}if(next==="ratio")return wzNext(m.chat.id,m.from,{...s,state:s.state},"ratio");return wzSummary(m.chat.id,m.from,{...s,step:"summary"});}
async function wzAction(chat:number,from:any,action:string,messageId?:number){const uid=Number(from.id),s=await wzGet(uid);if(!s)return send(chat,"Sesi sudah berakhir. Pilih model lagi.",menuKeyboard);const d=s.state.data;if(action==="wz_nijiage_start"&&s.state?.provider==="nijiage"&&s.step==="intro"){const plan=Array.isArray(s.state?.plan)?s.state.plan:wzPlan(s.model_id,"nijiage",s.state?.config||{});const first=plan[0]||"prompt";return wzNext(chat,from,s,first);}if(action==="wz_back"&&s.state?.provider==="nijiage"){const plan=Array.isArray(s.state?.plan)?s.state.plan:wzPlan(s.model_id,"nijiage",s.state?.config||{});const index=s.step==="intro"?0:s.step==="summary"?plan.length:plan.indexOf(s.step);const previous=index>0?plan[index-1]:"";if(!previous){await wzCleanupMedia(s.state);await wzDel(uid);return showVideoCategories(chat,messageId);}return wzNext(chat,from,s,previous);}if(action==="wz_cancel"){await wzCleanupMedia(s.state);await wzDel(uid);return send(chat,"Generate dibatalkan. Saldo tidak dipotong.",menuKeyboard);}if(action==="wz_back"){
 let prev="";
 if(s.step==="motion")prev="character";
 else if(s.step==="scale")prev="video";
 else if(s.step==="fps")prev="scale";
 else if(s.step==="videos")prev="images";
 else if(s.step==="prompt")prev=s.state?.provider==="nijiage"?"":s.model_id==="kling4_ref_720p_15s"?"videos":s.model_id==="wan3_ref_720p_30s"?"wanmedia":s.model_id==="sd26_720p_30s"?(d.mode==="t2v"?"ratio":"images"):"images";
 else if(s.step==="ratio")prev=s.state?.provider==="nijiage"&&(wzNijiageDurationRange(s)||wzNijiageDurationOptions(s).length)?"duration":"mode";
 else if(s.step==="duration")prev="prompt";
 else if(s.step==="summary")prev=s.model_id==="motion_control_std"?"motion":s.model_id==="upscale_video"?"fps":s.model_id==="happywan_480p_25s"?"ratio":s.model_id==="wan3_ref_720p_30s"?"duration":s.state?.provider==="nijiage"?(wzNijiageAspectRatios(s).length?"ratio":(wzNijiageDurationRange(s)||wzNijiageDurationOptions(s).length)?"duration":"prompt"):"prompt";
 else if(s.step==="images")prev=s.state?.provider==="nijiage"?(wzNijiageAspectRatios(s).length?"ratio":(wzNijiageDurationRange(s)||wzNijiageDurationOptions(s).length)?"duration":"prompt"):s.model_id==="sd26_720p_30s"?"ratio":"";
 if(!prev){await wzCleanupMedia(s.state);await wzDel(uid);return showVideoCategories(chat,messageId);}
 return wzNext(chat,from,s,prev);
}if(action==="wz_generate_retry"){return wzSummary(chat,from,s);}if(action==="wz_frame_first"||action==="wz_frame_last"){if(!s.state?.config?.supports_first_last_frames)return send(chat,"Model ini tidak mendukung frame awal/akhir.",wzCancel);const frameDurations=s.state?.config?.frame_duration_options;if(Array.isArray(frameDurations)&&!frameDurations.includes(Number(d.duration)))return send(chat,"Frame awal/akhir hanya tersedia untuk durasi "+frameDurations.join(", ")+" detik.",wzCancel);if(action==="wz_frame_last"&&s.state?.config?.last_frame_alone===false&&!d.first_frame_url)return send(chat,"Pilih dan kirim Frame Awal terlebih dahulu sebelum Frame Akhir.",wzCancel);d.next_image_role=action==="wz_frame_first"?"first_frame":"last_frame";s.state.data=d;await wzPut(uid,chat,s.user_id,s.model_id,s.step,s.state);return send(chat,"Kirim satu foto sekarang untuk disimpan sebagai "+(d.next_image_role==="first_frame"?"FRAME AWAL":"FRAME AKHIR")+".",wzCancel);}if(action==="wz_frame_clear_first"||action==="wz_frame_clear_last"){const key=action==="wz_frame_clear_first"?"first_frame_url":"last_frame_url";const removed=d[key];if(isSylnObject(removed))await deleteSylnObject(String(removed).slice(5)).catch(()=>{});d[key]=null;s.state.data=d;await wzPut(uid,chat,s.user_id,s.model_id,s.step,s.state);return send(chat,"Frame berhasil dihapus.\n"+wzText(s),wzCancel);}if(action==="wz_remove"){const removed=d.last_media_kind==="first_frame"?d.first_frame_url:d.last_media_kind==="last_frame"?d.last_frame_url:d.last_media_kind==="video"?d.video_urls.pop():d.last_media_kind==="audio"?(d.audio_urls||[]).pop():d.image_urls.pop();if(d.last_media_kind==="first_frame")d.first_frame_url=null;if(d.last_media_kind==="last_frame")d.last_frame_url=null;if(isSylnObject(removed)&&String(removed).startsWith("syln:references/"))await deleteSylnObject(String(removed).slice(5)).catch(error=>console.error("[WZ_MEDIA_REMOVE]",String(error).slice(0,180)));d.last_media_kind=null;s.state.data=d;await wzPut(uid,chat,s.user_id,s.model_id,s.step,s.state);return send(chat,"Media terakhir dihapus.\n"+wzText(s),wzCancel);}if(action==="wz_done"||action==="wz_skip"){if(s.step==="images"&&s.state?.provider==="nijiage"){const inputs=(s.state?.config?.inputs||[]).filter((x:any)=>["image","video","audio"].includes(String(x.type)));for(const input of inputs){const type=String(input.type),key=type+"_urls",count=Array.isArray(d[key])?d[key].length:0,min=Math.max(Number(input.min_items||0),input.required===true?1:0);if(count<min)return send(chat,"Model ini memerlukan minimal "+min+" "+(type==="image"?"foto":type==="video"?"video":"audio")+" referensi.",wzCancel);}return wzAdvanceNijiage(chat,from,s,"images");}if(s.step==="images"&&!d.image_urls.length&&(s.state?.images_required!==false))return send(chat,"Kirim minimal satu foto referensi sebelum melanjutkan.",wzCancel);if(s.step==="wanmedia"&&!d.image_urls.length&&!d.video_urls.length)return send(chat,"Kirim minimal satu gambar atau video.",wzCancel);let next=s.step==="images"?(s.model_id==="kling4_ref_720p_15s"?"videos":"prompt"):s.step==="videos"?"prompt":"prompt";return wzNext(chat,from,s,next);}if(action.startsWith("wz_media_")){const selected=action.slice(9);const allowed=(s.state?.config?.inputs||[]).some((x:any)=>String(x.type)===selected&&Number(x.max_items||0)>0);if(s.state?.provider!=="nijiage"||s.step!=="images"||!allowed)return send(chat,"Jenis media tidak tersedia untuk model ini.",wzCancel);d.selected_media_kind=selected;s.state.data=d;await wzPut(uid,chat,s.user_id,s.model_id,s.step,s.state);return wzNext(chat,from,s,"images");}if(action.startsWith("wz_mode_")){d.mode=action.slice(8);s.state.data=d;return wzNext(chat,from,s,"ratio");}if(action.startsWith("wz_scale_")){d.scale=action.slice(9);s.state.data=d;return wzNext(chat,from,s,"fps");}if(action.startsWith("wz_fps_")){d.fps=action.slice(7);s.state.data=d;return wzSummary(chat,from,s);}if(action.startsWith("wz_ratio_")){const selectedRatio=action.slice(9);const allowedRatios=wzNijiageAspectRatios(s);if(allowedRatios.length&&!allowedRatios.includes(selectedRatio))return send(chat,"Rasio tidak termasuk pilihan yang didukung model.",wzCancel);if(s.state?.provider==="nijiage"){if(allowedRatios.length&&!allowedRatios.includes(selectedRatio))return send(chat,"Rasio tidak termasuk pilihan yang didukung model.",wzCancel);d.aspect_ratio=selectedRatio;s.state.data=d;return wzAdvanceNijiage(chat,from,s,"ratio");}if(s.model_id==="sd26_720p_30s"){if(!["16:9","9:16"].includes(selectedRatio))return send(chat,"Rasio Seedance 2.6 tidak valid.",wzCancel);d.ratio=selectedRatio;delete d.aspect_ratio;s.state.data=d;return wzNext(chat,from,s,d.mode==="t2v"?"prompt":"images");}d.aspect_ratio=selectedRatio;s.state.data=d;return wzSummary(chat,from,{...s,step:"summary"});}if(action.startsWith("wz_duration_")){d.duration=Number(action.slice(12));const range=wzNijiageDurationRange(s);if(range&&(d.duration<range.min||d.duration>range.max))return send(chat,"Durasi harus "+range.min+"–"+range.max+" detik.",wzCancel);const allowedDurations=wzNijiageDurationOptions(s);if(allowedDurations.length&&!allowedDurations.includes(d.duration))return send(chat,"Durasi yang tersedia: "+allowedDurations.join(", ")+" detik.",wzCancel);if(!range&&!allowedDurations.length&&d.duration+Number(d.video_total||0)>30)return send(chat,"Kombinasi durasi melebihi 30 detik.",wzCancel);s.state.data=d;if(s.state?.provider==="nijiage")return wzAdvanceNijiage(chat,from,s,"duration");return wzNijiageAspectRatios(s).length?wzNext(chat,from,s,"ratio"):wzSummary(chat,from,{...s,step:"summary"});}if(action==="wz_generate"){if(s.step!=="summary")return send(chat,"Ringkasan tidak valid.",menuKeyboard);const currentAccount=await getAccount(from);const currentModel=(await getPricedVideoCatalog()).find(x=>x.id===s.model_id);if(!currentAccount||!currentModel)return send(chat,"Akun atau model tidak valid. Silakan mulai ulang.",menuKeyboard);if(currentAccount.blocked)return send(chat,"⛔ Akun kamu sedang dinonaktifkan.",menuKeyboard);if(currentAccount.role!=="admin"&&currentAccount.balance<currentModel.price){return send(chat,"❌ <b>Saldo tidak cukup.</b>\nHarga generate: Rp"+currentModel.price.toLocaleString("id-ID")+"\nSaldo saat ini: Rp"+currentAccount.balance.toLocaleString("id-ID")+"\n\nSilakan isi saldo, lalu tekan tombol Generate kembali pada ringkasan.",{inline_keyboard:[[{text:"➕ Isi Saldo",callback_data:"menu_topup"}],[{text:"🚀 Kembali ke Konfirmasi",callback_data:"wz_generate_retry"}],[{text:"✖️ Batal",callback_data:"wz_cancel"}]]});}const model=s.model_id,payload=wzBuildPayload(model,d);const generatorPath=currentModel.provider==="nijiage"?"/api/internal/nijiage-generator":"/api/internal/posbot-generator";let res:any,out:any;try{res=await fetch(BOT_RENNN_PUBLIC_URL+generatorPath,{method:"POST",headers:{Authorization:"Bearer "+SERVICE,"Content-Type":"application/json"},body:JSON.stringify({user_id:s.user_id,chat_id:chat,model,payload})});out=await res.json().catch(()=>({}));}catch(error){await wzPut(uid,chat,s.user_id,model,"summary",s.state);console.error("[WZ_SUBMIT_NETWORK_ERROR]",JSON.stringify({model,message:String(error).slice(0,250)}));return send(chat,"❌ Koneksi layanan generator terputus. Sesi dan input kamu tetap disimpan. Tekan Coba Lagi beberapa saat lagi.",{inline_keyboard:[[{text:"🔄 COBA LAGI",callback_data:"wz_generate_retry"}],[{text:"✖️ Batal",callback_data:"wz_cancel"}]]});}if(!res.ok||out.ok===false){await wzPut(uid,chat,s.user_id,model,"summary",s.state);console.error("[WZ_SUBMIT_FAILED]",JSON.stringify({model,http_status:res.status,error:String(out.error||"unknown").slice(0,300)}));return send(chat,"❌ Generate gagal dimulai. "+wzEsc(customerSafeError(out.error||"Periksa input dan coba lagi."))+"\n\nInput kamu tetap disimpan.",{inline_keyboard:[[{text:"🔄 COBA LAGI",callback_data:"wz_generate_retry"}],[{text:"➕ Isi Saldo",callback_data:"menu_topup"}],[{text:"✖️ Batal",callback_data:"wz_cancel"}]]});}await wzDel(uid);return send(chat,"⏳ <b>Sedang diproses...</b>\nModel: "+wzEsc(publicModelLabel(s.state.label))+"\nAku akan mengirim hasil otomatis setelah selesai.",{inline_keyboard:[[{text:"🏠 Menu Utama",callback_data:"menu"}]]});}return send(chat,wzText(s),wzCancel);}


const smlNavKeyboard={inline_keyboard:[[{text:"⬅️ KEMBALI",callback_data:"sml_back"},{text:"✖️ BATAL",callback_data:"sml_cancel"}]]};
const SML_FAMILY_META:Record<string,string>={happywan:"HappyWan VIP",happywan_prime:"HappyWan Prime",wan3:"WAN 3.0 Premium",seedance_vip:"Seedance 2.5 VIP",seedance_flash:"Seedance 2.5 Flash VIP",seedance_26:"Seedance 2.6",seedance_26_flash:"Seedance 2.6 Flash",genjutsu:"Genjutsu"};
async function smlRows(){const {data,error}=await getDb().from("generation_pricing").select("model,label,credits_per_generation,enabled,config").eq("provider","sml").eq("enabled",true);if(error)throw error;return (data||[]).filter((r:any)=>r.config?.integration==="sml");}
async function smlGet(uid:number){const {data,error}=await getDb().from("sml_generator_sessions").select("*").eq("telegram_user_id",uid).maybeSingle();if(error)throw error;if(data&&new Date(data.expires_at).getTime()<Date.now()){await getDb().from("sml_generator_sessions").delete().eq("telegram_user_id",uid);return null;}return data;}
async function smlPut(uid:number,chat:number,userId:string,model:string,step:string,state:any){const {error}=await getDb().from("sml_generator_sessions").upsert({telegram_user_id:uid,chat_id:chat,user_id:userId,model_id:model,step,state,updated_at:new Date().toISOString(),expires_at:new Date(Date.now()+7200000).toISOString()},{onConflict:"telegram_user_id"});if(error)throw error;}
async function smlDel(uid:number){const {error}=await getDb().from("sml_generator_sessions").delete().eq("telegram_user_id",uid);if(error)throw error;}
// Only one generator wizard may own incoming Telegram messages at a time.
async function getActiveGeneratorSession(uid:number){
 const [pos,sml]=await Promise.all([wzGet(uid),smlGet(uid)]);
 if(pos&&sml){const pt=new Date(pos.updated_at||0).getTime(),st=new Date(sml.updated_at||0).getTime();if(st>pt){await wzDel(uid);return {type:"sml" as const,session:sml};}await smlDel(uid);return {type:"posbot" as const,session:pos};}
 if(sml)return {type:"sml" as const,session:sml};if(pos)return {type:"posbot" as const,session:pos};return null;
}
async function showCombinedVideoCategories(chat:number,messageId?:number){
 try{
  const [pos,sml]=await Promise.all([getPricedVideoCatalog(),smlRows()]);
  const entries:any[]=pos.map((m:any)=>({label:m.label,price:m.price,cb:"modelpick_"+encodeURIComponent(m.id)}));
  const groups=new Map<string,any>();
  for(const r of sml){const f=String(r.config?.family||"");if(!SML_FAMILY_META[f])continue;const old=groups.get(f);if(!old||Number(r.credits_per_generation)<old.price)groups.set(f,{label:SML_FAMILY_META[f],price:Number(r.credits_per_generation),cb:"sml_pick_"+f});}
  for(const g of groups.values())entries.push(g);
  entries.sort((a,b)=>a.price-b.price||a.label.localeCompare(b.label,"id"));
  if(!entries.length)return renderMenu(chat,messageId,"🎬 <b>GENERATE VIDEO</b>\nBelum ada model aktif.",menuKeyboard);
  const rows=entries.slice(0,45).map((x:any)=>[{text:x.label+" · Rp"+x.price.toLocaleString("id-ID"),callback_data:x.cb}]);
  rows.push([{text:"⬅️ KEMBALI KE MENU",callback_data:"menu"}]);
  return renderMenu(chat,messageId,"🎬 <b>DAFTAR MODEL VIDEO</b>\nPilih model. Harga diurutkan dari termurah:",{inline_keyboard:rows});
 }catch(e){console.error("[SML_MENU]",String(e));return showVideoCategories(chat,messageId);}
}
async function smlRender(chat:number,from:any,s:any,step?:string){
 if(step)s.step=step;
 const d=s.state.data;
 let text="";
 let kb:any={inline_keyboard:[[{text:"✖️ Batal",callback_data:"sml_cancel"},{text:"⬅️ Kembali",callback_data:"sml_back"}]]};
 if(s.step==="intro"){
  const family=s.state.family,config=s.state.config||{};
  const label=String(s.state.variant_label||SML_FAMILY_META[family]+" "+String(config.resolution||"")).trim();
  const price=Number(s.state.price||0);
  const durationOptions=Array.isArray(config.duration_options)?config.duration_options.map(Number):[];
  const durationText=durationOptions.length?durationOptions.join(", "):((config.duration_min||5)+"–"+(config.duration_max||30));
  let inputDesc="";
  if(family==="wan3")inputDesc="Input: 1–10 foto, hingga 5 video referensi (total maks. 15 detik), hingga 5 audio, lalu prompt. Foto wajib.";
  else if(family==="seedance_vip"||family==="seedance_26")inputDesc="Input: hingga 30 foto, 10 video referensi (total maks. 30 detik), 10 audio, lalu prompt.";
  else if(family==="seedance_flash"||family==="seedance_26_flash")inputDesc="Input: hingga 10 foto, 5 video referensi (total maks. 30 detik), 5 audio, lalu prompt.";
  else inputDesc="Input: hingga 50 foto, 10 video dan 10 audio referensi, lalu prompt. Durasi media referensi maks. 45 detik per file.";
  const intro=buildGeneratorIntro(label,price,inputDesc+"\nDurasi output mengikuti opsi model dan dipilih pada langkah berikutnya.\nResolusi dan rasio dipilih setelah menekan Mulai.","sml_start","sml_back_models");
  text=intro.text;
  kb=intro.keyboard;
 }else if(s.step==="resolution"){
  const rows=(await smlRows()).filter((r:any)=>r.config?.family===s.state.family).sort((a:any,b:any)=>Number(a.credits_per_generation)-Number(b.credits_per_generation));
  text="🎬 <b>"+wzEsc(SML_FAMILY_META[s.state.family])+"</b>\n\nPilih resolusi output yang ingin digunakan:";
  kb={inline_keyboard:rows.map((r:any)=>[{text:String(r.config.resolution).toUpperCase()+" · Rp"+Number(r.credits_per_generation).toLocaleString("id-ID"),callback_data:"sml_res_"+r.model}]).concat([[{text:"⬅️ Kembali ke Daftar Model",callback_data:"sml_back_models"},{text:"✖️ Batal",callback_data:"sml_cancel"}]])};
 }else if(s.step==="duration"){
  const configured=Array.isArray(s.state.config.duration_options)?s.state.config.duration_options.map(Number):[];
  const opts=configured.length?configured:(Number.isFinite(Number(s.state.config.duration_min))&&Number.isFinite(Number(s.state.config.duration_max))?Array.from({length:Number(s.state.config.duration_max)-Number(s.state.config.duration_min)+1},(_,i)=>Number(s.state.config.duration_min)+i):[]);
  text="⏱️ <b>PILIH DURASI OUTPUT</b>\n\nResolusi: <b>"+wzEsc(s.state.config.resolution)+"</b>\nPilih durasi video yang tersedia:";
  const rows:any[]=[];for(let i=0;i<opts.length;i+=3)rows.push(opts.slice(i,i+3).map((n:number)=>({text:n+" detik",callback_data:"sml_dur_"+n})));
  kb={inline_keyboard:rows.concat([[{text:"✖️ Batal",callback_data:"sml_cancel"},{text:"⬅️ Kembali",callback_data:"sml_back"}]])};
 }else if(s.step==="ratio"){
  const opts=s.state.config.aspect_ratio_options||["16:9","9:16","1:1","3:4","4:3","21:9"];
  text="📐 <b>PILIH RASIO VIDEO</b>\n\nPilih rasio output yang didukung model ini:";
  kb={inline_keyboard:opts.map((v:any)=>[{text:String(v),callback_data:"sml_ratio_"+String(v).replace(/[^a-zA-Z0-9]/g,"_")}]).concat([[{text:"✖️ Batal",callback_data:"sml_cancel"},{text:"⬅️ Kembali",callback_data:"sml_back"}]])};
 }else if(s.step==="media"){
  const family=s.state.family;
  const limits=family==="wan3"?{images:10,videos:5,audios:5}:family==="seedance_vip"||family==="seedance_26"?{images:30,videos:10,audios:10}:family==="seedance_flash"||family==="seedance_26_flash"?{images:10,videos:5,audios:5}:{images:50,videos:10,audios:10};
  const mediaRules=family==="wan3"?"Video referensi total maksimal 15 detik.":family==="seedance_vip"||family==="seedance_flash"||family==="seedance_26"||family==="seedance_26_flash"?"Video referensi total maksimal 30 detik.":"Video dan audio referensi maksimal 45 detik per file.";
  text="📥 <b>MEDIA REFERENSI</b>\n\n"+(d.last_media_notice?"✅ "+wzEsc(d.last_media_notice)+"\n\n":"")+"Model: <b>"+wzEsc(SML_FAMILY_META[family])+"</b>\n\n"+"Foto: <b>"+d.images.length+"/"+limits.images+"</b> · Video: <b>"+d.videos.length+"/"+limits.videos+"</b> · Audio: <b>"+d.audios.length+"/"+limits.audios+"</b>\n\n"+"📨 <b>CARA MENGIRIM</b>\nKirim foto, video, atau audio satu per satu sesuai kebutuhan model. Setelah selesai, tekan <b>Selesai / Lanjut</b>.\n\n"+"📏 <b>BATAS MEDIA MODEL INI</b>\n• Foto: maksimal <b>"+limits.images+"</b>\n• Video: maksimal <b>"+limits.videos+"</b>\n• Audio: maksimal <b>"+limits.audios+"</b>\n• "+mediaRules+"\n• Ukuran maksimal <b>20 MB per file</b>.\n\n"+(family==="wan3"?"⚠️ WAN 3.0 wajib menggunakan minimal 1 foto.":"Media referensi bersifat opsional.");
  kb={inline_keyboard:[[{text:"✅ Selesai / Lanjut",callback_data:"sml_media_done"},{text:"🗑️ Hapus Terakhir",callback_data:"sml_remove"}],...(s.state.family!=="wan3"?[[{text:"⏭️ Lewati Media",callback_data:"sml_media_skip"}]]:[]),[{text:"✖️ Batal",callback_data:"sml_cancel"},{text:"⬅️ Kembali",callback_data:"sml_back"}]]};
 }else if(s.step==="prompt"){
  const max=Number(s.state.config.prompt_max_chars||14000);
  text="✍️ <b>TULIS PROMPT ADEGAN / GERAKAN</b>\n\n"+"Model: <b>"+wzEsc(SML_FAMILY_META[s.state.family])+"</b>\n\n"+"Tulis apa yang ingin terlihat di video: subjek, aksi/gerakan, suasana, dan gerakan kamera. Tulis jelas dan berurutan.\n\n"+"📨 <b>CARA MENGIRIM</b>\n"+"• Ketik langsung di chat: maksimal <b>4.000 karakter</b>.\n"+"• Prompt lebih panjang: kirim satu file <b>.txt UTF-8</b> (maksimal <b>1 MB</b>).\n\n"+"📏 <b>BATAS KHUSUS MODEL INI</b>\n"+"Maksimal <b>"+max.toLocaleString("id-ID")+" karakter</b>. Bot akan menolak prompt yang melebihi batas ini.\n\n"+"Contoh: “Seorang karakter berjalan perlahan ke depan, kamera mengikuti dari samping, suasana sinematik, gerakan natural.”\n\nKirim teks atau file .txt sekarang.";
 }else if(s.step==="summary"){
  const a=await getAccount(from);if(!a||a.blocked)return send(chat,"Akun tidak aktif.",menuKeyboard);
  const price=Number(s.state.price),admin=a.role==="admin",charged=admin?0:price,enough=admin||a.balance>=price;
  const prompt=String(d.prompt||"");
  const promptInfo=d.prompt_file_name?"📄 <b>Prompt dari file:</b> "+wzEsc(d.prompt_file_name)+"\nSeluruh isi file berhasil dibaca ("+prompt.length.toLocaleString("id-ID")+" karakter).\nIsi prompt lengkap akan digunakan saat generate.":"📝 <b>Prompt:</b> "+(prompt?"Input manual · "+prompt.length.toLocaleString("id-ID")+" karakter":"Tidak diperlukan oleh model.");
  text="🧾 <b>KONFIRMASI GENERATE VIDEO</b>\n\n"+
   "Model: <b>"+wzEsc(SML_FAMILY_META[s.state.family])+"</b>\n"+
   "Resolusi: <b>"+wzEsc(s.state.config.resolution)+"</b>\n"+
   "Harga: <b>"+(admin?"GRATIS ADMIN":"Rp"+price.toLocaleString("id-ID"))+"</b>\n"+
   "Saldo sekarang: <b>Rp"+Number(a.balance).toLocaleString("id-ID")+"</b>\n"+
   "Sisa setelah generate: <b>Rp"+Math.max(0,a.balance-charged).toLocaleString("id-ID")+"</b>\n"+
   "Durasi: <b>"+d.duration+" detik</b>\n"+
   "Rasio: <b>"+wzEsc(d.aspect_ratio)+"</b>\n"+
   "Referensi: <b>"+d.images.length+" foto · "+d.videos.length+" video · "+d.audios.length+" audio</b>\n\n"+promptInfo;
  const note=admin?"\n\n🛡️ Generate admin gratis. Saldo tidak akan dipotong.":enough?"":"\n\n⚠️ <b>Saldo tidak mencukupi.</b> Silakan isi saldo sebelum generate.";
  const footer="\n\nVideo hanya akan dibuat setelah tombol konfirmasi ditekan.";
  text+=note+footer;
  kb={inline_keyboard:[...(enough?[[{text:"✅ KONFIRMASI GENERATE",callback_data:"sml_confirm"}]]:[]),[{text:"⬅️ Kembali",callback_data:"sml_back"},{text:"✖️ Batal",callback_data:"sml_cancel"}],...(!enough?[[{text:"➕ Isi Saldo",callback_data:"menu_topup"}]]:[])]};
 }
 await smlPut(Number(from.id),chat,s.user_id,s.model_id,s.step,s.state);
 const rendered=await renderMenu(chat,Number(s.state.message_id||0)||undefined,text,kb);
 if(rendered?.message_id)s.state.message_id=rendered.message_id;
 await smlPut(Number(from.id),chat,s.user_id,s.model_id,s.step,s.state);return rendered;
}
async function smlStart(chat:number,from:any,family:string,messageId?:number){
 if(!(await requireVideoCredit(chat,from,messageId)))return;
 const a=await getAccount(from);if(!a||a.blocked)return send(chat,"Akun belum aktif.",menuKeyboard);
  const familyRows=(await smlRows()).filter((r:any)=>r.config?.family===family).sort((x:any,y:any)=>Number(x.credits_per_generation)-Number(y.credits_per_generation));
  if(!familyRows.length)return send(chat,"Model belum aktif.",menuKeyboard);
  const introRow=familyRows[0];
   await wzDel(Number(from.id));
   const s={user_id:a.userId,model_id:"sml:"+family,step:"intro",state:{family,variant_label:SML_FAMILY_META[family],price:Number(introRow.credits_per_generation),config:introRow.config||{},data:{images:[],videos:[],audios:[],media_order:[]},idempotency_key:crypto.randomUUID(),message_id:messageId||null}};
   return smlRender(chat,from,s);
}
function smlCustomerError(value:any) {
 const raw=String(value||"").toLowerCase();
 if(/saldo.{0,30}(tidak cukup|kurang)/i.test(raw))return "Saldo kamu tidak cukup untuk model ini.";
 if(/prompt.{0,40}(maksimal|panjang|kosong)/i.test(raw))return "Prompt belum sesuai batas karakter model.";
 if(/resolusi|durasi|rasio|foto|video referensi|audio referensi|format media|lampiran|media/i.test(raw))return "Input belum sesuai ketentuan model. Periksa durasi, resolusi, rasio, dan media yang dikirim.";
 if(/model_not_allowed|model.{0,60}(inactive|disabled|not found|tidak aktif|tidak ditemukan)/i.test(raw))return "Model yang dipilih belum tersedia. Silakan pilih model lain.";
 if(/insufficient_balance|insufficient_credits|api.key|unauthorized|invalid_api_key|provider|sml/i.test(raw))return "Layanan video sedang tidak tersedia untuk sementara. Saldo yang terpotong akan dikembalikan otomatis jika proses gagal.";
 return "Generate belum dapat dimulai. Input kamu tetap tersimpan; coba lagi beberapa saat.";
}
async function smlSubmit(chat:number,from:any,s:any){
 const payload={prompt:s.state.data.prompt,duration:Number(s.state.data.duration),resolution:String(s.state.config.resolution),aspect_ratio:String(s.state.data.aspect_ratio),images:s.state.data.images,videos:s.state.data.videos.map((x:any)=>({marker:x.marker,duration:Number(x.duration||0)})),audios:s.state.data.audios.map((x:any)=>typeof x==="string"?x:({marker:x.marker,duration:Number(x.duration||0)}))};
 let res:any,out:any;
 try {
  res=await fetch(BOT_RENNN_PUBLIC_URL+"/api/internal/sml-generator",{method:"POST",headers:{Authorization:"Bearer "+SERVICE,"Content-Type":"application/json"},body:JSON.stringify({user_id:s.user_id,chat_id:chat,model:s.state.variant_model,payload,idempotency_key:s.state.idempotency_key})});
  out=await res.json().catch(()=>({}));
 } catch {
  await smlPut(Number(from.id),chat,s.user_id,s.model_id,"summary",s.state);
  return send(chat,"❌ Koneksi layanan video terputus. Input kamu tetap disimpan. Tekan Coba Lagi beberapa saat lagi.",{inline_keyboard:[[{text:"🔄 COBA LAGI",callback_data:"sml_retry"}],[{text:"⬅️ KEMBALI",callback_data:"sml_back"},{text:"✖️ BATAL",callback_data:"sml_cancel"}]]});
 }
 if(!res.ok||out.ok===false){await smlPut(Number(from.id),chat,s.user_id,s.model_id,"summary",s.state);return send(chat,"❌ "+wzEsc(smlCustomerError(out.error)),{inline_keyboard:[[{text:"🔄 COBA LAGI",callback_data:"sml_retry"}],[{text:"⬅️ KEMBALI",callback_data:"sml_back"},{text:"✖️ BATAL",callback_data:"sml_cancel"}]]});}
 if(out.pending_retry)return send(chat,"⏳ Permintaan belum terkonfirmasi. Tekan Coba Lagi; permintaan yang sama tidak akan ditagih dua kali.",{inline_keyboard:[[{text:"🔄 COBA LAGI",callback_data:"sml_retry"}],[{text:"⬅️ KEMBALI",callback_data:"sml_back"},{text:"✖️ BATAL",callback_data:"sml_cancel"}]]});
 await smlDel(Number(from.id));
 return renderMenu(chat,Number(s.state.message_id||0)||undefined,"⏳ <b>GENERATE SEDANG DIPROSES</b>\nModel: "+wzEsc(SML_FAMILY_META[s.state.family])+"\nHasil akan dikirim otomatis setelah selesai.",{inline_keyboard:[[{text:"🏠 MENU UTAMA",callback_data:"menu"}]]});
}
async function smlAction(chat:number,from:any,action:string,messageId?:number){
 const uid=Number(from.id);
 if(action.startsWith("sml_pick_"))return smlStart(chat,from,action.slice(9),messageId);
 const s=await smlGet(uid);if(!s)return send(chat,"Sesi generate sudah berakhir. Pilih model lagi.",menuKeyboard);const d=s.state.data;
  if(action==="sml_cancel"){await smlDel(uid);return renderMenu(chat,messageId,"Generate dibatalkan. Saldo tidak dipotong.",menuKeyboard);}
  if(action==="sml_back_models"){return showCombinedVideoCategories(chat,messageId);}if(action==="sml_start"){if(s.step!=="intro")return send(chat,"Sesi model tidak valid. Pilih model kembali.",menuKeyboard);return smlRender(chat,from,s,"resolution");}if(action==="sml_back"){if(s.step==="intro")return showCombinedVideoCategories(chat,messageId);const prev=s.step==="summary"?"prompt":s.step==="prompt"?"media":s.step==="media"?"ratio":s.step==="ratio"?"duration":s.step==="duration"?"resolution":"prompt";return smlRender(chat,from,s,prev);}
 if(action.startsWith("sml_res_")){
  const id=action.slice(8),row=(await smlRows()).find((r:any)=>r.model===id&&r.config?.family===s.state.family);if(!row)return send(chat,"Pilihan resolusi tidak aktif.",menuKeyboard);
  s.state.variant_model=id;s.state.config=row.config;s.state.price=Number(row.credits_per_generation);s.state.variant_label=String(row.label||SML_FAMILY_META[s.state.family]+" "+String(row.config?.resolution||"")).trim();return smlRender(chat,from,s,"duration");
 }
 if(action.startsWith("sml_dur_")){const n=Number(action.slice(8)),opts=Array.isArray(s.state.config.duration_options)?s.state.config.duration_options.map(Number):[],min=Number(s.state.config.duration_min??5),max=Number(s.state.config.duration_max??30);if(!Number.isInteger(n)||(opts.length?!opts.includes(n):n<min||n>max))return send(chat,"Durasi tidak didukung model ini.",smlNavKeyboard);d.duration=n;s.state.data=d;return smlRender(chat,from,s,"ratio");}
 if(action.startsWith("sml_ratio_")){const v=action.slice(10).replace(/_/g,":"),actual=v.toLowerCase()==="adaptive"?"Adaptive":v;const opts=(s.state.config.aspect_ratio_options||[]).map((x:any)=>String(x).toLowerCase());if(opts.length&&!opts.includes(actual.toLowerCase()))return send(chat,"Rasio tidak didukung.",smlNavKeyboard);d.aspect_ratio=actual;s.state.data=d;return smlRender(chat,from,s,"media");}
 if(action==="sml_media_done"||action==="sml_media_skip"){if(s.state.family==="wan3"&&!d.images.length)return send(chat,"WAN 3.0 wajib menggunakan minimal 1 foto.",smlNavKeyboard);return smlRender(chat,from,s,"prompt");}
 if(action==="sml_remove"){const order=Array.isArray(d.media_order)?d.media_order:[];const last=order.pop();if(last==="audio"&&d.audios.length)d.audios.pop();else if(last==="video"&&d.videos.length)d.videos.pop();else if(last==="image"&&d.images.length)d.images.pop();else if(d.audios.length)d.audios.pop();else if(d.videos.length)d.videos.pop();else if(d.images.length)d.images.pop();d.media_order=order;s.state.data=d;return smlRender(chat,from,s,"media");}
 if(action==="sml_confirm"||action==="sml_retry"){if(s.step!=="summary")return send(chat,"Ringkasan tidak valid.",menuKeyboard);return smlSubmit(chat,from,s);}
 return smlRender(chat,from,s);
}
async function smlMedia(m:any,s:any){
 const d=s.state.data;let kind="",fid="",duration=0;
 if(m.photo?.length){kind="image";fid=m.photo[m.photo.length-1].file_id;}
 else if(m.video){kind="video";fid=m.video.file_id;duration=Number(m.video.duration||0);}
 else if(m.audio){kind="audio";fid=m.audio.file_id;duration=Number(m.audio.duration||0);}
 else if(m.voice){kind="audio";fid=m.voice.file_id;duration=Number(m.voice.duration||0);}
 else if(m.document&&String(m.document.mime_type||"").toLowerCase().startsWith("image/")){kind="image";fid=m.document.file_id;}
 else if(m.document&&String(m.document.mime_type||"").toLowerCase().startsWith("video/"))return send(m.chat.id,"Kirim video melalui tipe Video Telegram agar durasinya dapat diperiksa.",smlNavKeyboard);
 else if(m.document&&String(m.document.mime_type||"").toLowerCase().startsWith("audio/"))return send(m.chat.id,"Kirim audio melalui tipe Audio Telegram agar durasinya dapat diperiksa.",smlNavKeyboard);
 if(!kind||s.step!=="media")return send(m.chat.id,"Media tidak sesuai langkah yang sedang diminta.",smlNavKeyboard);
 const photo=m.photo?.length?m.photo[m.photo.length-1]:null;
 const mediaSize=Number(m.document?.file_size||m.video?.file_size||m.audio?.file_size||m.voice?.file_size||photo?.file_size||0);
 if(mediaSize>20*1024*1024)return send(m.chat.id,"Ukuran media maksimal 20 MB per file.",smlNavKeyboard);
 if(kind==="audio"&&duration<=0)return send(m.chat.id,"Durasi audio tidak terbaca. Kirim ulang melalui tipe Audio atau Voice Telegram.",smlNavKeyboard);
 const f=s.state.family,limits=f==="happywan"||f==="happywan_prime"?{images:50,videos:10,audios:10}:f==="wan3"?{images:10,videos:5,audios:5}:(f==="seedance_vip"||f==="seedance_26")?{images:30,videos:10,audios:10}:(f==="seedance_flash"||f==="seedance_26_flash")?{images:10,videos:5,audios:5}:{images:10,videos:10,audios:10};
 if(kind==="image"&&d.images.length>=limits.images)return send(m.chat.id,"Batas foto tercapai.",smlNavKeyboard);
 if(kind==="video"&&d.videos.length>=limits.videos)return send(m.chat.id,"Batas video tercapai.",smlNavKeyboard);
 if(kind==="audio"&&d.audios.length>=limits.audios)return send(m.chat.id,"Batas audio tercapai.",smlNavKeyboard);
 if(kind==="video"&&(f==="happywan"||f==="happywan_prime")&&duration>45)return send(m.chat.id,"Video referensi HappyWan maksimal 45 detik per file.",smlNavKeyboard);
 if(kind==="audio"&&(f==="happywan"||f==="happywan_prime")&&duration>45)return send(m.chat.id,"Audio referensi HappyWan maksimal 45 detik per file.",smlNavKeyboard);
 if(kind==="video"&&f==="wan3"&&d.videos.reduce((a:number,x:any)=>a+Number(x.duration||0),0)+duration>15)return send(m.chat.id,"Total video referensi WAN 3.0 maksimal 15 detik.",smlNavKeyboard);
 if(kind==="video"&&(f==="seedance_vip"||f==="seedance_flash"||f==="seedance_26"||f==="seedance_26_flash")&&(duration>30||d.videos.reduce((a:number,x:any)=>a+Number(x.duration||0),0)+duration>30))return send(m.chat.id,"Total video referensi Seedance maksimal 30 detik.",smlNavKeyboard);
 const marker="tgfile:"+kind+":"+fid;
 if(kind==="image")d.images.push(marker);else if(kind==="video")d.videos.push({marker,duration});else d.audios.push({marker,duration});if(!Array.isArray(d.media_order))d.media_order=[];d.media_order.push(kind);const kindLabel=kind==="image"?"Foto":kind==="video"?"Video":"Audio";const count=kind==="image"?d.images.length:kind==="video"?d.videos.length:d.audios.length;d.last_media_notice=kindLabel+" referensi diterima ("+count+" tersimpan).";
 s.state.data=d;
 // Pindahkan panel upload ke bawah media terbaru.
 const previousPanel=Number(s.state.message_id||0);
 if(previousPanel){try{await telegram("deleteMessage",{chat_id:m.chat.id,message_id:previousPanel});}catch(e){console.warn("[SML_MEDIA] panel lama tidak dapat dihapus:",String(e));}}
 s.state.message_id=null;
 await smlPut(Number(m.from.id),m.chat.id,s.user_id,s.model_id,s.step,s.state);
 return smlRender(m.chat.id,m.from,s,"media");
}
async function smlTextInput(m:any,s:any,textOverride?:string,isFile=false){
 const value=String(textOverride??m.text??"");
 if(s.step==="duration"){if(!/^\\d{1,2}$/.test(value.trim()))return send(m.chat.id,"Kirim angka durasi 5 sampai 30.",smlNavKeyboard);const n=Number(value.trim());if(n<5||n>30)return send(m.chat.id,"Durasi harus 5–30 detik.",smlNavKeyboard);s.state.data.duration=n;return smlRender(m.chat.id,m.from,s,"ratio");}
 if(s.step!=="prompt")return send(m.chat.id,"Ikuti instruksi yang tampil.",smlNavKeyboard);
 const max=Number(s.state.config.prompt_max_chars||14000),count=Array.from(value).length;
 if(!value.trim()||count>max)return send(m.chat.id,"Prompt kosong atau melebihi batas "+max.toLocaleString("id-ID")+" karakter.",smlNavKeyboard);
 if(!isFile&&count>4000)return send(m.chat.id,"Teks chat maksimal 4.000 karakter. Kirim file .txt UTF-8 untuk prompt lebih panjang.",smlNavKeyboard);
 s.state.data.prompt=value;return smlRender(m.chat.id,m.from,s,"summary");
}
async function smlTextFile(m:any,s:any){try{if(s.step!=="prompt")throw new Error("File .txt hanya bisa dikirim saat langkah prompt.");const p=await readTelegramTxtDocument(m.document);return smlTextInput({...m,text:p},s,p,true);}catch(e){return send(m.chat.id,"❌ "+wzEsc(String(e).slice(0,250)),smlNavKeyboard);}}
async function smlCheck(chat:number){
 try{const r=await fetch(BOT_RENNN_PUBLIC_URL+"/api/internal/sml-generator",{method:"POST",headers:{Authorization:"Bearer "+SERVICE,"Content-Type":"application/json"},body:JSON.stringify({mode:"preflight"})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok)return send(chat,"❌ <b>LAYANAN VIDEO BELUM TERHUBUNG</b>\nPemeriksaan koneksi gagal. Periksa konfigurasi admin.",adminKeyboard);const lines=Object.entries(d.prices||{}).map(([k,v])=>k+": "+JSON.stringify(v)).join("\n");return send(chat,"✅ <b>LAYANAN VIDEO TERHUBUNG</b>\nSaldo layanan: Rp"+Number(d.balance||0).toLocaleString("id-ID")+"\nRelay media: "+(d.media_relay_ready?"Siap":"Belum siap")+"\n\n"+wzEsc(lines.slice(0,2500)),adminKeyboard);}catch(e){return send(chat,"❌ Pemeriksaan koneksi gagal.",adminKeyboard);}
}

async function processTelegramWebhook(req: Request, parsedUpdate?: any) {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname.endsWith("/setup")) {
    if (req.headers.get("x-setup-secret") !== SECRET) return new Response("Unauthorized", { status: 401 });
    try {
      const webhookUrl = process.env.TELEGRAM_WEBHOOK_URL || "https://bot-rennn.kosting.my.id/api/telegram/webhook";
      const result = await telegram("setWebhook", { url: webhookUrl, secret_token: SECRET, allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
      return new Response(JSON.stringify({ ok: true, webhook_set: result, webhook_url: webhookUrl }), { headers: { "content-type": "application/json" } });
    } catch (e) {
      return new Response(JSON.stringify({ ok: false, error: String(e) }), { status: 500, headers: { "content-type": "application/json" } });
    }
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (req.headers.get("x-telegram-bot-api-secret-token") !== SECRET) return new Response("Unauthorized", { status: 401 });
  if (!menuReady) {
    try { await configureBotMenu(); menuReady = true; }
    catch (menuError) { console.error("telegram menu setup failed", menuError); }
  }
  try {
    const update = parsedUpdate ?? await req.json();
    if (update.callback_query) {
      const q = update.callback_query;
      await telegram("answerCallbackQuery", { callback_query_id: q.id });
      if (q.data === "check_membership") {
        const joined = await requireMember(q.message.chat.id, q.from);
        if (joined) await showMenu(q.message.chat.id, q.from, q.message.message_id);
      } else if(q.data?.startsWith("sml_")) { const joined=await isMember(Number(q.from.id)).catch(()=>false); if(!joined)await showJoin(q.message.chat.id); else await smlAction(q.message.chat.id,q.from,q.data,q.message.message_id); } else if(q.data?.startsWith("wz_")) { const joined=await isMember(Number(q.from.id)).catch(()=>false); if(!joined)await showJoin(q.message.chat.id); else if(q.data.startsWith("wz_start_"))await wzStart(q.message.chat.id,q.from,q.data.slice(9)); else await wzAction(q.message.chat.id,q.from,q.data,q.message.message_id); } else if (q.data?.startsWith("menu_") || q.data?.startsWith("admin_") || q.data?.startsWith("modelpick_") || q.data?.startsWith("topup_") || q.data?.startsWith("affiliate_") || q.data === "menu") {
        const joined = await isMember(Number(q.from.id)).catch(() => false);
        if (!joined) await showJoin(q.message.chat.id);
        else await handleAction(q.message.chat.id, q.from, q.data, q.message.message_id);
      }
    } else if (update.message) {
      const m = update.message;
      if (typeof m.text !== "string") {
        if (m.photo?.length || m.video || m.audio || m.voice || m.document) {
          const joined = await isMember(Number(m.from.id)).catch(() => false);
          if (!joined) await showJoin(m.chat.id);
          else {
            const acc = await getAccount(m.from);
            if (!acc) {
              const activated = await requireMember(m.chat.id, m.from);
              if (activated) await showMenu(m.chat.id, m.from);
            } else if (acc.blocked) {
              await send(m.chat.id, "⛔ Akun kamu sedang dinonaktifkan. Hubungi admin.");
            } else {
              const active = await getActiveGeneratorSession(Number(m.from.id));
              if (!active) await send(m.chat.id, "Belum ada sesi generate aktif. Buka menu 🎬 GENERATE VIDEO dan pilih model terlebih dahulu.", menuKeyboard);
              else if (active.type === "sml") {
                if (m.document && /\\.txt$/i.test(String(m.document.file_name || ""))) await smlTextFile(m, active.session);
                else await smlMedia(m, active.session);
              } else {
                const session = active.session;
                if (m.document && /\\.txt$/i.test(String(m.document.file_name || ""))) {
                  try {
                    if (session.step !== "prompt") throw new Error("File .txt hanya bisa dikirim saat bot meminta prompt.");
                    const fullPrompt = await readTelegramTxtDocument(m.document);
                    session.state.data.prompt_file_name = String(m.document.file_name || "prompt.txt");
                    await wzTextInput({ ...m, text: fullPrompt }, session, fullPrompt, true);
                  } catch (fileError) {
                    await send(m.chat.id, "❌ " + wzEsc(customerSafeError(fileError)) + "\\nKirim file .txt UTF-8 maksimal 1 MB saat langkah prompt.", wzCancel);
                  }
                } else {
                  // The wizard confirms receipt only after validation and storage succeed.
                  await wzMedia(m, session);
                }
              }
            }
          }
        }
      } else {
      const activeTextSession = await getActiveGeneratorSession(Number(m.from.id));
      if (activeTextSession && !m.text.trim().startsWith("/")) {
        if (activeTextSession.type === "sml") await smlTextInput(m, activeTextSession.session);
        else await wzTextInput(m, activeTextSession.session);
      } else {
      const parts = m.text.trim().split(/\s+/);
      const command = parts[0].split("@")[0].toLowerCase();
      if (command === "/start") {
        if (m.chat.type === "private") await clearPreviousBotMessages(m.chat.id);
        const startArg = String(parts[1] || "");
        if (startArg.startsWith("ref_")) await savePendingReferral(Number(m.from.id), startArg.slice(4));
        const joined = await requireMember(m.chat.id, m.from);
        if (joined) await showMenu(m.chat.id, m.from);
      } else {
        const joined = await isMember(Number(m.from.id)).catch(() => false);
        if (!joined) await showJoin(m.chat.id);
        else {
          const acc = await getAccount(m.from);
          if (!acc) {
            const activated = await requireMember(m.chat.id, m.from);
            if (activated) await showMenu(m.chat.id, m.from);
          } else if (acc.blocked) await send(m.chat.id, "⛔ Akun kamu sedang dinonaktifkan. Hubungi admin.");
          else if (command === "/smlcheck") { if (!(await isTelegramAdmin(Number(m.from.id)))) await send(m.chat.id, "⛔ Pemeriksaan koneksi hanya untuk admin."); else await smlCheck(m.chat.id); }
          else if (command === "/posbotcheck") {
            if (!(await isTelegramAdmin(Number(m.from.id)))) await send(m.chat.id, "⛔ Pemeriksaan koneksi hanya untuk admin.");
            else {
              await send(m.chat.id, "🔎 Memeriksa koneksi layanan generator. Tidak ada saldo yang dipotong dan tidak ada video dibuat...");
              try {
                const check = await fetch(BOT_RENNN_PUBLIC_URL + "/api/internal/posbot-generator", {
                  method: "POST",
                  headers: { Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" },
                  body: JSON.stringify({ mode: "preflight" })
                });
                const result = await check.json().catch(() => ({}));
                if (check.ok && result.ok) await send(m.chat.id,
                  "✅ <b>LAYANAN GENERATOR TERHUBUNG</b>\\nAPI Key terbaca: Ya\\nEndpoint models: OK\\nEndpoint balance: OK\\nModel disetujui ditemukan: " + result.approved_models_found + "/" + result.approved_models_total + "\\nWaktu: " + result.checked_at);
                else await send(m.chat.id, "❌ <b>LAYANAN GENERATOR BELUM TERHUBUNG</b>\\n" + customerSafeError(result.error || "Pemeriksaan gagal."));
              } catch (e) { await send(m.chat.id, "❌ Pemeriksaan gagal: " + customerSafeError(e)); }
            }
          }
          else if (command === "/saldo") await handleAction(m.chat.id, m.from, "menu_balance");
          else if (command === "/menu") await showMenu(m.chat.id, m.from);
          else if (command === "/topup") {
            if (parts.length === 1) await handleAction(m.chat.id, m.from, "menu_topup");
            else await createTopup(m.chat.id, m.from, parts.slice(1));
          }
          else if (command === "/generate") await handleAction(m.chat.id, m.from, "menu_generate");
          else if (command === "/riwayat") await handleAction(m.chat.id, m.from, "menu_history");
          else if (command === "/download") await handleAction(m.chat.id, m.from, "menu_download");
          else if (command === "/akun") await handleAction(m.chat.id, m.from, "menu_account");
          else if (command === "/bantuan" || command === "/help") await handleAction(m.chat.id, m.from, "menu_help");
          else if (command === "/admin") {
            if (!(await isTelegramAdmin(Number(m.from.id)))) await send(m.chat.id, "⛔ Khusus admin.");
            else await renderMenu(m.chat.id, undefined, "🛠️ <b>PANEL ADMIN BOT RENNN</b>\nAkses khusus pemilik BOT RENNN.\n\nPilih fitur admin:", adminKeyboard);
          }
          else await showMenu(m.chat.id, m.from);
        }
      }
      }
      }
    }
    return new Response("ok", { status: 200 });
  } catch (e) {
    console.error("telegram webhook error", e);
    return new Response("Internal error", { status: 500 });
  }
}

// Acknowledge Telegram updates immediately, then process heavier work after
// the HTTP response so Telegram does not wait for database/provider operations.
export async function POST(req: Request) {
  const url = new URL(req.url);
  if (url.pathname.endsWith("/setup")) return processTelegramWebhook(req);
  if (req.headers.get("x-telegram-bot-api-secret-token") !== SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Read and parse the Telegram body exactly once, before scheduling background work.
  // Cloning/consuming the Request body inside after() can produce an empty stream
  // on some runtimes, which caused "Unexpected end of JSON input".
  let update: any;
  try {
    const rawBody = await req.text();
    if (!rawBody.trim()) {
      console.error("telegram webhook received an empty update body");
      return new Response("ok", { status: 200 });
    }
    update = JSON.parse(rawBody);
    if (!update || typeof update !== "object" || Array.isArray(update)) {
      return new Response("Invalid update", { status: 400 });
    }
  } catch (error) {
    console.error("telegram webhook received invalid JSON", String(error));
    return new Response("Invalid update", { status: 400 });
  }

  after(async () => {
    const result = await processTelegramWebhook(req, update);
    if (!result.ok) console.error("telegram background update returned", result.status);
  });
  return new Response("ok", { status: 200 });
}
