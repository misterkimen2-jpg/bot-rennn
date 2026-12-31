"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createBrowserClient } from "@/lib/browser-db";

type Row = Record<string, any>;
type TabKey = "overview" | "users" | "topups" | "affiliate" | "generator" | "pricing" | "jobs" | "transactions" | "telegram" | "broadcast" | "settings";
type Profile = { id: string; display_name: string | null; role: string; status: string };
type CreditMode = "add" | "subtract" | "topup";
const nav: { id: TabKey; label: string; icon: string }[] = [
  { id: "overview", label: "Ringkasan", icon: "⌂" },
  { id: "users", label: "Pelanggan", icon: "♙" },
  { id: "topups", label: "Top Up", icon: "＋" },
  { id: "affiliate", label: "Affiliate", icon: "🎁" },
  { id: "generator", label: "Generator AI", icon: "✧" },
  { id: "pricing", label: "Harga Generator", icon: "◇" },
  { id: "jobs", label: "Riwayat Video", icon: "▣" },
  { id: "transactions", label: "Transaksi Rupiah", icon: "⇄" },
  { id: "telegram", label: "Akun Telegram", icon: "◉" },
  { id: "broadcast", label: "Pesan Telegram", icon: "✉" },
  { id: "settings", label: "Pengaturan", icon: "⚙" }
];
const db: any = createBrowserClient();
const tableByTab: Partial<Record<TabKey, string>> = {
  users: "profiles", topups: "topup_requests", pricing: "generation_pricing",
  jobs: "generation_jobs", transactions: "credit_transactions",
  telegram: "telegram_accounts", settings: "platform_settings"
};
const columns: Record<string, string[]> = {
  topup_requests: ["created_at", "customer_name", "amount_idr", "credits_requested", "payment_method", "payment_reference", "proof_url", "status", "admin_note"],
  generation_pricing: ["provider", "label", "model", "credits_per_generation", "enabled", "config"],
  generation_jobs: ["created_at", "user_id", "platform", "model_display_label", "prompt", "status", "credits_charged", "result_url", "error_message"],
  credit_transactions: ["created_at", "user_id", "transaction_type", "amount", "balance_after", "description"],
  platform_settings: ["key", "value", "description", "updated_at"],
  telegram_accounts: ["telegram_first_name", "telegram_last_name", "telegram_username", "telegram_user_id", "user_id", "linked_at"]
};
const titles: Record<string, string> = {
  customer_name: "Pelanggan", user_id: "ID Pelanggan", amount_idr: "Nominal", credits_requested: "Saldo Rupiah masuk", model_display_label: "Nama model",
  payment_method: "Metode", payment_reference: "Referensi", proof_url: "Bukti bayar", status: "Status",
  admin_note: "Catatan admin", label: "Nama model", provider: "Integrasi internal (admin)", model: "ID internal model",
  credits_per_generation: "Harga (Rp)", enabled: "Aktif", config: "Spesifikasi input/output", platform: "Platform", prompt: "Prompt",
  credits_charged: "Biaya (Rp)", result_url: "Hasil", error_message: "Pesan error",
  transaction_type: "Jenis transaksi", amount: "Perubahan", balance_after: "Saldo akhir",
  description: "Keterangan", key: "Kunci", value: "Nilai", updated_at: "Diperbarui",
  telegram_first_name: "Nama depan Telegram", telegram_last_name: "Nama belakang Telegram", telegram_username: "Username Telegram", telegram_user_id: "ID Telegram", linked_at: "Terhubung",
  created_at: "Tanggal"
};
const money = (v: any) => "Rp" + Number(v || 0).toLocaleString("id-ID");
const number = (v: any) => Number(v || 0).toLocaleString("id-ID");
const date = (v: any) => v ? new Date(v).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "—";
const val = (v: any): string => v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);
const walletBalance = (row: Row) => Number(Array.isArray(row.wallets) ? row.wallets[0]?.balance : row.wallets?.balance || 0);

