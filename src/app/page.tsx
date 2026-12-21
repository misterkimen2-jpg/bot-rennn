"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, any>;
type TabKey = "overview" | "users" | "topups" | "generator" | "pricing" | "jobs" | "transactions" | "telegram" | "settings";
type Profile = { id: string; display_name: string | null; role: string; status: string };
type CreditMode = "add" | "subtract";
const nav: { id: TabKey; label: string; icon: string }[] = [
  { id: "overview", label: "Ringkasan", icon: "⌂" },
  { id: "users", label: "Pelanggan", icon: "♙" },
  { id: "topups", label: "Top Up", icon: "＋" },
  { id: "generator", label: "Generator AI", icon: "✧" },
  { id: "pricing", label: "Harga Generator", icon: "◇" },
  { id: "jobs", label: "Riwayat Video", icon: "▣" },
  { id: "transactions", label: "Transaksi Rupiah", icon: "⇄" },
  { id: "telegram", label: "Akun Telegram", icon: "◉" },
  { id: "settings", label: "Pengaturan", icon: "⚙" }
];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const db: SupabaseClient | null = url && key ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;
const tableByTab: Partial<Record<TabKey, string>> = {
  users: "profiles", topups: "topup_requests", pricing: "generation_pricing",
  jobs: "generation_jobs", transactions: "credit_transactions",
  telegram: "telegram_accounts", settings: "platform_settings"
};
const columns: Record<string, string[]> = {
  topup_requests: ["created_at", "customer_name", "amount_idr", "credits_requested", "payment_method", "payment_reference", "proof_url", "status", "admin_note"],
  generation_pricing: ["label", "model", "credits_per_generation", "enabled", "config"],
  generation_jobs: ["created_at", "user_id", "platform", "model_display_label", "prompt", "status", "credits_charged", "result_url", "error_message"],
  credit_transactions: ["created_at", "user_id", "transaction_type", "amount", "balance_after", "description"],
  platform_settings: ["key", "value", "description", "updated_at"],
  telegram_accounts: ["telegram_first_name", "telegram_last_name", "telegram_username", "telegram_user_id", "user_id", "linked_at"]
};
const titles: Record<string, string> = {
  customer_name: "Pelanggan", user_id: "ID Pelanggan", amount_idr: "Nominal", credits_requested: "Saldo Rupiah masuk", model_display_label: "Nama model",
  payment_method: "Metode", payment_reference: "Referensi", proof_url: "Bukti bayar", status: "Status",
  admin_note: "Catatan admin", label: "Nama model", provider: "Provider", model: "Model",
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
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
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
      if (table === "generation_jobs") {
        const { data: catalogRows } = await db.from("generation_pricing").select("model,label").eq("provider", "posbot");
        for (const modelRow of catalogRows || []) modelNames[String(modelRow.model)] = String(modelRow.label || modelRow.model);
      }
      const normalized = (data || []).map((r: Row) => {
        const account = table === "topup_requests" ? r.profiles : r;
        const telegram = account?.telegram_accounts;
        const telegramAccount = Array.isArray(telegram) ? telegram[0] : telegram;
        const username = telegramAccount?.telegram_username;
        const firstName = telegramAccount?.telegram_first_name;
        const lastName = telegramAccount?.telegram_last_name;
        const telegramDisplayName = [firstName, lastName].filter(Boolean).join(" ").trim();
        const displayName = account?.display_name;
        if (table === "topup_requests") return { ...r, customer_name: telegramDisplayName || displayName || (username ? (String(username).startsWith("@") ? username : "@" + username) : "Pelanggan") };
        if (table === "generation_jobs") return { ...r, model_display_label: modelNames[String(r.model || "")] || "Model lama" };
        return { ...r, telegram_username: username || null, telegram_first_name: firstName || null, telegram_last_name: lastName || null, telegram_display_name: telegramDisplayName || null };
      });
      setRows(normalized); setPage(1); setNotice("");
    }
    setLoading(false);
  }, [profile]);

  useEffect(() => { if (profile) { void loadStats(); if (tab !== "overview" && tab !== "generator") void loadTable(tab); } }, [profile, tab, loadStats, loadTable]);
  async function sendLogin(event: FormEvent) {
    event.preventDefault();
    if (!db || !email.trim()) return;
    setSending(true); setNotice(""); setOtpSent(false);
    const { error } = await db.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: window.location.origin } });
    setSending(false);
    if (error) notify("Link login gagal dikirim: " + error.message, "error");
    else { setOtpSent(true); notify("Link login dikirim. Buka email admin pada perangkat ini."); }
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
    setCreditCustomer(row); setCreditMode(mode); setCreditAmount(""); setCreditReason(mode === "add" ? "Penambahan saldo Rupiah oleh admin" : "Penyesuaian saldo Rupiah oleh admin");
  }
  async function submitCredit(event: FormEvent) {
    event.preventDefault();
    if (!creditCustomer) return;
    const n = Number(creditAmount);
    if (!Number.isSafeInteger(n) || n <= 0) { notify("Nominal Rupiah harus angka bulat lebih dari nol.", "error"); return; }
    if (creditMode === "subtract" && n > walletBalance(creditCustomer)) { notify("Saldo Rupiah pelanggan tidak mencukupi.", "error"); return; }
    setCreditSaving(true);
    const { error } = await db!.rpc("admin_adjust_credits", {
      p_user_id: creditCustomer.id, p_amount: creditMode === "add" ? n : -n,
      p_description: creditReason.trim() || (creditMode === "add" ? "Penambahan saldo Rupiah admin" : "Pengurangan saldo Rupiah admin")
    });
    setCreditSaving(false);
    if (error) { notify(error.message, "error"); return; }
    setCreditCustomer(null);
    notify(creditMode === "add" ? "Saldo Rupiah berhasil ditambahkan." : "Saldo Rupiah berhasil dikurangi.");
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

  if (!db) return <main className="login-shell"><section className="login-card"><div className="brand-mark">R</div><p className="eyebrow">BOT RENNN</p><h1>Konfigurasi belum lengkap</h1><p className="muted">NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY belum dipasang di Vercel.</p></section></main>;
  if (!session || !profile) return <main className="login-shell"><section className="login-card"><div className="brand-mark">R</div><p className="eyebrow">BOT RENNN · ADMIN</p><h1>Masuk ke panel admin</h1><p className="muted">Gunakan email administrator yang sudah terdaftar.</p><form className="login-form" onSubmit={sendLogin}><label htmlFor="email">Email admin</label><input id="email" type="email" autoComplete="email" placeholder="nama@email.com" value={email} onChange={e => setEmail(e.target.value)} required /><button className="primary-button" disabled={sending}>{sending ? "Mengirim..." : "Kirim link login"}</button></form>{otpSent && <p className="success-note">Link login sudah dikirim. Periksa kotak masuk dan folder spam.</p>}{notice && <p className={noticeType === "error" ? "notice" : "success-note"}>{notice}</p>}<p className="login-foot">Akses dilindungi Supabase Auth, peran admin, dan Row Level Security.</p></section></main>;

  return <main className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark small">R</div><div><strong>BOT RENNN</strong><span>ADMIN CONSOLE</span></div></div><div className="nav-caption">MENU UTAMA</div><nav>{nav.map(item => <button key={item.id} className={tab === item.id ? "nav-item active" : "nav-item"} onClick={() => { setTab(item.id); setSearch(""); setNotice(""); setPage(1); }}><span className="nav-icon">{item.icon}</span>{item.label}</button>)}</nav><div className="sidebar-bottom"><span className="online-dot" /> Admin aktif <b>●</b></div></aside>
    <section className="main-area">
      <header className="topbar"><div><p className="eyebrow">PANEL ADMINISTRATOR</p><h1>{active.label}</h1></div><div className="account"><div className="avatar">{(profile.display_name || "A").slice(0,1).toUpperCase()}</div><div className="account-copy"><strong>{profile.display_name || "Administrator"}</strong><span>{session.user.email}</span></div><button className="logout" onClick={signOut}>Keluar</button></div></header>
      {notice && <div className={noticeType === "error" ? "notice-banner error-banner" : "notice-banner"}>{notice}<button onClick={() => setNotice("")}>×</button></div>}
      {tab === "overview" ? <><div className="welcome-card"><div><span className="pill">● ADMIN CONSOLE</span><h2>Selamat datang di BOT RENNN</h2><p>Kelola pelanggan, saldo Rupiah, pembayaran, generator, dan aktivitas platform.</p></div><div className="welcome-orb">✧</div></div>
        <div className="stats-grid"><Stat title="Total pelanggan" value={stats.users} icon="♙" /><Stat title="Top up menunggu" value={stats.pending} icon="◷" /><Stat title="Total pekerjaan video" value={stats.jobs} icon="▣" /><Stat title="Total saldo Rupiah" value={stats.credits} icon="✦" /></div>
        <div className="quick-grid"><button className="quick-card" onClick={() => setTab("users")}><b>♙</b><span>Kelola pelanggan</span><small>Tambah / kurangi saldo Rupiah</small></button><button className="quick-card" onClick={() => setTab("topups")}><b>＋</b><span>Periksa top up</span><small>{number(stats.pending)} menunggu persetujuan</small></button><button className="quick-card" onClick={() => setTab("transactions")}><b>⇄</b><span>Riwayat Rupiah</span><small>Lihat seluruh transaksi</small></button><button className="quick-card" onClick={() => setTab("pricing")}><b>◇</b><span>Harga generator</span><small>Atur biaya penggunaan</small></button></div>
        <div className="panel"><div className="panel-heading"><div><h3>Ringkasan sistem</h3><p>Data langsung dari database BOT RENNN.</p></div><button className="secondary-button" onClick={() => { void loadStats(); notify("Ringkasan diperbarui."); }}>↻ Perbarui</button></div><div className="summary-list"><div><span>Total permintaan top up</span><b>{number(stats.topups)}</b></div><div><span>Total transaksi Rupiah</span><b>{number(stats.transactions)}</b></div><div><span>Total saldo seluruh pelanggan</span><b>Rp{number(stats.credits)}</b></div></div></div>
      </> : tab === "generator" ? <div className="panel feature-panel"><div className="feature-icon">✧</div><h2>Generator AI</h2><p>Panel ini menyiapkan pengelolaan pekerjaan video dan harga model. Mesin generasi belum dapat diaktifkan sebelum provider API, kredensial server, endpoint job, dan proses callback/polling ditentukan.</p><div className="info-box">Belum ada provider API yang dikonfigurasi. Tidak ada saldo Rupiah yang akan dipotong untuk proses yang belum benar-benar dijalankan.</div><button className="primary-button" onClick={() => setTab("jobs")}>Lihat riwayat video</button></div>
      : tab === "users" ? <CustomersPanel rows={pagedRows} loading={loading} search={search} onSearch={v => {setSearch(v);setPage(1);}} onRefresh={() => void loadTable("users")} onAdd={r => openCredit(r,"add")} onSubtract={r => openCredit(r,"subtract")} onStatus={changeUserStatus} page={page} pageSize={pageSize} total={filteredRows.length} onPage={setPage} />
      : table ? <DataPanel table={table} rows={pagedRows} loading={loading} search={search} onSearch={v => {setSearch(v);setPage(1);}} onRefresh={() => void loadTable(tab)} onReviewTopup={reviewTopup} onEditPricing={editPricing} onEditSetting={editSetting} page={page} pageSize={pageSize} total={filteredRows.length} onPage={setPage} /> : null}
      <footer className="footer">BOT RENNN <span>•</span> Admin Console</footer>
    </section>
    {creditCustomer && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setCreditCustomer(null); }}><section className="credit-modal"><button className="modal-close" onClick={() => setCreditCustomer(null)}>×</button><span className={creditMode === "add" ? "modal-kicker positive" : "modal-kicker negative"}>{creditMode === "add" ? "TAMBAH SALDO" : "KURANGI SALDO"}</span><h2>{creditMode === "add" ? "Tambah saldo Rupiah pelanggan" : "Kurangi saldo Rupiah pelanggan"}</h2><p className="muted">{customerLabel(creditCustomer)} · Saldo saat ini <b>Rp{number(walletBalance(creditCustomer))}</b></p><form onSubmit={submitCredit} className="credit-form"><label>Nominal Rupiah</label><input type="number" min="1" step="1" inputMode="numeric" placeholder="Contoh: 10000" value={creditAmount} onChange={e => setCreditAmount(e.target.value)} required /><label>Keterangan transaksi</label><input type="text" maxLength={250} value={creditReason} onChange={e => setCreditReason(e.target.value)} placeholder="Alasan perubahan saldo" /><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCreditCustomer(null)}>Batal</button><button className={creditMode === "add" ? "primary-button" : "danger-button"} disabled={creditSaving}>{creditSaving ? "Memproses..." : creditMode === "add" ? "Tambah saldo" : "Kurangi saldo"}</button></div></form></section></div>}
  </main>;
}

