"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, any>;
type TabKey = "overview" | "users" | "topups" | "generator" | "pricing" | "jobs" | "transactions" | "settings" | "telegram";
type Profile = { id: string; display_name: string | null; role: string; status: string };
const nav: { id: TabKey; label: string; icon: string }[] = [
  { id: "overview", label: "Ringkasan", icon: "◫" },
  { id: "users", label: "Pelanggan", icon: "♙" },
  { id: "topups", label: "Top Up", icon: "＋" },
  { id: "generator", label: "Generator AI", icon: "✧" },
  { id: "pricing", label: "Harga Generator", icon: "◇" },
  { id: "jobs", label: "Riwayat Video", icon: "▣" },
  { id: "transactions", label: "Transaksi Kredit", icon: "⇄" },
  { id: "telegram", label: "Akun Telegram", icon: "◉" },
  { id: "settings", label: "Pengaturan", icon: "⚙" }
];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const db: SupabaseClient | null = url && key ? createClient(url, key) : null;

const tableByTab: Partial<Record<TabKey, string>> = {
  users: "profiles", topups: "topup_requests", pricing: "generation_pricing",
  jobs: "generation_jobs", transactions: "credit_transactions",
  settings: "platform_settings", telegram: "telegram_accounts"
};
const columns: Record<string, string[]> = {
  profiles: ["display_name", "id", "status", "created_at"],
  topup_requests: ["created_at", "user_id", "amount_idr", "credits_requested", "payment_method", "payment_reference", "status", "admin_note"],
  generation_pricing: ["label", "provider", "model", "credits_per_generation", "enabled"],
  generation_jobs: ["created_at", "user_id", "provider", "model", "prompt", "status", "credits_charged", "result_url"],
  credit_transactions: ["created_at", "user_id", "transaction_type", "amount", "balance_after", "description"],
  platform_settings: ["key", "value", "description", "updated_at"],
  telegram_accounts: ["telegram_username", "telegram_user_id", "user_id", "linked_at"]
};
const titles: Record<string, string> = {
  display_name: "Nama", id: "ID", user_id: "ID Pelanggan", status: "Status", created_at: "Dibuat",
  amount_idr: "Nominal (Rp)", credits_requested: "Kredit Diminta", payment_method: "Metode",
  payment_reference: "Referensi", admin_note: "Catatan Admin", label: "Nama Model", provider: "Provider",
  model: "Model", credits_per_generation: "Harga Kredit", enabled: "Aktif", prompt: "Prompt",
  credits_charged: "Kredit Terpakai", result_url: "Hasil", transaction_type: "Jenis", amount: "Perubahan",
  balance_after: "Saldo Akhir", description: "Keterangan", key: "Kunci", value: "Nilai",
  updated_at: "Diperbarui", telegram_username: "Username Telegram", telegram_user_id: "ID Telegram", linked_at: "Terhubung"
};

function textValue(value: any): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Ya" : "Tidak";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
function dateValue(value: any): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}
function rupiah(value: any): string {
  return "Rp" + Number(value || 0).toLocaleString("id-ID");
}
function errorMessage(error: any): string {
  return error?.message || "Terjadi kesalahan. Silakan coba lagi.";
}

