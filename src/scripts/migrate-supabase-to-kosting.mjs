import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { Pool } from "pg";

const enabled = process.env.RUN_SUPABASE_TO_KOSTING_MIGRATION === "true";
if (!enabled) {
  console.log("[db-migration] disabled; skipping initial Supabase snapshot");
  process.exit(0);
}

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.DATABASE_URL;
if (!supabaseUrl || !serviceKey || !databaseUrl) {
  throw new Error("[db-migration] SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and DATABASE_URL are required");
}

const source = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 15000 });
const migrationKey = "supabase_public_snapshot_2026_12_v1";
const tableOrder = [
  "profiles",
  "wallets",
  "telegram_accounts",
  "admin_telegram_whitelist",
  "platform_settings",
  "generation_pricing",
  "telegram_group_memberships",
  "telegram_bot_messages",
  "generation_jobs",
  "topup_requests",
  "topup_payment_events",
  "credit_transactions",
  "affiliate_accounts",
  "affiliate_settings",
  "affiliate_pending_referrals",
  "affiliate_referrals",
  "affiliate_commissions",
  "affiliate_withdrawals",
  "admin_broadcasts",
  "telegram_generator_sessions",
  "sml_generator_sessions",
  "generation_download_tokens"
];

const quote = (value) => '"' + String(value).replaceAll('"', '""') + '"';
async function fetchAllRows(table) {
  const rows = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await source.from(table).select("*").range(from, from + pageSize - 1);
    if (error) throw new Error("[db-migration] Failed reading " + table + ": " + error.message);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}
async function fetchAuthUsers() {
  const users = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await source.auth.admin.listUsers({ page, perPage: 500 });
    if (error) throw new Error("[db-migration] Failed reading auth users: " + error.message);
    users.push(...(data.users || []));
    if (!data.users || data.users.length < 500) break;
  }
  return users;
}
async function insertRows(client, schema, table, rows) {
  if (!rows.length) return 0;
  let inserted = 0;
  for (let offset = 0; offset < rows.length; offset += 100) {
    const batch = rows.slice(offset, offset + 100);
    const columns = [...new Set(batch.flatMap((row) => Object.keys(row)))];
    const values = [];
    const valueSql = batch.map((row) => {
      const marks = columns.map((column) => {
        values.push(row[column] === undefined ? null : (Array.isArray(row[column]) ? JSON.stringify(row[column]) : row[column]));
        return "$" + values.length;
      });
      return "(" + marks.join(",") + ")";
    }).join(",");
    const sql = "INSERT INTO " + quote(schema) + "." + quote(table) +
      " (" + columns.map(quote).join(",") + ") VALUES " + valueSql + " ON CONFLICT DO NOTHING";
    const result = await client.query(sql, values);
    inserted += result.rowCount || 0;
  }
  return inserted;
}

console.log("[db-migration] reading Supabase auth and 22 public tables");
const [authUsers, sourceTables] = await Promise.all([
  fetchAuthUsers(),
  Promise.all(tableOrder.map(async (table) => {
    console.log("[db-migration] reading table", table);
    const rows = await fetchAllRows(table);
    console.log("[db-migration] read", table, rows.length);
    return [table, rows];
  }))
]);
const tableData = Object.fromEntries(sourceTables);
const bucketsResult = await source.storage.listBuckets();
if (bucketsResult.error) throw new Error("[db-migration] Failed reading storage buckets: " + bucketsResult.error.message);
const buckets = bucketsResult.data || [];

const schemaSql = await readFile(join(process.cwd(), "db/migrations/001_kosting_schema.sql"), "utf8");
console.log("[db-migration] fetched auth users:", authUsers.length, "storage buckets:", buckets.length);
const client = await pool.connect();
try {
  const exists = await client.query("SELECT to_regclass('migration_archive.runs') AS marker_table");
  if (exists.rows[0]?.marker_table) {
    const prior = await client.query("SELECT migration_key, completed_at, counts FROM migration_archive.runs WHERE migration_key = $1", [migrationKey]);
    if (prior.rowCount) {
      console.log("[db-migration] already completed", JSON.stringify(prior.rows[0]));
      process.exitCode = 0;
    } else {
      throw new Error("[db-migration] Archive schema exists without completion marker; refusing an unsafe automatic retry.");
    }
  } else {
    console.log("[db-migration] creating target schema");
    await client.query("BEGIN");
    await client.query(schemaSql);
    console.log("[db-migration] schema created; copying rows");
    const authRows = authUsers.map((user) => ({
      id: user.id,
      email: user.email || null,
      encrypted_password: null,
      raw_user_meta_data: user.user_metadata || {},
      raw_app_meta_data: user.app_metadata || {},
      email_confirmed_at: user.email_confirmed_at || null,
      last_sign_in_at: user.last_sign_in_at || null,
      created_at: user.created_at || null,
      updated_at: user.updated_at || null
    }));
    const identityRows = authUsers.flatMap((user) => (user.identities || []).map((identity) => ({
      id: identity.id,
      user_id: user.id,
      provider: identity.provider || "email",
      provider_id: identity.provider_id || identity.identity_data?.sub || user.id,
      identity_data: identity.identity_data || {},
      last_sign_in_at: identity.last_sign_in_at || null,
      created_at: identity.created_at || null,
      updated_at: identity.updated_at || null
    })));
    const counts = {};
    counts.auth_users = await insertRows(client, "auth", "users", authRows);
    counts.auth_identities = await insertRows(client, "auth", "identities", identityRows);

    await client.query("DROP TRIGGER IF EXISTS affiliate_commission_after_topup ON public.credit_transactions");
    for (const table of tableOrder) {
      counts[table] = await insertRows(client, "public", table, tableData[table] || []);
      console.log("[db-migration] copied", table, counts[table]);
    }
    for (const bucket of buckets) {
      await client.query(
        "INSERT INTO migration_archive.storage_buckets(id,name,is_public) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING",
        [bucket.id, bucket.name, Boolean(bucket.public)]
      );
    }
    counts.storage_buckets = buckets.length;
    counts.storage_objects = 0;
    await client.query(
      "CREATE TRIGGER affiliate_commission_after_topup AFTER INSERT ON public.credit_transactions FOR EACH ROW EXECUTE FUNCTION private.on_topup_credit_transaction()"
    );
    await client.query(
      "INSERT INTO migration_archive.runs(migration_key,counts) VALUES($1,$2::jsonb)",
      [migrationKey, JSON.stringify(counts)]
    );
    await client.query("COMMIT");
    console.log("[db-migration] initial snapshot completed", JSON.stringify(counts));
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}
