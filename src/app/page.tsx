"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, any>;
type TabKey = "overview" | "users" | "topups" | "generator" | "pricing" | "jobs" | "transactions" | "settings";

const tabs: { id: TabKey; label: string; icon: string; table?: string }[] = [
  { id: "overview", label: "Ringkasan", icon: "◫" },
  { id: "users", label: "Pelanggan", icon: "♙", table: "profiles" },
  { id: "topups", label: "Top Up", icon: "＋", table: "topups" },
  { id: "generator", label: "Generator AI", icon: "✧" },
  { id: "pricing", label: "Harga Generator", icon: "◇", table: "prices" },
  { id: "jobs", label: "Riwayat Video", icon: "▣", table: "jobs" },
  { id: "transactions", label: "Transaksi Kredit", icon: "⇄", table: "transactions" },
  { id: "settings", label: "Pengaturan", icon: "⚙", table: "settings" }
];

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
let supabase: SupabaseClient | null = null;
if (supabaseUrl && supabaseKey) supabase = createClient(supabaseUrl, supabaseKey);

function labelValue(value: any) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
function shortDate(value: any) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}
function titleCase(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export default function Home() {
  const [session, setSession] = useState<any>(null);
  const [profile, setProfile] = useState<Row | null>(null);
  const [email, setEmail] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<TabKey>("overview");
  const [rows, setRows] = useState<Row[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [stats, setStats] = useState({ users: 0, topups: 0, jobs: 0, transactions: 0 });
  const [search, setSearch] = useState("");

  async function loadAdmin(user: any) {
    if (!supabase || !user) return;
    const { data, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) {
      setNotice("Tidak bisa membaca profil admin: " + error.message);
      setProfile(null);
      return;
    }
    if (!data || data.role !== "admin" || data.status !== "active") {
      await supabase.auth.signOut();
      setSession(null);
      setProfile(null);
      setNotice("Akun ini belum memiliki akses admin aktif.");
      return;
    }
    setProfile(data);
    setNotice("");
    loadStats();
  }

  async function loadStats() {
    if (!supabase) return;
    const tables = ["profiles", "topups", "jobs", "transactions"] as const;
    const results = await Promise.all(tables.map((name) => supabase!.from(name).select("*", { count: "exact", head: true })));
    setStats({
      users: results[0].count || 0,
      topups: results[1].count || 0,
      jobs: results[2].count || 0,
      transactions: results[3].count || 0
    });
  }

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session?.user) loadAdmin(data.session.user);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) setTimeout(() => loadAdmin(nextSession.user), 0);
      else setProfile(null);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const current = tabs.find((item) => item.id === tab);
    if (current?.table && profile) loadTable(current.table);
    else setRows([]);
  }, [tab, profile]);

  async function loadTable(table: string) {
    if (!supabase) return;
    setLoadingRows(true);
    const { data, error } = await (supabase as any).from(table).select("*").limit(100);
    if (error) {
      setRows([]);
      setNotice("Tabel " + table + " belum bisa dibaca: " + error.message);
    } else {
      setRows(data || []);
      setNotice("");
    }
    setLoadingRows(false);
  }

  async function sendOtp(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    if (!email.trim()) { setNotice("Masukkan alamat email terlebih dahulu."); return; }
    setBusy(true);
    setNotice("");
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin }
    });
    setBusy(false);
    if (error) setNotice("Link login belum dapat dikirim: " + error.message);
    else { setOtpSent(true); setNotice("Link login sudah dikirim. Periksa kotak masuk dan folder spam email."); }
  }

  async function signOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setTab("overview");
  }

  const activeTab = tabs.find((item) => item.id === tab)!;
  const filteredRows = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return rows;
    return rows.filter((row) => Object.values(row).some((value) => labelValue(value).toLowerCase().includes(q)));
  }, [rows, search]);

  if (!supabase) return (
    <main className="login-shell"><section className="login-card">
      <div className="brand-mark">R</div><p className="eyebrow">BOT RENNN</p><h1>Konfigurasi belum lengkap</h1>
      <p className="muted">Tambahkan NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY pada Environment Variables Vercel, lalu deploy ulang.</p>
    </section></main>
  );

  if (!session || !profile) return (
    <main className="login-shell">
      <section className="login-card">
        <div className="brand-mark">R</div>
        <p className="eyebrow">BOT RENNN · ADMIN</p>
        <h1>Selamat datang kembali</h1>
        <p className="muted">Masuk menggunakan email admin yang sudah terdaftar.</p>
        <form onSubmit={sendOtp} className="login-form">
          <label htmlFor="email">Alamat email</label>
          <input id="email" type="email" autoComplete="email" placeholder="nama@email.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <button className="primary-button" disabled={busy}>{busy ? "Mengirim..." : "Kirim link login"}</button>
        </form>
        {otpSent && <p className="success-note">Periksa email untuk melanjutkan proses login.</p>}
        {notice && <p className="notice">{notice}</p>}
        <p className="login-foot">Akses terbatas untuk administrator.</p>
      </section>
    </main>
  );

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark small">R</div><div><strong>BOT RENNN</strong><span>ADMIN CONSOLE</span></div></div>
        <div className="nav-caption">MENU UTAMA</div>
        <nav>{tabs.map((item) => <button key={item.id} className={tab === item.id ? "nav-item active" : "nav-item"} onClick={() => { setTab(item.id); setSearch(""); }}><span className="nav-icon">{item.icon}</span>{item.label}{tab === item.id && <i />}</button>)}</nav>
        <div className="sidebar-bottom"><div className="online-dot" /> Sistem admin <span>Aktif</span></div>
      </aside>
      <section className="main-area">
        <header className="topbar"><div><p className="eyebrow">PANEL ADMINISTRATOR</p><h1>{activeTab.label}</h1></div><div className="account"><div className="avatar">{(profile.email || session.user.email || "A").slice(0,1).toUpperCase()}</div><div className="account-copy"><strong>{profile.full_name || profile.name || "Administrator"}</strong><span>{session.user.email}</span></div><button className="logout" onClick={signOut}>Keluar</button></div></header>
        {notice && <div className="notice-banner">{notice}<button onClick={() => setNotice("")}>×</button></div>}
        {tab === "overview" ? <>
          <div className="welcome-card"><div><span className="pill">● LIVE CONSOLE</span><h2>Ringkasan Bot Rennn</h2><p>Pantau pengguna, aktivitas generator, top up, dan transaksi dari satu tempat.</p></div><div className="welcome-orb">✧</div></div>
          <div className="stats-grid">
            <Stat title="Total Pelanggan" value={stats.users} icon="♙" />
            <Stat title="Data Top Up" value={stats.topups} icon="＋" />
            <Stat title="Riwayat Video" value={stats.jobs} icon="▣" />
            <Stat title="Transaksi Kredit" value={stats.transactions} icon="⇄" />
          </div>
          <div className="panel"><div className="panel-heading"><div><h3>Aktivitas admin</h3><p>Ringkasan data dari database Bot Rennn.</p></div><button className="secondary-button" onClick={() => { loadStats(); setNotice("Data ringkasan diperbarui."); }}>↻ Perbarui</button></div><div className="activity-row"><span className="activity-icon">✓</span><div><strong>Database terhubung</strong><p>Login admin berhasil dan sesi aktif.</p></div><span className="status-chip">Terhubung</span></div></div>
        </> : tab === "generator" ? <div className="panel feature-panel"><div className="feature-icon">✧</div><h2>Generator AI</h2><p>Halaman administrasi generator sudah disiapkan. Integrasi penyedia AI dan pengaturan model perlu disambungkan menggunakan API key server-side sebelum fitur generasi diaktifkan.</p><div className="info-box">Keamanan: API key AI jangan dimasukkan ke kode frontend atau repository GitHub.</div></div>
        : tab === "settings" ? <div className="panel feature-panel"><div className="feature-icon">⚙</div><h2>Pengaturan sistem</h2><p>Pengaturan akun admin dan konfigurasi sistem tersimpan di database. Pilih tab lain untuk melihat data operasional.</p><button className="secondary-button" onClick={() => loadTable("settings")}>Muat pengaturan database</button></div>
        : <div className="panel data-panel"><div className="panel-heading"><div><h3>{activeTab.label}</h3><p>Menampilkan data dari tabel <code>{activeTab.table}</code>.</p></div><button className="secondary-button" onClick={() => activeTab.table && loadTable(activeTab.table)}>↻ Muat ulang</button></div><div className="table-toolbar"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari data..." /><span>{filteredRows.length} data ditampilkan</span></div>
          {loadingRows ? <div className="empty-state">Memuat data...</div> : filteredRows.length === 0 ? <div className="empty-state">Belum ada data atau tabel belum tersedia.</div> : <div className="table-wrap"><table><thead><tr>{Object.keys(filteredRows[0]).slice(0,7).map((key) => <th key={key}>{titleCase(key)}</th>)}</tr></thead><tbody>{filteredRows.map((row, index) => <tr key={row.id || index}>{Object.keys(filteredRows[0]).slice(0,7).map((key) => <td key={key}>{labelValue(row[key]).slice(0,90)}</td>)}</tr>)}</tbody></table></div>}
        </div>}
        <footer className="footer">BOT RENNN <span>•</span> Admin Console</footer>
      </section>
    </main>
  );
}

function Stat({ title, value, icon }: { title: string; value: number; icon: string }) {
  return <div className="stat-card"><div className="stat-top"><span>{title}</span><b>{icon}</b></div><strong>{value.toLocaleString("id-ID")}</strong><small>Data database</small></div>;
}