function Stat({title,value,icon}:{title:string;value:number;icon:string}) { return <div className="stat-card"><div className="stat-top"><span>{title}</span><b>{icon}</b></div><strong>{number(value)}</strong><small>Data database</small></div>; }

function CustomersPanel({rows,loading,search,onSearch,onRefresh,onAdd,onSubtract,onStatus,page,pageSize,total,onPage}:{rows:Row[];loading:boolean;search:string;onSearch:(v:string)=>void;onRefresh:()=>void;onAdd:(r:Row)=>void;onSubtract:(r:Row)=>void;onStatus:(r:Row)=>void;page:number;pageSize:number;total:number;onPage:(p:number)=>void}) {
  return <div className="panel data-panel"><div className="panel-heading"><div><h3>Daftar pelanggan</h3><p>Atur saldo setiap pelanggan secara langsung dan tercatat di riwayat transaksi.</p></div><button className="secondary-button" onClick={onRefresh}>↻ Muat ulang</button></div><div className="table-toolbar"><input value={search} onChange={e=>onSearch(e.target.value)} placeholder="Cari username Telegram atau ID pelanggan..." /><span>{number(total)} pelanggan</span></div>
    {loading ? <div className="empty-state">Memuat pelanggan...</div> : rows.length === 0 ? <div className="empty-state">Belum ada pelanggan yang cocok.</div> : <div className="customer-list">{rows.map(row=><article className="customer-card" key={row.id}><div className="customer-main"><div className="customer-avatar">{(row.telegram_display_name || row.display_name || row.telegram_username || "P").slice(0,1).toUpperCase()}</div><div className="customer-meta"><strong>{row.telegram_display_name || row.display_name || (row.telegram_username ? (String(row.telegram_username).startsWith("@") ? row.telegram_username : "@" + row.telegram_username) : "Nama Telegram belum tersimpan")}</strong><small>{row.telegram_username ? "@" + String(row.telegram_username).replace(/^@/, "") + " · " : ""}<span title={row.id}>ID: {row.id}</span></small><span className={row.status === "active" ? "status-badge active" : "status-badge muted-status"}>{row.status}</span></div><div className="customer-balance"><small>SALDO RUPIAH</small><b>{number(walletBalance(row))}</b></div></div><div className="customer-actions"><button className="add-credit-btn" onClick={()=>onAdd(row)}>＋ Tambah saldo</button><button className="subtract-credit-btn" onClick={()=>onSubtract(row)}>− Kurangi saldo</button><button className="secondary-button status-action" onClick={()=>onStatus(row)}>Ubah status</button></div><small className="customer-date">Bergabung {date(row.created_at)}</small></article>)}</div>}
    <Pagination page={page} pageSize={pageSize} total={total} onPage={onPage}/>
  </div>;
}