export default function Home() {
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);

  const [notice, setNotice] = useState("");
  const [noticeType, setNoticeType] = useState<"success" | "error">("success");
  const [tab, setTab] = useState<TabKey>("overview");
  const [rows, setRows] = useState<Row[]>([]);
  const [stats, setStats] = useState({ users: 0, topups: 0, pending: 0, jobs: 0, transactions: 0, credits: 0 });
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState("");
  const [creditCustomer, setCreditCustomer] = useState<Row | null>(null);
  const [creditMode, setCreditMode] = useState<CreditMode>("add");
  const [creditAmount, setCreditAmount] = useState("");
  const [creditReason, setCreditReason] = useState("");
  const [creditSaving, setCreditSaving] = useState(false);
  const [pricingEditor, setPricingEditor] = useState<Row | null>(null);
  const [pricingAmount, setPricingAmount] = useState("");
  const [pricingLabel, setPricingLabel] = useState("");
  const [broadcastText, setBroadcastText] = useState("");
  const [broadcastBusy, setBroadcastBusy] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState<any>(null);
  const [pricingSaving, setPricingSaving] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const notify = (message: string, type: "success" | "error" = "success") => { setNotice(message); setNoticeType(type); };
  const loadAdmin = useCallback(async (userId: string) => {
    if (!db) return;
    const { data, error } = await db.from("profiles").select("id,display_name,role,status").eq("id", userId).maybeSingle();
    if (error || !data || data.role !== "admin" || data.status !== "active") {
      await db.auth.signOut(); setSession(null); setProfile(null);
      notify(error ? "Pemeriksaan akses gagal: " + error.message : "Akun ini tidak memiliki akses admin aktif.", "error");
      return;
    }
    setProfile(data as Profile);
  }, []);
  useEffect(() => {
    if (!db) return;
    let alive = true;
    db.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      if (data.session?.user) void loadAdmin(data.session.user.id);
    });
    const { data: listener } = db.auth.onAuthStateChange((_event, next) => {
      if (!alive) return;
      setSession(next);
      if (next?.user) window.setTimeout(() => { if (alive) void loadAdmin(next.user.id); }, 0);
      else setProfile(null);
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, [loadAdmin]);

  const loadStats = useCallback(async () => {
    if (!db || !profile) return;
    const [u, t, p, j, tx, w] = await Promise.all([
      db.from("profiles").select("id", { count: "exact", head: true }).eq("role", "user"),
      db.from("topup_requests").select("id", { count: "exact", head: true }),
      db.from("topup_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      db.from("generation_jobs").select("id", { count: "exact", head: true }),
      db.from("credit_transactions").select("id", { count: "exact", head: true }),
      db.from("wallets").select("balance")
    ]);
    setStats({
      users: u.count || 0, topups: t.count || 0, pending: p.count || 0,
      jobs: j.count || 0, transactions: tx.count || 0,
      credits: (w.data || []).reduce((sum: number, item: Row) => sum + Number(item.balance || 0), 0)
    });
  }, [profile]);

  const loadTable = useCallback(async (target: TabKey) => {
    if (!db || !profile) return;
    const table = tableByTab[target];
    if (!table) { setRows([]); return; }
    setLoading(true);
    let query: any;
    if (table === "profiles") query = db.from(table).select("id,display_name,role,status,created_at,wallets(balance),telegram_accounts(telegram_username,telegram_first_name,telegram_last_name)").eq("role", "user").order("created_at", { ascending: false }).limit(500);
    else if (table === "topup_requests") query = db.from(table).select("*,profiles!topup_requests_user_id_fkey(display_name,telegram_accounts(telegram_username))").order("created_at", { ascending: false }).limit(500);
    else if (table === "generation_pricing") query = db.from(table).select("*").order("credits_per_generation", { ascending: true }).limit(500);
    else query = db.from(table).select("*").order(table === "platform_settings" ? "key" : table === "telegram_accounts" ? "linked_at" : "created_at", { ascending: false }).limit(500);
    const { data, error } = await query;
    if (error) { setRows([]); notify("Gagal memuat data: " + error.message, "error"); }
    else {
      const modelNames: Record<string, string> = {};
      const jobProfiles: Record<string, Row> = {};
      const jobTelegram: Record<string, Row> = {};
      if (table === "generation_jobs") {
        const [catalog, profilesResult, telegramResult] = await Promise.all([
          db.from("generation_pricing").select("model,label,provider"),
          db.from("profiles").select("id,display_name").in("id", [...new Set((data || []).map((r: Row) => r.user_id).filter(Boolean))]),
          db.from("telegram_accounts").select("user_id,telegram_username,telegram_first_name,telegram_last_name").in("user_id", [...new Set((data || []).map((r: Row) => r.user_id).filter(Boolean))])
        ]);
        for (const modelRow of catalog.data || []) modelNames[String(modelRow.model)] = String(modelRow.label || modelRow.model);
        for (const p of profilesResult.data || []) jobProfiles[String(p.id)] = p;
        for (const a of telegramResult.data || []) jobTelegram[String(a.user_id)] = a;
      }
      const normalized = (data || []).map((r: Row) => {
        const account = table === "topup_requests" ? r.profiles : r;
        const telegram = account?.telegram_accounts;
        const telegramAccount = Array.isArray(telegram) ? telegram[0] : telegram;
        const username = table === "generation_jobs" ? jobTelegram[String(r.user_id)]?.telegram_username : telegramAccount?.telegram_username;
        const firstName = table === "generation_jobs" ? jobTelegram[String(r.user_id)]?.telegram_first_name : telegramAccount?.telegram_first_name;
        const lastName = table === "generation_jobs" ? jobTelegram[String(r.user_id)]?.telegram_last_name : telegramAccount?.telegram_last_name;
        const telegramDisplayName = [firstName, lastName].filter(Boolean).join(" ").trim();
        const displayName = table === "generation_jobs" ? jobProfiles[String(r.user_id)]?.display_name : account?.display_name;
        if (table === "topup_requests") return { ...r, customer_name: telegramDisplayName || displayName || (username ? (String(username).startsWith("@") ? username : "@" + username) : "Pelanggan") };
        if (table === "generation_jobs") return { ...r, display_name: displayName || null, telegram_username: username || null, telegram_display_name: telegramDisplayName || null, model_display_label: modelNames[String(r.model || "")] || r.model_label || "Model lama" };
        return { ...r, telegram_username: username || null, telegram_first_name: firstName || null, telegram_last_name: lastName || null, telegram_display_name: telegramDisplayName || null };
      });
      let withVideoUrls = normalized;
      if (table === "generation_jobs") {
        const { data: gallery, error: galleryError } = await db.functions.invoke("admin-video-gallery", {
          body: { job_ids: normalized.map((r: Row) => r.id) }
        });
        if (!galleryError && gallery?.items) {
          const signedById: Record<string, string> = {};
          for (const item of gallery.items) signedById[String(item.job_id)] = String(item.video_url);
          withVideoUrls = normalized.map((r: Row) => ({ ...r, admin_video_url: signedById[String(r.id)] || null }));
        } else {
          withVideoUrls = normalized.map((r: Row) => ({ ...r, admin_video_url: null }));
        }
      }
      setRows(withVideoUrls); setPage(1); setNotice("");
    }
    setLoading(false);
  }, [profile]);

  useEffect(() => { if (profile) { void loadStats(); if (tab !== "overview" && tab !== "generator") void loadTable(tab); } }, [profile, tab, loadStats, loadTable]);
  async function sendLogin(event: FormEvent) {
    event.preventDefault();
    if (!db || !password) return;
    setSending(true); setNotice("");
    const { error } = await db.auth.signInWithPassword({ password });
    setSending(false);
    if (error) notify("Login admin gagal: " + error.message, "error");
    else { setPassword(""); notify("Login berhasil. Memuat panel admin."); }
  }
  async function signOut() { if (!db) return; await db.auth.signOut(); setSession(null); setProfile(null); setRows([]); setTab("overview"); }
  async function runRpc(name: string, args: Row, success: string) {
    if (!db) return false;
    setBusyId(name); setNotice("");
    const { error } = await db.rpc(name, args);
    setBusyId("");
    if (error) { notify(error.message, "error"); return false; }
    notify(success);
    await loadStats();
    if (tab !== "overview") await loadTable(tab);
    return true;
  }
  function openCredit(row: Row, mode: CreditMode) {
    setCreditCustomer(row); setCreditMode(mode); setCreditAmount("");
    setCreditReason(mode === "topup" ? "Top-up manual dikonfirmasi admin" : mode === "add" ? "Penambahan saldo Rupiah oleh admin" : "Penyesuaian saldo Rupiah oleh admin");
  }
  async function submitCredit(event: FormEvent) {
    event.preventDefault();
    if (!creditCustomer) return;
    const n = Number(creditAmount);
    if (!Number.isSafeInteger(n) || n <= 0) { notify("Nominal Rupiah harus angka bulat lebih dari nol.", "error"); return; }
    if (creditMode === "subtract" && n > walletBalance(creditCustomer)) { notify("Saldo Rupiah pelanggan tidak mencukupi.", "error"); return; }
    setCreditSaving(true);
    const description = creditReason.trim() || (creditMode === "topup" ? "Top-up manual dikonfirmasi admin" : creditMode === "add" ? "Penambahan saldo Rupiah admin" : "Pengurangan saldo Rupiah admin");
    const result = creditMode === "topup"
      ? await db!.rpc("admin_manual_topup", { p_user_id: creditCustomer.id, p_credits: n, p_description: description })
      : await db!.rpc("admin_adjust_credits", { p_user_id: creditCustomer.id, p_amount: creditMode === "add" ? n : -n, p_description: description });
    setCreditSaving(false);
    if (result.error) { notify(result.error.message, "error"); return; }
    setCreditCustomer(null);
    notify(creditMode === "topup" ? "Top-up manual dicatat, saldo ditambahkan, dan komisi referral diproses otomatis." : creditMode === "add" ? "Saldo Rupiah berhasil ditambahkan." : "Saldo Rupiah berhasil dikurangi.");
    await loadStats(); await loadTable("users");
  }
  async function changeUserStatus(row: Row) {
    const next = window.prompt("Masukkan status: active, restricted, atau disabled", row.status === "active" ? "restricted" : "active");
    if (!next) return;
    if (!["active", "restricted", "disabled"].includes(next)) { notify("Status tidak dikenal.", "error"); return; }
    await runRpc("admin_set_user_status", { p_user_id: row.id, p_status: next }, "Status pelanggan diperbarui.");
  }
  async function reviewTopup(row: Row, action: "approved" | "rejected") {
    const creditsText = action === "approved" ? window.prompt("Nominal Rupiah yang akan ditambahkan:", String(row.credits_requested)) : "";
    if (action === "approved" && creditsText === null) return;
    const credits = action === "approved" ? Number(creditsText) : null;
    if (action === "approved" && (!Number.isSafeInteger(credits) || Number(credits) <= 0)) { notify("Nominal Rupiah tidak valid.", "error"); return; }
    const note = window.prompt("Catatan admin (opsional):", "") ?? "";
    await runRpc("admin_review_topup", { p_topup_id: row.id, p_action: action, p_note: note, p_credits_awarded: credits }, action === "approved" ? "Top up disetujui dan saldo Rupiah ditambahkan." : "Top up ditolak.");
  }
  async function editPricing(row?: Row) {
    const provider = window.prompt("Provider", row?.provider || ""); if (provider === null) return;
    const model = window.prompt("ID model", row?.model || ""); if (model === null) return;
    const label = window.prompt("Nama model di aplikasi", row?.label || ""); if (label === null) return;
    const credits = Number(window.prompt("Harga Rupiah per generasi", String(row?.credits_per_generation ?? 0)));
    if (!Number.isSafeInteger(credits) || credits < 0) { notify("Harga Rupiah tidak valid.", "error"); return; }
    const enabled = window.confirm("Aktifkan model ini?");
    const configText = window.prompt("Konfigurasi JSON (tanpa API key)", JSON.stringify(row?.config || {}, null, 2)); if (configText === null) return;
    let config: Row; try { config = JSON.parse(configText || "{}"); } catch { notify("Konfigurasi JSON tidak valid.", "error"); return; }
    await runRpc("admin_save_generation_pricing", { p_id: row?.id || null, p_provider: provider, p_model: model, p_label: label, p_credits: credits, p_enabled: enabled, p_config: config }, "Harga generator Rupiah disimpan.");
  }
  async function togglePricing(row: Row) {
    if (!db || !row?.id) return;
    const next = !Boolean(row.enabled);
    const confirmed = window.confirm((next ? "Aktifkan" : "Nonaktifkan") + " model " + (row.label || row.model) + "?");
    if (!confirmed) return;
    setBusyId("pricing-" + row.id);
    const { error } = await db.rpc("admin_save_generation_pricing", {
      p_id: row.id, p_provider: row.provider, p_model: row.model,
      p_label: row.label, p_credits: row.credits_per_generation,
      p_enabled: next, p_config: row.config || {}
    });
    setBusyId("");
    if (error) { notify("Status model gagal diperbarui: " + error.message, "error"); return; }
    notify("Model " + (next ? "diaktifkan" : "dinonaktifkan") + ". Harga dan konfigurasi tetap tersimpan.");
    await loadTable("pricing");
  }
  function openPriceEditor(row: Row) {
    setPricingEditor(row);
    setPricingAmount(String(row.credits_per_generation ?? ""));
    setPricingLabel(String(row.label || row.model || ""));
  }
  async function savePriceEditor(event: FormEvent) {
    event.preventDefault();
    if (!db || !pricingEditor) return;
    const amount = Number(pricingAmount);
    const label = pricingLabel.trim();
    if (!label || label.length > 80) { notify("Nama model wajib diisi (maksimal 80 karakter).", "error"); return; }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      notify("Harga harus berupa angka bulat lebih dari 0 Rupiah.", "error");
      return;
    }
    setPricingSaving(true);
    const { error } = await db.rpc("admin_save_generation_pricing", {
      p_id: pricingEditor.id,
      p_provider: pricingEditor.provider,
      p_model: pricingEditor.model,
      p_label: label,
      p_credits: amount,
      p_enabled: Boolean(pricingEditor.enabled),
      p_config: pricingEditor.config || {}
    });
    setPricingSaving(false);
    if (error) {
      notify("Harga gagal disimpan: " + error.message, "error");
      return;
    }
    setPricingEditor(null);
    notify("Nama dan harga model berhasil diperbarui. Bot Telegram akan mengikuti nama terbaru.");
    await loadTable("pricing");
  }
  async function sendBroadcast(event: FormEvent) {
    event.preventDefault();
    const message = broadcastText.trim();
    if (!message || Array.from(message).length > 4000) { notify("Pesan wajib diisi dan maksimal 4.000 karakter.", "error"); return; }
    if (!window.confirm("Kirim pesan ini ke seluruh pelanggan BOT RENNN?")) return;
    setBroadcastBusy(true); setBroadcastResult(null);
    try {
      const { data: auth } = await db!.auth.getSession();
      const response = await fetch("/api/admin/telegram/broadcast", {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: "Bearer " + auth.session?.access_token },
        body: JSON.stringify({ message })
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Broadcast gagal.");
      setBroadcastResult(result); setBroadcastText("");
      notify("Broadcast selesai: " + result.sent + " terkirim, " + result.failed + " gagal.");
    } catch (error) { notify(String(error instanceof Error ? error.message : error), "error"); }
    finally { setBroadcastBusy(false); }
  }
  async function editSetting(row: Row) {
    const raw = window.prompt("Nilai pengaturan (JSON)", JSON.stringify(row.value ?? {})); if (raw === null) return;
    let value: any; try { value = JSON.parse(raw); } catch { notify("Format JSON tidak valid.", "error"); return; }
    const description = window.prompt("Keterangan", row.description || "") ?? "";
    await runRpc("admin_save_platform_setting", { p_key: row.key, p_value: value, p_description: description }, "Pengaturan disimpan.");
  }

  const customerLabel = (row: Row) => row.telegram_display_name || row.display_name || (row.telegram_username ? (String(row.telegram_username).startsWith("@") ? row.telegram_username : "@" + row.telegram_username) : "Nama Telegram belum tersimpan");
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(row => [row.display_name, row.telegram_display_name, row.telegram_first_name, row.telegram_last_name, row.telegram_username, row.customer_name, row.id, row.user_id, row.status, row.payment_reference, row.prompt, row.description, row.transaction_type, row.model, row.model_display_label].some(x => String(x ?? "").toLowerCase().includes(q)));
  }, [rows, search]);
  const pagedRows = filteredRows.slice((page - 1) * pageSize, page * pageSize);
  const active = nav.find(item => item.id === tab)!;
  const table = tableByTab[tab];

  if (!session || !profile) return <main className="login-shell"><section className="login-card"><div className="brand-mark">R</div><p className="eyebrow">BOT RENNN · ADMIN</p><h1>Masuk ke panel admin</h1><p className="muted">Masukkan password administrator yang disimpan di Environment Variables Kosting.</p><form className="login-form" onSubmit={sendLogin}><label htmlFor="password">Password admin</label><input id="password" type="password" autoComplete="current-password" placeholder="Password admin" value={password} onChange={e => setPassword(e.target.value)} required minLength={16} /><button className="primary-button" disabled={sending || !password}>{sending ? "Memeriksa..." : "Masuk ke panel"}</button></form>{notice && <p className={noticeType === "error" ? "notice" : "success-note"}>{notice}</p>}<p className="login-foot">Autentikasi admin menggunakan sesi aman dari server Kosting. Data aplikasi tersimpan di PostgreSQL Kosting.</p></section></main>

  return <main className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark small">R</div><div><strong>BOT RENNN</strong><span>ADMIN CONSOLE</span></div></div><div className="nav-caption">MENU UTAMA</div><nav>{nav.map(item => <button key={item.id} className={tab === item.id ? "nav-item active" : "nav-item"} onClick={() => { setTab(item.id); setSearch(""); setNotice(""); setPage(1); }}><span className="nav-icon">{item.icon}</span>{item.label}</button>)}</nav><div className="sidebar-bottom"><span className="online-dot" /> Admin aktif <b>●</b></div></aside>
    <section className="main-area">
      <header className="topbar"><div><p className="eyebrow">PANEL ADMINISTRATOR</p><h1>{active.label}</h1></div><div className="account"><div className="avatar">{(profile.display_name || "A").slice(0,1).toUpperCase()}</div><div className="account-copy"><strong>{profile.display_name || "Administrator"}</strong><span>{session.user.email}</span></div><button className="logout" onClick={signOut}>Keluar</button></div></header>
      {notice && <div className={noticeType === "error" ? "notice-banner error-banner" : "notice-banner"}>{notice}<button onClick={() => setNotice("")}>×</button></div>}
      {tab === "overview" ? <><div className="welcome-card"><div><span className="pill">● ADMIN CONSOLE</span><h2>Selamat datang di BOT RENNN</h2><p>Kelola pelanggan, saldo Rupiah, pembayaran, generator, dan aktivitas platform.</p></div><div className="welcome-orb">✧</div></div>
        <div className="stats-grid"><Stat title="Total pelanggan" value={stats.users} icon="♙" /><Stat title="Top up menunggu" value={stats.pending} icon="◷" /><Stat title="Total pekerjaan video" value={stats.jobs} icon="▣" /><Stat title="Total saldo Rupiah" value={stats.credits} icon="✦" /></div>
        <div className="quick-grid"><button className="quick-card" onClick={() => setTab("users")}><b>♙</b><span>Kelola pelanggan</span><small>Tambah / kurangi saldo Rupiah</small></button><button className="quick-card" onClick={() => setTab("topups")}><b>＋</b><span>Periksa top up</span><small>{number(stats.pending)} menunggu persetujuan</small></button><button className="quick-card" onClick={() => setTab("transactions")}><b>⇄</b><span>Riwayat Rupiah</span><small>Lihat seluruh transaksi</small></button><button className="quick-card" onClick={() => setTab("pricing")}><b>◇</b><span>Harga generator</span><small>Atur biaya penggunaan</small></button></div>
        <div className="panel"><div className="panel-heading"><div><h3>Ringkasan sistem</h3><p>Data langsung dari database BOT RENNN.</p></div><button className="secondary-button" onClick={() => { void loadStats(); notify("Ringkasan diperbarui."); }}>↻ Perbarui</button></div><div className="summary-list"><div><span>Total permintaan top up</span><b>{number(stats.topups)}</b></div><div><span>Total transaksi Rupiah</span><b>{number(stats.transactions)}</b></div><div><span>Total saldo seluruh pelanggan</span><b>Rp{number(stats.credits)}</b></div></div></div>
      </> : tab === "generator" ? <GeneratorPanel db={db} onManagePricing={() => setTab("pricing")} onViewJobs={() => setTab("jobs")} />
      : tab === "users" ? <CustomersPanel rows={pagedRows} loading={loading} search={search} onSearch={v => {setSearch(v);setPage(1);}} onRefresh={() => void loadTable("users")} onAdd={r => openCredit(r,"add")} onManualTopup={r => openCredit(r,"topup")} onSubtract={r => openCredit(r,"subtract")} onStatus={changeUserStatus} page={page} pageSize={pageSize} total={filteredRows.length} onPage={setPage} />
      : tab === "affiliate" ? <AffiliatePanel db={db} notify={notify} />
      : tab === "broadcast" ? <section className="panel"><div className="panel-heading"><div><h3>Kirim pesan ke pelanggan</h3><p>Pesan akan dikirim dari akun BOT RENNN ke semua akun Telegram pelanggan yang terdaftar.</p></div></div><form className="credit-form" onSubmit={sendBroadcast}><label>Isi pesan broadcast</label><textarea value={broadcastText} onChange={e => setBroadcastText(e.target.value)} rows={7} maxLength={4000} placeholder="Contoh: Halo! Selamat datang di BOT RENNN 🎉" required /><small>{broadcastText.length}/4000 karakter · Pesan teks biasa</small><div className="modal-actions"><button className="primary-button" disabled={broadcastBusy || !broadcastText.trim()}>{broadcastBusy ? "Mengirim..." : "Kirim ke semua pelanggan"}</button></div></form>{broadcastResult && <div className="info-box">Selesai. {broadcastResult.sent} pesan terkirim, {broadcastResult.failed} gagal, dari {broadcastResult.total} akun.</div>}</section>
      : table ? <DataPanel table={table} rows={pagedRows} loading={loading} search={search} onSearch={v => {setSearch(v);setPage(1);}} onRefresh={() => void loadTable(tab)} onReviewTopup={reviewTopup} onEditPricing={editPricing} onEditPrice={openPriceEditor} onTogglePricing={togglePricing} onEditSetting={editSetting} page={page} pageSize={pageSize} total={filteredRows.length} onPage={setPage} /> : null}
      <footer className="footer">BOT RENNN <span>•</span> Admin Console</footer>
    </section>
    {pricingEditor && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !pricingSaving) setPricingEditor(null); }}><section className="credit-modal"><button className="modal-close" type="button" onClick={() => setPricingEditor(null)} disabled={pricingSaving}>×</button><span className="modal-kicker positive">ATUR HARGA MODEL</span><h2>Ubah harga generator</h2><p className="muted">ID model: {pricingEditor.model} · Provider: {pricingEditor.provider}</p><form onSubmit={savePriceEditor} className="credit-form"><label>Nama model yang tampil di Telegram</label><input type="text" maxLength={80} value={pricingLabel} onChange={e => setPricingLabel(e.target.value)} placeholder="Contoh: RENNN VIDEO PRO" required /><label>Harga per generasi (Rupiah)</label><input type="number" min="1" step="1" inputMode="numeric" placeholder="Contoh: 11000" value={pricingAmount} onChange={e => setPricingAmount(e.target.value)} required /><p className="muted">Harga baru akan digunakan bot Telegram setelah berhasil disimpan. Status aktif/nonaktif dan konfigurasi model tidak berubah.</p><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setPricingEditor(null)} disabled={pricingSaving}>Batal</button><button className="primary-button" disabled={pricingSaving}>{pricingSaving ? "Menyimpan..." : "Simpan harga"}</button></div></form></section></div>}
    {creditCustomer && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setCreditCustomer(null); }}><section className="credit-modal"><button className="modal-close" onClick={() => setCreditCustomer(null)}>×</button><span className={creditMode === "subtract" ? "modal-kicker negative" : "modal-kicker positive"}>{creditMode === "topup" ? "TOP-UP MANUAL" : creditMode === "add" ? "TAMBAH SALDO" : "KURANGI SALDO"}</span><h2>{creditMode === "topup" ? "Catat top-up manual pelanggan" : creditMode === "add" ? "Tambah saldo Rupiah pelanggan" : "Kurangi saldo Rupiah pelanggan"}</h2><p className="muted">{customerLabel(creditCustomer)} · Saldo saat ini <b>Rp{number(walletBalance(creditCustomer))}</b></p><form onSubmit={submitCredit} className="credit-form"><label>Nominal Rupiah</label><input type="number" min="1" step="1" inputMode="numeric" placeholder="Contoh: 10000" value={creditAmount} onChange={e => setCreditAmount(e.target.value)} required /><label>Keterangan transaksi</label><input type="text" maxLength={250} value={creditReason} onChange={e => setCreditReason(e.target.value)} placeholder="Alasan perubahan saldo" /><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCreditCustomer(null)}>Batal</button><button className={creditMode !== "subtract" ? "primary-button" : "danger-button"} disabled={creditSaving}>{creditSaving ? "Memproses..." : creditMode === "topup" ? "Konfirmasi top-up" : creditMode === "add" ? "Tambah saldo" : "Kurangi saldo"}</button></div></form></section></div>}
  </main>;
}


