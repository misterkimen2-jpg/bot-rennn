# BOT RENNN

Aplikasi dashboard administrasi BOT RENNN berbasis Next.js dan Supabase.

## Struktur
- `src/app/page.tsx` — dashboard admin.
- `src/app/globals.css` — tampilan responsif.
- `src/app/layout.tsx` — metadata dan layout aplikasi.
- Supabase — autentikasi, profil, saldo kredit, top up, riwayat generasi, harga model, dan akun Telegram.
- Supabase Edge Function `telegram-bot` — webhook Telegram yang sudah ada pada project Supabase.

## Fitur dashboard
- Login admin melalui magic link email (akun harus sudah terdaftar dan memiliki role `admin` serta status `active`).
- Ringkasan pelanggan, top up, riwayat generator, dan transaksi.
- Pengelolaan status pelanggan dan penyesuaian saldo melalui RPC yang memeriksa role admin.
- Persetujuan/penolakan top up melalui RPC transaksi database.
- Pengelolaan harga model generator dan pengaturan platform.
- Riwayat video dan akun Telegram.

## Environment Variables
Isi pada Vercel (Production, Preview bila diperlukan):
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

Jangan pernah menaruh service-role key, token Telegram, atau API key provider AI di variabel `NEXT_PUBLIC_*`, kode frontend, atau repository.

## Menjalankan lokal
Dari folder `src`:
```bash
npm install
npm run dev
```

## Catatan integrasi AI
Dashboard dan pengelolaan harga sudah terhubung ke struktur database. Pembuatan video belum diaktifkan karena provider/model API dan kredensial server-side belum ditentukan. Jangan aktifkan harga model sebelum provider benar-benar terhubung dan proses job, callback/polling, debit/refund kredit, serta penyimpanan hasil selesai diuji.

## Keamanan
- RLS Supabase harus tetap aktif.
- RPC admin melakukan pemeriksaan `private.is_admin()`.
- Login halaman tidak membuat akun baru.
- API key dan service-role key hanya boleh berada di environment server.