export default function Home() {
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<TabKey>("overview");
  const [rows, setRows] = useState<Row[]>([]);
  const [stats, setStats] = useState({ users: 0, topups: 0, jobs: 0, transactions: 0 });
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState("");

  const loadAdmin = useCallback(async (userId: string) => {
    if (!db) return;
    const { data, error } = await db.from("profiles")
      .select("id,display_name,role,status").eq("id", userId).maybeSingle();
    if (error || !data || data.role !== "admin" || data.status !== "active") {
      await db.auth.signOut();
      setSession(null);
      setProfile(null);
      setNotice(error ? "Tidak bisa memeriksa hak akses: " + error.message : "Akun ini belum memiliki akses admin aktif.");
      return;
    }
    setProfile(data as Profile);
    setNotice("");
  }, []);

  useEffect(() => {
    if (!db) return;
    let alive = true;
    db.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      if (data.session?.user) void loadAdmin(data.session.user.id);
    });
    const { data: listener } = db.auth.onAuthStateChange((_event, nextSession) => {
      if (!alive) return;
      setSession(nextSession);
      if (nextSession?.user) window.setTimeout(() => { if (alive) void loadAdmin(nextSession.user.id); }, 0);
      else setProfile(null);
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, [loadAdmin]);

  const loadStats = useCallback(async () => {
    if (!db) return;
    const [users, topups, jobs, transactions] = await Promise.all([
      db.from("profiles").select("id", { count: "exact", head: true }).eq("role", "user"),
      db.from("topup_requests").select("id", { count: "exact", head: true }),
      db.from("generation_jobs").select("id", { count: "exact", head: true }),
      db.from("credit_transactions").select("id", { count: "exact", head: true })
    ]);
    setStats({
      users: users.count || 0, topups: topups.count || 0,
      jobs: jobs.count || 0, transactions: transactions.count || 0
    });
  }, []);

  const loadTable = useCallback(async (target: TabKey) => {
    if (!db || !profile) return;
    const table = tableByTab[target];
    if (!table) { setRows([]); return; }
    setLoading(true);
    let query: any;
    if (table === "profiles") query = db.from(table).select("id,display_name,role,status,created_at,wallets(balance)").eq("role", "user").order("created_at", { ascending: false }).limit(100);
    else if (table === "topup_requests") query = db.from(table).select("*,profiles!topup_requests_user_id_fkey(display_name)").order("created_at", { ascending: false }).limit(100);
    else if (table === "generation_jobs") query = db.from(table).select("*").order("created_at", { ascending: false }).limit(100);
    else query = db.from(table).select("*").order(table === "platform_settings" ? "key" : table === "telegram_accounts" ? "linked_at" : "created_at", { ascending: false }).limit(100);
    const { data, error } = await query;
    if (error) { setRows([]); setNotice("Gagal memuat " + table + ": " + error.message); }
    else { setRows(data || []); setNotice(""); }
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    if (profile) {
      void loadStats();
      if (tab !== "overview") void loadTable(tab);
    }
  }, [profile, tab, loadStats, loadTable]);

  async function sendLogin(event: FormEvent) {
    event.preventDefault();
    if (!db || !email.trim()) return;
    setSending(true); setNotice(""); setOtpSent(false);
    const { error } = await db.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin }
    });
    setSending(false);
    if (error) setNotice("Link login belum dapat dikirim: " + error.message);
    else { setOtpSent(true); setNotice("Link login dikirim. Buka email yang sama pada perangkat ini untuk masuk."); }
  }

  async function signOut() {
    if (!db) return;
    await db.auth.signOut();
    setSession(null); setProfile(null); setRows([]); setTab("overview");
  }

  async function runRpc(name: string, args: Row, success: string) {
    if (!db) return;
    setBusyId(name); setNotice("");
    const { error } = await db.rpc(name, args);
    setBusyId("");
    if (error) { setNotice(errorMessage(error)); return; }
    setNotice(success);
    await loadStats();
    if (tab !== "overview") await loadTable(tab);
  }

  async function reviewTopup(row: Row, action: "approved" | "rejected") {
    const defaultCredits = String(row.credits_requested || "");
    const creditsText = action === "approved" ? window.prompt("Jumlah kredit yang disetujui:", defaultCredits) : "";
    if (action === "approved" && creditsText === null) return;
    const credits = action === "approved" ? Number(creditsText) : null;
    if (action === "approved" && (!Number.isSafeInteger(credits) || Number(credits) <= 0)) {
      setNotice("Jumlah kredit harus berupa angka bulat lebih dari nol."); return;
    }
    const note = window.prompt("Catatan admin (opsional):", "") ?? "";
    await runRpc("admin_review_topup", {
      p_topup_id: row.id, p_action: action, p_note: note,
      p_credits_awarded: action === "approved" ? credits : null
    }, action === "approved" ? "Top up disetujui dan saldo kredit diperbarui." : "Permintaan top up ditolak.");
  }

  async function changeUserStatus(row: Row) {
    const next = window.prompt("Status baru: active, restricted, atau disabled", row.status === "active" ? "restricted" : "active");
    if (!next) return;
    if (!["active", "restricted", "disabled"].includes(next)) { setNotice("Status tidak dikenal."); return; }
    await runRpc("admin_set_user_status", { p_user_id: row.id, p_status: next }, "Status pelanggan diperbarui.");
  }

  async function adjustCredits(row: Row) {
    const amountText = window.prompt("Masukkan perubahan kredit. Contoh 100 atau -50:", "100");
    if (amountText === null) return;
    const amount = Number(amountText);
    if (!Number.isSafeInteger(amount) || amount === 0) { setNotice("Jumlah kredit harus angka bulat dan tidak boleh nol."); return; }
    const description = window.prompt("Keterangan transaksi:", "Penyesuaian kredit oleh admin") ?? "";
    await runRpc("admin_adjust_credits", { p_user_id: row.id, p_amount: amount, p_description: description }, "Saldo kredit pelanggan diperbarui.");
  }

  async function editPricing(row?: Row) {
    const provider = window.prompt("Provider (contoh: provider AI)", row?.provider || "");
    if (provider === null) return;
    const model = window.prompt("ID model", row?.model || "");
    if (model === null) return;
    const label = window.prompt("Nama yang tampil di aplikasi", row?.label || "");
    if (label === null) return;
    const creditsText = window.prompt("Biaya kredit per generasi", String(row?.credits_per_generation ?? 0));
    if (creditsText === null) return;
    const credits = Number(creditsText);
    if (!Number.isSafeInteger(credits) || credits < 0) { setNotice("Biaya kredit tidak valid."); return; }
    const enabled = window.confirm("Aktifkan pilihan model ini?");
    const configText = window.prompt("Konfigurasi tambahan dalam JSON (jangan masukkan API key)", JSON.stringify(row?.config || {}));
    if (configText === null) return;
    let config: Row;
    try { config = JSON.parse(configText || "{}"); } catch { setNotice("JSON konfigurasi tidak valid."); return; }
    await runRpc("admin_save_generation_pricing", {
      p_id: row?.id || null, p_provider: provider, p_model: model, p_label: label,
      p_credits: credits, p_enabled: enabled, p_config: config
    }, "Harga generator berhasil disimpan.");
  }

  async function editSetting(row: Row) {
    const valueText = window.prompt("Nilai pengaturan dalam format JSON:", JSON.stringify(row.value ?? {}));
    if (valueText === null) return;
    let value: any;
    try { value = JSON.parse(valueText); } catch { setNotice("Format JSON tidak valid."); return; }
    const description = window.prompt("Keterangan pengaturan:", row.description || "") ?? "";
    await runRpc("admin_save_platform_setting", { p_key: row.key, p_value: value, p_description: description }, "Pengaturan berhasil disimpan.");
  }

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(row => Object.values(row).some(value => textValue(value).toLowerCase().includes(q)));
  }, [rows, search]);

  if (!db) return <main className="login-shell"><section className="login-card"><div className="brand-mark">R</div><p className="eyebrow">BOT RENNN</p><h1>Konfigurasi belum lengkap</h1><p className="muted">Tambahkan NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY pada Environment Variables Vercel.</p></section></main>;

  if (!session || !profile) return (
    <main className="login-shell"><section className="login-card">
      <div className="brand-mark">R</div><p className="eyebrow">BOT RENNN · ADMIN</p>
      <h1>Masuk ke panel admin</h1><p className="muted">Gunakan email administrator yang sudah terdaftar. Pendaftaran akun baru tidak tersedia dari halaman ini.</p>
      <form className="login-form" onSubmit={sendLogin}>
        <label htmlFor="email">Alamat email admin</label>
        <input id="email" type="email" autoComplete="email" placeholder="nama@email.com" value={email} onChange={e => setEmail(e.target.value)} required />
        <button className="primary-button" disabled={sending}>{sending ? "Mengirim link..." : "Kirim link login"}</button>
      </form>
      {otpSent && <p className="success-note">Email login sudah dikirim. Periksa kotak masuk dan folder spam.</p>}
      {notice && <p className="notice">{notice}</p>}
      <p className="login-foot">Akses dilindungi autentikasi Supabase dan pemeriksaan peran admin.</p>
    </section></main>
  );

  const active = nav.find(item => item.id === tab)!;
  const table = tableByTab[tab];
  const visibleColumns = table ? columns[table] || Object.keys(filteredRows[0] || {}).slice(0, 7) : [];

  return <main className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark small">R</div><div><strong>BOT RENNN</strong><span>ADMIN CONSOLE</span></div></div>
      <div className="nav-caption">MENU UTAMA</div>
      <nav>{nav.map(item => <button key={item.id} className={tab === item.id ? "nav-item active" : "nav-item"} onClick={() => { setTab(item.id); setSearch(""); setNotice(""); }}><span className="nav-icon">{item.icon}</span>{item.label}</button>)}</nav>
      <div className="sidebar-bottom"><span className="online-dot" /> Sistem admin <b>Aktif</b></div>
    </aside>
    <section className="main-area">
      <header className="topbar"><div><p className="eyebrow">PANEL ADMINISTRATOR</p><h1>{active.label}</h1></div><div className="account"><div className="avatar">{(profile.display_name || "A").slice(0,1).toUpperCase()}</div><div className="account-copy"><strong>{profile.display_name || "Administrator"}</strong><span>{session.user.email}</span></div><button className="logout" onClick={signOut}>Keluar</button></div></header>
      {notice && <div className="notice-banner">{notice}<button onClick={() => setNotice("")}>×</button></div>}
      {tab === "overview" ? <>
        <div className="welcome-card"><div><span className="pill">● ADMIN CONSOLE</span><h2>Ringkasan BOT RENNN</h2><p>Pantau pelanggan, permintaan top up, generator, dan transaksi kredit.</p></div><div className="welcome-orb">✧</div></div>
        <div className="stats-grid">
          <Stat title="Total Pelanggan" value={stats.users} icon="♙" />
          <Stat title="Permintaan Top Up" value={stats.topups} icon="＋" />
          <Stat title="Riwayat Generator" value={stats.jobs} icon="▣" />
          <Stat title="Transaksi Kredit" value={stats.transactions} icon="⇄" />
        </div>
        <div className="panel"><div className="panel-heading"><div><h3>Status sistem</h3><p>Database dan autentikasi admin.</p></div><button className="secondary-button" onClick={() => { void loadStats(); setNotice("Ringkasan diperbarui."); }}>↻ Perbarui</button></div>
          <div className="activity-row"><span className="activity-icon">✓</span><div><strong>Autentikasi admin aktif</strong><p>Akses database mengikuti kebijakan keamanan Supabase.</p></div><span className="status-chip">Terhubung</span></div>
          <div className="activity-row"><span className="activity-icon">!</span><div><strong>Generator AI</strong><p>Fitur generasi video baru bisa dijalankan setelah API provider dipilih dan kredensial server disiapkan.</p></div><span className="pending-chip">Perlu konfigurasi</span></div>
        </div>
      </> : tab === "pricing" ? <>
        <div className="panel"><div className="panel-heading"><div><h3>Harga model generator</h3><p>Kelola provider, model, harga kredit, dan status aktif.</p></div><button className="primary-button compact" onClick={() => void editPricing()}>＋ Tambah model</button></div>
          <p className="info-box">Jangan simpan API key di konfigurasi model atau GitHub. Kredensial provider harus disimpan sebagai Environment Variable server-side di Vercel.</p>
        </div>
        <DataPanel table="generation_pricing" rows={filteredRows} columns={visibleColumns} loading={loading} busyId={busyId} onRefresh={() => void loadTable(tab)} onEditPricing={editPricing} />
      </> : tab === "settings" ? <DataPanel table="platform_settings" rows={filteredRows} columns={visibleColumns} loading={loading} busyId={busyId} onRefresh={() => void loadTable(tab)} onEditSetting={editSetting} />
      : tab === "generator" ? <div className="panel feature-panel"><div className="feature-icon">✧</div><h2>Generator AI</h2><p>Dashboard admin dan pengelolaan harga sudah tersedia. Mesin pembuatan video membutuhkan integrasi provider yang dipilih, API key server-side, endpoint pembuatan tugas, serta callback/polling hasil.</p><div className="info-box">Belum ada kredensial provider AI yang dikonfigurasi pada project ini. Fitur generasi tidak akan menampilkan status berhasil palsu atau memotong kredit sebelum provider siap.</div></div>
      : <DataPanel table={table || ""} rows={filteredRows} columns={visibleColumns} loading={loading} busyId={busyId} search={search} setSearch={setSearch} onRefresh={() => void loadTable(tab)} onReviewTopup={reviewTopup} onChangeUserStatus={changeUserStatus} onAdjustCredits={adjustCredits} />
      }
      <footer className="footer">BOT RENNN <span>•</span> Admin Console</footer>
    </section>
  </main>;
}