function AffiliatePanel({db,notify}:{db:any;notify:(message:string,type?:"success"|"error")=>void}) {
  const [loading,setLoading]=useState(true);
  const [accounts,setAccounts]=useState<Row[]>([]);
  const [commissions,setCommissions]=useState<Row[]>([]);
  const [referrals,setReferrals]=useState<Row[]>([]);
  const [withdrawals,setWithdrawals]=useState<Row[]>([]);
  const [enabled,setEnabled]=useState(true);
  const [percent,setPercent]=useState("10");
  const [contact,setContact]=useState("Renovt");
  const [selectedAffiliate,setSelectedAffiliate]=useState("");
  const [payoutAmount,setPayoutAmount]=useState("");
  const [payoutNote,setPayoutNote]=useState("Pencairan komisi affiliate");
  const [saving,setSaving]=useState(false);

  async function load() {
    if(!db) return;
    setLoading(true);
    const [a,c,r,w,s] = await Promise.all([
      db.from("affiliate_accounts").select("user_id,referral_code,status,balance,total_earned,total_paid,created_at").order("created_at",{ascending:false}).limit(500),
      db.from("affiliate_commissions").select("id,affiliate_user_id,referred_user_id,topup_credits,commission_amount,commission_percent,status,created_at").order("created_at",{ascending:false}).limit(300),
      db.from("affiliate_referrals").select("id,referrer_user_id,referred_user_id,referral_code,created_at").order("created_at",{ascending:false}).limit(500),
      db.from("affiliate_withdrawals").select("id,affiliate_user_id,amount,status,admin_note,created_at,paid_at").order("created_at",{ascending:false}).limit(200),
      db.from("affiliate_settings").select("enabled,commission_percent,contact_username").eq("key","program").maybeSingle()
    ]);
    const error = a.error || c.error || r.error || w.error || s.error;
    if(error) { notify("Gagal memuat data affiliate: "+error.message,"error"); setLoading(false); return; }
    const ids = [...new Set([
      ...(a.data||[]).map((x:Row)=>x.user_id),
      ...(c.data||[]).flatMap((x:Row)=>[x.affiliate_user_id,x.referred_user_id]),
      ...(r.data||[]).flatMap((x:Row)=>[x.referrer_user_id,x.referred_user_id]),
      ...(w.data||[]).map((x:Row)=>x.affiliate_user_id)
    ])];
    const [profiles,tg] = ids.length ? await Promise.all([
      db.from("profiles").select("id,display_name").in("id",ids),
      db.from("telegram_accounts").select("user_id,telegram_username,telegram_user_id").in("user_id",ids)
    ]) : [{data:[],error:null},{data:[],error:null}];
    if(profiles.error || tg.error) notify("Data username affiliate gagal dimuat.","error");
    const profileMap = new Map((profiles.data||[]).map((x:Row)=>[x.id,x]));
    const telegramMap = new Map((tg.data||[]).map((x:Row)=>[x.user_id,x]));
    const label = (id:string) => {
      const t:any=telegramMap.get(id); const p:any=profileMap.get(id);
      return t?.telegram_username ? "@"+String(t.telegram_username).replace(/^@/,"") : p?.display_name || id.slice(0,8);
    };
    setAccounts((a.data||[]).map((x:Row)=>({...x,customer_label:label(x.user_id),telegram_user_id:(telegramMap.get(x.user_id) as any)?.telegram_user_id})));
    setCommissions((c.data||[]).map((x:Row)=>({...x,affiliate_label:label(x.affiliate_user_id),referral_label:label(x.referred_user_id)})));
    setReferrals((r.data||[]).map((x:Row)=>({...x,affiliate_label:label(x.referrer_user_id),referral_label:label(x.referred_user_id)})));
    setWithdrawals((w.data||[]).map((x:Row)=>({...x,affiliate_label:label(x.affiliate_user_id)})));
    if(s.data) { setEnabled(s.data.enabled); setPercent(String(s.data.commission_percent)); setContact(s.data.contact_username || "Renovt"); }
    if(!selectedAffiliate && (a.data||[]).length) setSelectedAffiliate(a.data[0].user_id);
    setLoading(false);
  }
  useEffect(()=>{ void load(); },[db]);

  async function saveSettings(event:FormEvent) {
    event.preventDefault();
    const n=Number(percent);
    if(!Number.isFinite(n)||n<0||n>100){notify("Persentase komisi harus 0–100.","error");return;}
    setSaving(true);
    const {error}=await db!.rpc("admin_update_affiliate_settings",{p_enabled:enabled,p_commission_percent:n,p_contact_username:contact});
    setSaving(false);
    if(error){notify(error.message,"error");return;}
    notify("Pengaturan affiliate berhasil disimpan.");
    await load();
  }
  async function toggleStatus(row:Row) {
    const next=row.status==="active"?"disabled":"active";
    const {error}=await db!.rpc("admin_set_affiliate_status",{p_affiliate_user_id:row.user_id,p_status:next});
    if(error){notify(error.message,"error");return;}
    notify("Status affiliate diperbarui.");
    await load();
  }
  async function recordPayout(event:FormEvent) {
    event.preventDefault();
    const amount=Number(payoutAmount);
    if(!selectedAffiliate || !Number.isSafeInteger(amount) || amount<=0){notify("Pilih affiliate dan masukkan nominal pencairan yang valid.","error");return;}
    setSaving(true);
    const {error}=await db!.rpc("admin_record_affiliate_payout",{p_affiliate_user_id:selectedAffiliate,p_amount:amount,p_note:payoutNote});
    setSaving(false);
    if(error){notify(error.message,"error");return;}
    setPayoutAmount("");
    notify("Pencairan dicatat dan saldo affiliate dikurangi.");
    await load();
  }

  const totalBalance=accounts.reduce((n,x)=>n+Number(x.balance||0),0);
  const totalEarned=accounts.reduce((n,x)=>n+Number(x.total_earned||0),0);
  const totalPaid=accounts.reduce((n,x)=>n+Number(x.total_paid||0),0);
  return <div className="affiliate-admin">
    <div className="stats-grid">
      <Stat title="Total affiliate" value={accounts.length} icon="🎁"/>
      <Stat title="Total referral" value={referrals.length} icon="👥"/>
      <Stat title="Total komisi dihasilkan" value={totalEarned} icon="✦"/>
      <Stat title="Saldo belum dicairkan" value={totalBalance} icon="💰"/>
    </div>
    <section className="panel">
      <div className="panel-heading"><div><h3>Pengaturan program affiliate</h3><p>Komisi otomatis dihitung setelah top-up referral berhasil dikonfirmasi.</p></div><button className="secondary-button" onClick={()=>void load()}>↻ Muat ulang</button></div>
      <form className="credit-form" onSubmit={saveSettings}>
        <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Aktifkan program affiliate</label>
        <label>Persentase komisi</label><input type="number" min="0" max="100" step="0.01" value={percent} onChange={e=>setPercent(e.target.value)} required/>
        <label>Username admin pencairan/top-up</label><input value={contact} onChange={e=>setContact(e.target.value.replace(/^@/,""))} maxLength={32} required/>
        <button className="primary-button" disabled={saving}>{saving?"Menyimpan...":"Simpan pengaturan affiliate"}</button>
      </form>
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h3>Daftar affiliate</h3><p>Referral permanen, saldo komisi, dan riwayat pencairan.</p></div></div>
      {loading?<div className="empty-state">Memuat data affiliate...</div>:accounts.length===0?<div className="empty-state">Belum ada pelanggan yang mengaktifkan affiliate.</div>:
        <div className="customer-list">{accounts.map(row=><article className="customer-card" key={row.user_id}>
          <div className="customer-main"><div className="customer-meta"><strong>{row.customer_label}</strong><small>Kode: <b>{row.referral_code}</b> · ID Telegram: {row.telegram_user_id||"—"}</small><span className={row.status==="active"?"status-badge active":"status-badge muted-status"}>{row.status}</span></div>
            <div className="customer-balance"><small>SALDO KOMISI</small><b>{money(row.balance)}</b><small>Total: {money(row.total_earned)}</small></div></div>
          <div className="customer-actions"><button className="secondary-button" onClick={()=>{setSelectedAffiliate(row.user_id);notify("Affiliate dipilih untuk pencairan.");}}>Pilih pencairan</button><button className={row.status==="active"?"danger-button":"primary-button"} onClick={()=>void toggleStatus(row)}>{row.status==="active"?"Nonaktifkan":"Aktifkan"}</button></div>
        </article>)}</div>}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h3>Catat pencairan manual</h3><p>Affiliate menghubungi admin @Renovt; admin membayar lalu mencatat pencairan di sini.</p></div></div>
      <form className="credit-form" onSubmit={recordPayout}>
        <label>Pilih affiliate</label><select value={selectedAffiliate} onChange={e=>setSelectedAffiliate(e.target.value)} required><option value="">Pilih akun affiliate</option>{accounts.map(x=><option key={x.user_id} value={x.user_id}>{x.customer_label} — saldo {money(x.balance)}</option>)}</select>
        <label>Nominal pencairan</label><input type="number" min="1" step="1" value={payoutAmount} onChange={e=>setPayoutAmount(e.target.value)} placeholder="Contoh: 50000" required/>
        <label>Catatan admin</label><input value={payoutNote} onChange={e=>setPayoutNote(e.target.value)} maxLength={500}/>
        <button className="primary-button" disabled={saving||!accounts.length}>{saving?"Memproses...":"Catat pencairan"}</button>
      </form>
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h3>Riwayat komisi terbaru</h3><p>Komisi QRIS dan top-up manual yang sudah diverifikasi.</p></div></div>
      {commissions.length===0?<div className="empty-state">Belum ada komisi.</div>:<div className="summary-list">{commissions.slice(0,30).map(x=><div key={x.id}><span>{x.affiliate_label} ← {x.referral_label}<br/><small>{date(x.created_at)} · Top-up {money(x.topup_credits)} · {x.commission_percent}%</small></span><b>{money(x.commission_amount)}</b></div>)}</div>}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h3>Riwayat referral</h3><p>Pelanggan yang sudah terikat secara permanen.</p></div></div>
      {referrals.length===0?<div className="empty-state">Belum ada referral.</div>:<div className="summary-list">{referrals.slice(0,30).map(x=><div key={x.id}><span>{x.affiliate_label} mengundang {x.referral_label}<br/><small>{date(x.created_at)}</small></span><b>Terikat</b></div>)}</div>}
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h3>Riwayat pencairan</h3><p>Catatan pembayaran komisi oleh admin.</p></div></div>
      {withdrawals.length===0?<div className="empty-state">Belum ada pencairan.</div>:<div className="summary-list">{withdrawals.slice(0,30).map(x=><div key={x.id}><span>{x.affiliate_label}<br/><small>{date(x.paid_at)} · {x.admin_note||"Tanpa catatan"}</small></span><b>{money(x.amount)}</b></div>)}</div>}
    </section>
    <div className="info-box">Kontak admin pelanggan: <a href={"https://t.me/"+contact} target="_blank" rel="noreferrer">@{contact}</a>. Komisi dihitung dari nominal kredit top-up, bukan biaya tambahan QRIS. POSBOT tidak disentuh.</div>
  </div>;
}

