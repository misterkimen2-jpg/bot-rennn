import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("[kosting-schema] DATABASE_URL Kosting belum tersedia.");

const pool = new Pool({
  connectionString: databaseUrl,
  max: 1,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 10000,
});

const requiredTables = [
  "admin_broadcasts", "admin_telegram_whitelist", "affiliate_accounts",
  "affiliate_commissions", "affiliate_pending_referrals", "affiliate_referrals",
  "affiliate_settings", "affiliate_withdrawals", "credit_transactions",
  "generation_download_tokens", "generation_jobs", "generation_pricing",
  "platform_settings", "profiles", "sml_generator_sessions", "telegram_accounts",
  "telegram_bot_messages", "telegram_generator_sessions", "telegram_group_memberships",
  "topup_payment_events", "topup_requests", "wallets"
];

const client = await pool.connect();
try {
  await client.query("SELECT 1");
  const state = await client.query(
    "SELECT to_regclass('public.profiles') AS profiles, to_regclass('auth.users') AS auth_users"
  );

  if (state.rows[0].profiles) {
    const found = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1::text[])",
      [requiredTables]
    );
    const names = new Set(found.rows.map((row) => row.tablename));
    const missing = requiredTables.filter((name) => !names.has(name));
    if (missing.length || !state.rows[0].auth_users) {
      throw new Error("[kosting-schema] Skema terlihat sudah terpasang tetapi tidak lengkap. Tidak menjalankan ulang otomatis agar data/constraint tidak rusak. Tabel/objek kurang: " + [...missing, ...(!state.rows[0].auth_users ? ["auth.users"] : [])].join(", "));
    }
    console.log("[kosting-schema] schema already present; verified", requiredTables.length, "public tables");
  } else {
    const partial = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1::text[])",
      [requiredTables]
    );
    if (partial.rowCount) {
      throw new Error("[kosting-schema] Database berisi sebagian tabel BOT RENNN tetapi public.profiles belum ada. Migrasi otomatis dihentikan demi keamanan data.");
    }

    const schemaSql = await readFile(join(process.cwd(), "db/migrations/001_kosting_schema.sql"), "utf8");
    console.log("[kosting-schema] applying PostgreSQL schema in one transaction");
    await client.query("BEGIN");
    await client.query(schemaSql);
    await client.query("COMMIT");
    console.log("[kosting-schema] schema migration committed");
  }

  const adminCheck = await client.query(
    "SELECT id FROM public.profiles WHERE role='admin' AND status='active' ORDER BY created_at ASC LIMIT 1"
  );
  if (!adminCheck.rowCount) {
    const adminId = randomUUID();
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO auth.users(id,email,raw_user_meta_data,raw_app_meta_data,email_confirmed_at,created_at,updated_at) VALUES($1,$2,$3::jsonb,$4::jsonb,now(),now(),now())",
      [adminId, "admin@bot-rennn.local", JSON.stringify({ full_name: "Admin BOT RENNN" }), JSON.stringify({ provider: "password", providers: ["password"] })]
    );
    await client.query(
      "INSERT INTO public.profiles(id,display_name,role,status) VALUES($1,'Admin BOT RENNN','admin','active')",
      [adminId]
    );
    await client.query("COMMIT");
    console.log("[kosting-schema] initial admin profile created");
  } else {
    console.log("[kosting-schema] active admin profile already exists");
  }

  // Apply idempotent forward-only compatibility fixes on every startup.
  // This file uses CREATE OR REPLACE FUNCTION and is safe to re-run.
  const ownerAdminSql = await readFile(join(process.cwd(), "db/migrations/002_owner_admin_generation.sql"), "utf8");
  await client.query("BEGIN");
  await client.query(ownerAdminSql);
  await client.query("COMMIT");
  console.log("[kosting-schema] owner admin generation policy verified");

  // Restore BOT RENNN's complete SML catalog without overwriting admin prices or activation flags.
  const smlCatalogSql = await readFile(join(process.cwd(), "db/migrations/003_restore_sml_catalog.sql"), "utf8");
  await client.query("BEGIN");
  await client.query(smlCatalogSql);
  await client.query("COMMIT");
  console.log("[kosting-schema] BOT RENNN video catalog verified (PosBot + SML)");

  // Add the newly documented Seedance 2.6 variants without assigning customer prices.
  const seedance26Sql = await readFile(join(process.cwd(), "db/migrations/004_add_seedance_26_catalog.sql"), "utf8");
  await client.query("BEGIN");
  await client.query(seedance26Sql);
  await client.query("COMMIT");
  console.log("[kosting-schema] Seedance 2.6 catalog verified (admin pricing required)");

  // Hide the legacy Kling Standard entry because the live PosBot catalog does not contain it.
  // Keep it disabled until the provider explicitly lists and verifies this model.
  const providerCatalogSql = await readFile(join(process.cwd(), "db/migrations/005_provider_catalog_alignment.sql"), "utf8");
  await client.query("BEGIN");
  await client.query(providerCatalogSql);
  await client.query("COMMIT");
  console.log("[kosting-schema] provider catalog alignment verified");

  // Register the verified PosBot Motion Control model. Preserve any admin-edited sale price.
  const motionControlSql = await readFile(join(process.cwd(), "db/migrations/006_posbot_motion_control.sql"), "utf8");
  await client.query("BEGIN");
  await client.query(motionControlSql);
  await client.query("COMMIT");
  console.log("[kosting-schema] PosBot Motion Control catalog verified");

  // Register all six selected Nijiage models in Kosting PostgreSQL.
  // New rows are enabled; existing admin activation flags and sale prices are preserved.
  const nijiageCatalogSql = await readFile(join(process.cwd(), "db/migrations/007_nijiage_catalog.sql"), "utf8");
  await client.query("BEGIN");
  await client.query(nijiageCatalogSql);
  await client.query("COMMIT");
  const nijiageSpecsSql = await readFile(join(process.cwd(), "db/migrations/008_nijiage_model_specs.sql"), "utf8");
  await client.query("BEGIN");
  await client.query(nijiageSpecsSql);
  await client.query("COMMIT");
  // Temporary read-only schema audit: fetch official model metadata without submitting a paid job.
  if (process.env.NIJIAGE_API_KEY) {
    try {
      const response = await fetch("https://api.nijiage.com/v1/videos/models", {
        headers: { Authorization: "Bearer " + process.env.NIJIAGE_API_KEY, Accept: "application/json" },
        signal: AbortSignal.timeout(20000)
      });
      const body = await response.json();
      const targetIds = new Set(["minimax-h3-线路5","muye-happywan-720p","muye-seedance-2.6-flash-1080p","muye-seedance-2.6-1080p","seedance-2.5-line-e","kling-v4.5-preview-line-t1080","kling-v4.5按次","kling-v4.5-preview"]);
      const found = [];
      const visit = (value, depth = 0) => {
        if (depth > 8 || value == null) return;
        if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
        if (typeof value !== "object") return;
        const id = String(value.id || value.model || value.model_id || value.model_key || value.key || "");
        if (targetIds.has(id)) found.push(value);
        for (const child of Object.values(value)) if (child && typeof child === "object") visit(child, depth + 1);
      };
      visit(body);
      console.log("[NIJIAGE_SELECTED_MODEL_SPECS]", JSON.stringify({ http_status: response.status, top_level_keys: Object.keys(body || {}), matched: found.length }));\n      for (const item of found) console.log("[NIJIAGE_MODEL_SPEC]", JSON.stringify({ id: item.id || item.model || item.model_id || item.model_key || item.key, name: item.name, spec: item.spec, input: item.input, schema: item.schema }));
    } catch (error) {
      console.error("[NIJIAGE_SELECTED_MODEL_SPECS_FAILED]", String(error).slice(0, 250));
    }
  }
  const nijiageCheck = await client.query(
    "SELECT model, enabled, credits_per_generation FROM public.generation_pricing WHERE provider='nijiage' AND model = ANY($1::text[]) ORDER BY model",
    [["minimax-h3-线路5","muye-happywan-720p","muye-seedance-2.6-flash-1080p","muye-seedance-2.6-1080p","seedance-2.5-line-e","kling-v4.5-preview-line-t1080"]]
  );
  if (nijiageCheck.rowCount !== 6) throw new Error("[kosting-schema] Nijiage catalog verification failed: expected 6 models, found " + nijiageCheck.rowCount);
  console.log("[kosting-schema] Nijiage catalog verified:", nijiageCheck.rows.map((row) => row.model + (row.enabled ? " (enabled)" : " (disabled)")).join(", "));

  const verify = await client.query(
    "SELECT count(*)::int AS table_count FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1::text[])",
    [requiredTables]
  );
  if (verify.rows[0].table_count !== requiredTables.length) {
    throw new Error("[kosting-schema] Post-migration verification failed.");
  }
  console.log("[kosting-schema] verification passed:", verify.rows[0].table_count, "tables");
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  console.error("[kosting-schema] migration failed:", error);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