function Stat({ title, value, icon }: { title: string; value: number; icon: string }) {
  return <div className="stat-card"><div className="stat-top"><span>{title}</span><b>{icon}</b></div><strong>{value.toLocaleString("id-ID")}</strong><small>Data database</small></div>;
}

function DataPanel({ table, rows, columns: cols, loading, busyId, search, setSearch, onRefresh, onReviewTopup, onChangeUserStatus, onAdjustCredits, onEditPricing, onEditSetting }: {
  table: string; rows: Row[]; columns: string[]; loading: boolean; busyId: string;
  search?: string; setSearch?: (value: string) => void; onRefresh: () => void;
  onReviewTopup?: (row: Row, action: "approved" | "rejected") => void;
  onChangeUserStatus?: (row: Row) => void; onAdjustCredits?: (row: Row) => void;
  onEditPricing?: (row?: Row) => void; onEditSetting?: (row: Row) => void;
}) {
  const label = ({ profiles: "Pelanggan", topup_requests: "Permintaan top up", generation_pricing: "Daftar harga", generation_jobs: "Riwayat video", credit_transactions: "Transaksi kredit", platform_settings: "Pengaturan platform", telegram_accounts: "Akun Telegram" } as Record<string,string>)[table] || "Data";
  return <div className="panel data-panel">
    <div className="panel-heading"><div><h3>{label}</h3><p>Data terbaru dari database BOT RENNN.</p></div><button className="secondary-button" onClick={onRefresh}>↻ Muat ulang</button></div>
    {setSearch && <div className="table-toolbar"><input value={search || ""} onChange={e => setSearch(e.target.value)} placeholder="Cari data..." /><span>{rows.length} baris</span></div>}
    {loading ? <div className="empty-state">Memuat data...</div> : rows.length === 0 ? <div className="empty-state">Belum ada data untuk ditampilkan.</div> : <div className="table-wrap"><table><thead><tr>{cols.map(col => <th key={col}>{titles[col] || col}</th>)}<th>Aksi</th></tr></thead><tbody>{rows.map((row, i) => <tr key={row.id || row.key || row.user_id || i}>
      {cols.map(col => <td key={col}>{col === "created_at" || col === "updated_at" || col === "linked_at" ? dateValue(row[col]) : col === "amount_idr" ? rupiah(row[col]) : col === "result_url" && row[col] ? <a href={row[col]} target="_blank" rel="noreferrer">Buka hasil</a> : col === "prompt" ? textValue(row[col]).slice(0,100) : col === "value" ? textValue(row[col]).slice(0,100) : textValue(row[col])}</td>)}
      <td><div className="row-actions">
        {table === "topup_requests" && row.status === "pending" && <><button className="mini-button approve" disabled={!!busyId} onClick={() => onReviewTopup?.(row,"approved")}>Setujui</button><button className="mini-button reject" disabled={!!busyId} onClick={() => onReviewTopup?.(row,"rejected")}>Tolak</button></>}
        {table === "profiles" && <><button className="mini-button" disabled={!!busyId} onClick={() => onAdjustCredits?.(row)}>Atur kredit</button><button className="mini-button" disabled={!!busyId} onClick={() => onChangeUserStatus?.(row)}>Ubah status</button></>}
        {table === "generation_pricing" && <button className="mini-button" disabled={!!busyId} onClick={() => onEditPricing?.(row)}>Edit</button>}
        {table === "platform_settings" && <button className="mini-button" disabled={!!busyId} onClick={() => onEditSetting?.(row)}>Edit</button>}
        {table !== "topup_requests" && table !== "profiles" && table !== "generation_pricing" && table !== "platform_settings" && <span className="muted-cell">—</span>}
      </div></td>
    </tr>)}</tbody></table></div>}
  </div>;
}