function Stat({title,value,icon}:{title:string;value:number;icon:string}) { return <div className="stat-card"><div className="stat-top"><span>{title}</span><b>{icon}</b></div><strong>{number(value)}</strong><small>Data database</small></div>; }

function CustomersPanel({rows,loading,search,onSearch,onRefresh,onAdd,onManualTopup,onSubtract,onStatus,page,pageSize,total,onPage}:{rows:Row[];loading:boolean;search:string;onSearch:(v:string)=>void;onRefresh:()=>void;onAdd:(r:Row)=>void;onManualTopup:(r:Row)=>void;onSubtract:(r:Row)=>void;onStatus:(r:Row)=>void;page:number;pageSize:number;total:number;onPage:(p:number)=>void}) {
  return <div className="panel data-panel"><div className="panel-heading"><div><h3>Daftar pelanggan</h3><p>Atur saldo setiap pelanggan secara langsung dan tercatat di riwayat transaksi.</p></div><button className="secondary-button" onClick={onRefresh}>↻ Muat ulang</button></div><div className="table-toolbar"><input value={search} onChange={e=>onSearch(e.target.value)} placeholder="Cari username Telegram atau ID pelanggan..." /><span>{number(total)} pelanggan</span></div>
    {loading ? <div className="empty-state">Memuat pelanggan...</div> : rows.length === 0 ? <div className="empty-state">Belum ada pelanggan yang cocok.</div> : <div className="customer-list">{rows.map(row=><article className="customer-card" key={row.id}><div className="customer-main"><div className="customer-avatar">{(row.telegram_display_name || row.display_name || row.telegram_username || "P").slice(0,1).toUpperCase()}</div><div className="customer-meta"><strong>{row.telegram_display_name || row.display_name || (row.telegram_username ? (String(row.telegram_username).startsWith("@") ? row.telegram_username : "@" + row.telegram_username) : "Nama Telegram belum tersimpan")}</strong><small>{row.telegram_username ? "@" + String(row.telegram_username).replace(/^@/, "") + " · " : ""}<span title={row.id}>ID: {row.id}</span></small><span className={row.status === "active" ? "status-badge active" : "status-badge muted-status"}>{row.status}</span></div><div className="customer-balance"><small>SALDO RUPIAH</small><b>{number(walletBalance(row))}</b></div></div><div className="customer-actions"><button className="add-credit-btn" onClick={()=>onAdd(row)}>＋ Tambah saldo</button><button className="primary-button" onClick={()=>onManualTopup(row)}>💳 Top-up manual</button><button className="subtract-credit-btn" onClick={()=>onSubtract(row)}>− Kurangi saldo</button><button className="secondary-button status-action" onClick={()=>onStatus(row)}>Ubah status</button></div><small className="customer-date">Bergabung {date(row.created_at)}</small></article>)}</div>}
    <Pagination page={page} pageSize={pageSize} total={total} onPage={onPage}/>
  </div>;
}