function DataPanel({table,rows,loading,search,onSearch,onRefresh,onReviewTopup,onEditPricing,onEditSetting,page,pageSize,total,onPage}:{table:string;rows:Row[];loading:boolean;search:string;onSearch:(v:string)=>void;onRefresh:()=>void;onReviewTopup:(r:Row,a:"approved"|"rejected")=>void;onEditPricing:(r?:Row)=>void;onEditSetting:(r:Row)=>void;page:number;pageSize:number;total:number;onPage:(p:number)=>void}) {
  const label:Record<string,string>={topup_requests:"Permintaan top up",generation_pricing:"Harga model generator",generation_jobs:"Riwayat video",credit_transactions:"Riwayat transaksi Rupiah",telegram_accounts:"Akun Telegram",platform_settings:"Pengaturan platform"};
  return <div className="panel data-panel"><div className="panel-heading"><div><h3>{label[table]||"Data"}</h3><p>{table === "generation_pricing" ? "Hanya model yang diaktifkan di sini yang akan ditampilkan di Telegram. Konfigurasi JSON menyimpan input, batas media, dan spesifikasi output." : "Kelola dan pantau data terbaru dari database."}</p></div><div className="heading-actions">{table==="generation_pricing"&&<button className="primary-button" onClick={()=>onEditPricing()}>＋ Tambah model</button>}<button className="secondary-button" onClick={onRefresh}>↻ Muat ulang</button></div></div><div className="table-toolbar"><input value={search} onChange={e=>onSearch(e.target.value)} placeholder="Cari data..." /><span>{number(total)} data</span></div>
    {loading ? <div className="empty-state">Memuat data...</div> : rows.length===0 ? <div className="empty-state">Belum ada data.</div> : <div className="table-wrap"><table><thead><tr>{columns[table].map(c=><th key={c}>{titles[c]||c}</th>)}<th>Aksi</th></tr></thead><tbody>{rows.map(row=><tr key={row.id||row.key}><td>{date(row.created_at)}</td>{columns[table].filter(c=>c!=="created_at").map(c=><td key={c}>{c==="amount_idr"?money(row[c]):c==="proof_url"&&row[c]?<a href={row[c]} target="_blank" rel="noreferrer">Lihat bukti ↗</a>:c==="result_url"&&row[c]?<a href={row[c]} target="_blank" rel="noreferrer">Buka hasil ↗</a>:c==="value"||c==="config"?<span className="truncate-cell">{val(row[c])}</span>:c==="prompt"||c==="error_message"?<span className="truncate-cell">{val(row[c])}</span>:c==="enabled"?<span className={row[c]?"status-badge active":"status-badge muted-status"}>{row[c]?"Aktif":"Nonaktif"}</span>:c==="status"?<span className={"status-badge "+(row[c]==="approved"||row[c]==="completed"||row[c]==="active"?"active":row[c]==="pending"?"pending":"muted-status")}>{val(row[c])}</span>:val(row[c])}</td>)}<td><div className="row-actions">{table==="topup_requests"&&row.status==="pending"&&<><button className="mini-button approve" onClick={()=>onReviewTopup(row,"approved")}>Setujui</button><button className="mini-button reject" onClick={()=>onReviewTopup(row,"rejected")}>Tolak</button></>}{table==="generation_pricing"&&<button className="mini-button" onClick={()=>onEditPricing(row)}>Edit</button>}{table==="platform_settings"&&<button className="mini-button" onClick={()=>onEditSetting(row)}>Edit</button>}{table!=="topup_requests"&&table!=="generation_pricing"&&table!=="platform_settings"&&<span className="muted-cell">—</span>}</div></td></tr>)}</tbody></table></div>}
    <Pagination page={page} pageSize={pageSize} total={total} onPage={onPage}/>
  </div>;
}
function Pagination({page,pageSize,total,onPage}:{page:number;pageSize:number;total:number;onPage:(p:number)=>void}) { const pages=Math.max(1,Math.ceil(total/pageSize));return <div className="pagination"><span>Menampilkan {total===0?0:(page-1)*pageSize+1}–{Math.min(page*pageSize,total)} dari {number(total)}</span><div><button disabled={page<=1} onClick={()=>onPage(page-1)}>‹ Sebelumnya</button><b>{page}/{pages}</b><button disabled={page>=pages} onClick={()=>onPage(page+1)}>Berikutnya ›</button></div></div>; }
