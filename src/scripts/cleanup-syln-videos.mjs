import { Pool } from "pg";
import { deleteSylnObject } from "../lib/syln-storage.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL Kosting belum tersedia.");
const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 15000 });
try {
  const { rows } = await pool.query(
    "SELECT id, result_url FROM public.generation_jobs WHERE result_url LIKE 'syln:%' AND output_expires_at IS NOT NULL AND output_expires_at <= now() ORDER BY output_expires_at ASC LIMIT 500"
  );
  let deleted = 0;
  for (const row of rows) {
    const key = String(row.result_url).slice(5);
    try {
      await deleteSylnObject(key);
      await pool.query(
        "UPDATE public.generation_jobs SET result_url = NULL, output_storage_path = NULL, output_expires_at = NULL WHERE id = $1 AND result_url = $2",
        [row.id, row.result_url]
      );
      deleted++;
    } catch (error) {
      console.error("[SYLN_CLEANUP_OBJECT_FAILED]", String(row.id), String(error).slice(0, 180));
    }
  }
  await pool.query("DELETE FROM public.generation_download_tokens WHERE expires_at <= now()");
  console.log("[SYLN_CLEANUP] expired objects deleted:", deleted, "of", rows.length);
} finally {
  await pool.end();
}