function DataPanel({table,rows,loading,search,onSearch,onRefresh,onReviewTopup,onEditPricing,onEditPrice,onTogglePricing,onEditSetting,page,pageSize,total,onPage}:{table:string;rows:Row[];loading:boolean;search:string;onSearch:(v:string)=>void;onRefresh:()=>void;onReviewTopup:(r:Row,a:"approved"|"rejected")=>void;onEditPricing:(r?:Row)=>void;onEditPrice:(r:Row)=>void;onTogglePricing:(r:Row)=>void;onEditSetting:(r:Row)=>void;page:number;pageSize:number;total:number;onPage:(p:number)=>void}) {
  const label:Record<string,string>={topup_requests:"Permintaan top up",generation_pricing:"Harga model generator",generation_jobs:"Riwayat video",credit_transactions:"Riwayat transaksi Rupiah",telegram_accounts:"Akun Telegram",platform_settings:"Pengaturan platform"};
  return <div className="panel data-panel"><div className="panel-heading"><div><h3>{label[table]||"Data"}</h3><p>{table === "generation_pricing" ? "Hanya model yang diaktifkan di sini yang akan ditampilkan di Telegram. Konfigurasi JSON menyimpan input, batas media, dan spesifikasi output." : "Kelola dan pantau data terbaru dari database."}</p></div><div className="heading-actions">{table==="generation_pricing"&&<button className="primary-button" onClick={()=>onEditPricing()}>＋ Tambah model</button>}<button className="secondary-button" onClick={onRefresh}>↻ Muat ulang</button></div></div><div className="table-toolbar"><input value={search} onChange={e=>onSearch(e.target.value)} placeholder="Cari data..." /><span>{number(total)} data</span></div>
    {loading ? <div className="empty-state">Memuat data...</div> : rows.length===0 ? <div className="empty-state">Belum ada data.</div> : table==="generation_jobs" ? <div className="video-gallery-grid">{rows.map(row=>{const videoUrl=row.admin_video_url||row.result_url||"";const username=row.telegram_username?("@"+String(row.telegram_username).replace(/^@/,"")):"Username Telegram belum tersambung";return <article className="video-card" key={row.id}><div className="video-card-top"><div><strong>{row.telegram_display_name||row.display_name||username}</strong><small>{username} · {date(row.created_at)}</small></div><span className={"status-badge "+(row.status==="completed"?"active":row.status==="processing"?"pending":"muted-status")}>{row.status||"—"}</span></div>{videoUrl&&row.status==="completed"?<><video className="video-preview" controls preload="metadata" src={videoUrl}/><div className="video-card-actions"><a className="mini-button" href={videoUrl} target="_blank" rel="noreferrer">Buka video ↗</a><a className="mini-button" href={videoUrl} download>Unduh video ↓</a></div></>:<div className="video-unavailable">{row.status==="completed"?"Video belum tersedia atau tautan provider sudah kedaluwarsa.":"Belum ada hasil video."}</div>}<div className="video-card-meta"><span><b>Model</b>{row.model_display_label||row.model||"—"}</span><span><b>Biaya</b>{money(row.credits_charged)}</span></div><details className="video-prompt"><summary>Lihat prompt</summary><p>{row.prompt||"Tidak ada prompt teks."}</p></details>{row.error_message&&row.status!=="completed"&&<small className="video-error">{row.error_message}</small>}</article>})}</div> : <div className="table-wrap"><table><thead><tr>{columns[table].map(c=><th key={c}>{titles[c]||c}</th>)}<th>Aksi</th></tr></thead><tbody>{rows.map(row=><tr key={row.id||row.key}><td>{date(row.created_at)}</td>{columns[table].filter(c=>c!=="created_at").map(c=><td key={c}>{c==="amount_idr"?money(row[c]):c==="proof_url"&&row[c]?<a href={row[c]} target="_blank" rel="noreferrer">Lihat bukti ↗</a>:c==="result_url"&&row[c]?<a href={row[c]} target="_blank" rel="noreferrer">Buka hasil ↗</a>:c==="value"||c==="config"?<span className="truncate-cell">{val(row[c])}</span>:c==="prompt"||c==="error_message"?<span className="truncate-cell">{val(row[c])}</span>:c==="enabled"?<span className={row[c]?"status-badge active":"status-badge muted-status"}>{row[c]?"Aktif":"Nonaktif"}</span>:c==="status"?<span className={"status-badge "+(row[c]==="approved"||row[c]==="completed"||row[c]==="active"?"active":row[c]==="pending"?"pending":"muted-status")}>{val(row[c])}</span>:val(row[c])}</td>)}<td><div className="row-actions">{table==="topup_requests"&&row.status==="pending"&&<><button className="mini-button approve" onClick={()=>onReviewTopup(row,"approved")}>Setujui</button><button className="mini-button reject" onClick={()=>onReviewTopup(row,"rejected")}>Tolak</button></>}{table==="generation_pricing"&&<><button className="mini-button" onClick={()=>onEditPrice(row)}>Ubah harga</button><button className="mini-button" onClick={()=>onTogglePricing(row)}>{row.enabled?"Nonaktifkan":"Aktifkan"}</button><button className="mini-button" onClick={()=>onEditPricing(row)}>Edit konfigurasi</button></>}{table==="platform_settings"&&<button className="mini-button" onClick={()=>onEditSetting(row)}>Edit</button>}{table!=="topup_requests"&&table!=="generation_pricing"&&table!=="platform_settings"&&<span className="muted-cell">—</span>}</div></td></tr>)}</tbody></table></div>}
    <Pagination page={page} pageSize={pageSize} total={total} onPage={onPage}/>
  </div>;
}
function Pagination({page,pageSize,total,onPage}:{page:number;pageSize:number;total:number;onPage:(p:number)=>void}) { const pages=Math.max(1,Math.ceil(total/pageSize));return <div className="pagination"><span>Menampilkan {total===0?0:(page-1)*pageSize+1}–{Math.min(page*pageSize,total)} dari {number(total)}</span><div><button disabled={page<=1} onClick={()=>onPage(page-1)}>‹ Sebelumnya</button><b>{page}/{pages}</b><button disabled={page>=pages} onClick={()=>onPage(page+1)}>Berikutnya ›</button></div></div>; }

function GeneratorPanel({db,onManagePricing,onViewJobs}:{db:any;onManagePricing:()=>void;onViewJobs:()=>void}) {
 const [models,setModels]=useState<Row[]>([]);
 const [jobs,setJobs]=useState<Row[]>([]);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [refreshing,setRefreshing]=useState(false);
 const [syncing,setSyncing]=useState(false);
 const [syncMessage,setSyncMessage]=useState("");
 const [nijiageBusy,setNijiageBusy]=useState(false);
 const [nijiageResult,setNijiageResult]=useState<any>(null);
 const [nijiageSyncing,setNijiageSyncing]=useState(false);
 const [nijiageSyncResult,setNijiageSyncResult]=useState<any>(null);
 const load=useCallback(async()=>{
  if(!db)return;
  setRefreshing(true);setError("");
  const [m,j]=await Promise.all([
   db.from("generation_pricing").select("id,provider,model,label,credits_per_generation,enabled,config,updated_at").order("provider").order("label").limit(500),
   db.from("generation_jobs").select("id,status").order("created_at",{ascending:false}).limit(500)
  ]);
  if(m.error){setModels([]);setError("Gagal memuat model: "+m.error.message);}else setModels(m.data||[]);
  if(j.error)setJobs([]);else setJobs(j.data||[]);
  setLoading(false);setRefreshing(false);
 },[db]);
 useEffect(()=>{void load();},[load]);
 async function checkNijiage(){
  setNijiageBusy(true);setNijiageResult(null);setError("");
  try{
   const response=await fetch("/api/admin/nijiage-connection",{method:"GET",credentials:"same-origin",cache:"no-store"});
   const result=await response.json().catch(()=>({}));
   setNijiageResult(result);
   if(!response.ok||!result.ok)throw new Error(result.error||"Pemeriksaan koneksi Nijiage gagal.");
  }catch(e:any){setError(e?.message||"Gagal memeriksa koneksi Nijiage.");}
  finally{setNijiageBusy(false);}
 }
 async function syncNijiageSelected(){
  setNijiageSyncing(true);setError("");setNijiageSyncResult(null);
  try{
   const response=await fetch("/api/admin/nijiage-catalog",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:"{}"});
   const result=await response.json().catch(()=>({}));
   setNijiageSyncResult(result);
   if(!response.ok||!result.ok)throw new Error(result.error||"Sinkronisasi model Nijiage gagal.");
   await load();
  }catch(e:any){setError(e?.message||"Gagal menyinkronkan model Nijiage.");}
  finally{setNijiageSyncing(false);}
 }
 async function syncPosbotCatalog(){
  setSyncing(true);setError("");setSyncMessage("");
  try{
   const response=await fetch("/api/admin/posbot-catalog",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:"{}"});
   const result=await response.json().catch(()=>({}));
   if(!response.ok||!result.ok)throw new Error(result.error||"Sinkronisasi katalog PosBot gagal.");
   setSyncMessage("Katalog PosBot terbaca: "+result.catalog_count+" model, "+result.supported_count+" didukung bot. "+result.inserted_count+" model baru ditambahkan; harga tetap Rp0 dan status nonaktif sampai kamu atur.");
   await load();
  }catch(e:any){setError(e?.message||"Gagal menyinkronkan katalog PosBot.");}
  finally{setSyncing(false);}
 }
 const active=models.filter(x=>x.enabled);
 const processing=jobs.filter(x=>["queued","processing","running"].includes(String(x.status).toLowerCase()));
 const completed=jobs.filter(x=>x.status==="completed");
 const failed=jobs.filter(x=>["failed","cancelled"].includes(String(x.status).toLowerCase()));
 const providers=[...new Set(models.map(x=>String(x.provider||"Tidak diketahui")))];
 return <div className="generator-dashboard">
  <div className="welcome-card"><div><span className="pill">● PUSAT KONTROL GENERATOR</span><h2>Generator AI</h2><p>Kelola katalog video BOT RENNN dari dua integrasi internal. Harga dan aktivasi setiap model dikendalikan dari panel admin.</p></div><div className="welcome-orb">✧</div></div>
  {error&&<div className="notice-banner error-banner">{error}</div>}
  {syncMessage&&<div className="info-box">{syncMessage}</div>}
  {nijiageSyncResult&&<div className={nijiageSyncResult.ok?"info-box":"notice-banner error-banner"}><b>{nijiageSyncResult.ok?"Enam model Nijiage berhasil disinkronkan":"Sinkronisasi Nijiage gagal"}</b><p>{nijiageSyncResult.note||nijiageSyncResult.error}</p>{nijiageSyncResult.ok&&Array.isArray(nijiageSyncResult.models)&&<div className="summary-list">{nijiageSyncResult.models.map((m:Row)=><div key={m.model}><span>{m.label}<small>{m.pricing_status==="pending_admin_price_and_cost"?"Modal dan harga jual belum diatur":`Modal ${money(m.provider_cost_idr)} · Margin kotor ${money(m.gross_margin_idr)}`}</small></span><b>{m.pricing_status==="pending_admin_price_and_cost"?"Harga belum diatur":money(m.sale_price_idr)} · Nonaktif</b></div>)}</div>}</div>}
  {nijiageResult&&<div className={nijiageResult.ok?"info-box":"notice-banner error-banner"}>
   <b>{nijiageResult.ok?"Nijiage terhubung":"Pemeriksaan Nijiage"}</b>
   <p>{nijiageResult.ok?("Endpoint katalog berhasil dibaca. "+nijiageResult.model_count+" model ditemukan."):nijiageResult.error}</p>
   {nijiageResult.ok&&Array.isArray(nijiageResult.models)&&nijiageResult.models.length>0&&<div className="summary-list">{nijiageResult.models.map((m:Row)=><div key={m.id}><span>{m.name||m.id}<small>{m.id}</small></span><b>{Array.isArray(m.resolutions)?m.resolutions.join(", "):"Terbaca"}</b></div>)}</div>}
  </div>}
  <div className="stats-grid"><Stat title="Model terdaftar" value={models.length} icon="✧"/><Stat title="Model aktif" value={active.length} icon="●"/><Stat title="Sedang diproses" value={processing.length} icon="◷"/><Stat title="Video selesai" value={completed.length} icon="▣"/></div>
  <div className="panel"><div className="panel-heading"><div><h3>Status konfigurasi</h3><p>Katalog video BOT RENNN mencakup model yang terhubung melalui dua integrasi internal. Harga jual dan status aktif tetap dikendalikan admin.</p></div><div className="heading-actions"><button className="secondary-button" onClick={()=>void load()} disabled={refreshing}>{refreshing?"Memuat...":"↻ Perbarui"}</button><button className="secondary-button" onClick={()=>void checkNijiage()} disabled={nijiageBusy}>{nijiageBusy?"Memeriksa Nijiage...":"✓ Tes koneksi Nijiage"}</button><button className="primary-button" onClick={()=>void syncNijiageSelected()} disabled={nijiageSyncing}>{nijiageSyncing?"Menyinkronkan 6 model...":"⟳ Sinkronkan 6 model Nijiage"}</button><button className="primary-button" onClick={()=>void syncPosbotCatalog()} disabled={syncing}>{syncing?"Mengambil katalog...":"⟳ Sinkronkan katalog PosBot"}</button></div></div>
   <div className="summary-list"><div><span>Katalog PostgreSQL</span><b>{loading?"Memeriksa...":error?"Perlu pemeriksaan":"Terhubung"}</b></div><div><span>Integrasi internal (khusus admin)</span><b>{providers.length?providers.join(", "):"Belum ada"}</b></div><div><span>Status API provider</span><b>{syncing?"Sedang diperiksa":syncMessage?"Berhasil diperiksa":"Belum diperiksa — tekan sinkronisasi"}</b></div></div>
   <div className="info-box">Model dari katalog baru disiapkan nonaktif. Harga jual ditetapkan admin dan tidak pernah menampilkan identitas integrasi kepada pelanggan Telegram.</div>
  </div>
  <div className="panel"><div className="panel-heading"><div><h3>Daftar model generator</h3><p>Model BOT RENNN yang tersimpan di database. Identitas integrasi hanya untuk pengelolaan internal admin dan tidak dikirim ke pelanggan Telegram.</p></div><div className="heading-actions"><button className="secondary-button" onClick={onViewJobs}>Riwayat video</button><button className="primary-button" onClick={onManagePricing}>＋ Kelola model & harga</button></div></div>
   {loading?<div className="empty-state">Memuat katalog model...</div>:models.length===0?<div className="empty-state"><b>Belum ada model terdaftar.</b><br/>Katalog BOT RENNN akan dipulihkan otomatis saat aplikasi dijalankan. Muat ulang jika baru selesai deploy.</div>:<div className="generator-model-grid">{models.map(model=><article className="generator-model-card" key={model.id}>
    <div className="generator-model-top"><div><span className="eyebrow">{String(model.provider||"PROVIDER").toUpperCase()}</span><h3>{model.label||model.model}</h3><small>{model.model}</small></div><span className={"status-badge "+(model.enabled?"active":"muted-status")}>{model.enabled?"Aktif":"Nonaktif"}</span></div>
    <div className="generator-model-price">{money(model.credits_per_generation)} <small>/ generasi</small></div>
    <div className="generator-model-meta"><span>Kategori <b>{model.config?.category||"Belum ditentukan"}</b></span><span>Input <b>{Array.isArray(model.config?.inputs)?model.config.inputs.length+" field":"Belum diatur"}</b></span><span>Output <b>{model.config?.output&&Object.keys(model.config.output).length?Object.keys(model.config.output).length+" spesifikasi":"Belum diatur"}</b></span></div>
    <div className="generator-model-foot"><span>{model.enabled?"Aktif di katalog admin":"Nonaktif — belum ditampilkan ke pelanggan"}</span><button className="mini-button" onClick={onManagePricing}>Kelola</button></div>
   </article>)}</div>}
  </div>
  <div className="panel"><div className="panel-heading"><div><h3>Aktivitas generator</h3><p>Ringkasan pekerjaan yang tercatat di database.</p></div><button className="secondary-button" onClick={onViewJobs}>Buka riwayat</button></div><div className="summary-list"><div><span>Total pekerjaan video</span><b>{number(jobs.length)}</b></div><div><span>Gagal / dibatalkan</span><b>{number(failed.length)}</b></div></div></div>
 </div>;
}