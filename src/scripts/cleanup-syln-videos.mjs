import { Pool } from "pg";
import { S3Client, DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

const databaseUrl = process.env.DATABASE_URL;
const bucket = process.env.SYLN_S3_BUCKET;
if (!databaseUrl || !bucket || !process.env.SYLN_S3_ACCESS_KEY_ID || !process.env.SYLN_S3_SECRET_ACCESS_KEY) {
  throw new Error("Konfigurasi database atau Syln S3 belum lengkap.");
}
const s3 = new S3Client({
  endpoint: process.env.SYLN_S3_ENDPOINT || "https://s3.syln.dev",
  region: process.env.SYLN_S3_REGION || "auto",
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.SYLN_S3_ACCESS_KEY_ID, secretAccessKey: process.env.SYLN_S3_SECRET_ACCESS_KEY }
});
const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 15000 });
try {
  const { rows } = await pool.query(
    "SELECT id, result_url FROM public.generation_jobs WHERE result_url LIKE 'syln:%' AND output_expires_at IS NOT NULL AND output_expires_at <= now() ORDER BY output_expires_at ASC LIMIT 500"
  );
  let deleted = 0;
  for (const row of rows) {
    const key = String(row.result_url).slice(5);
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      await pool.query(
        "UPDATE public.generation_jobs SET result_url = NULL, output_storage_path = NULL, output_expires_at = NULL WHERE id = $1 AND result_url = $2",
        [row.id, row.result_url]
      );
      deleted++;
    } catch (error) {
      console.error("[SYLN_CLEANUP_OBJECT_FAILED]", String(row.id), String(error).slice(0, 180));
    }
  }
  const referenceCutoff = Date.now() - 24 * 60 * 60 * 1000;
  let continuationToken;
  let referencesDeleted = 0;
  do {
    const page = await s3.send(new ListObjectsV2Command({
      Bucket: bucket, Prefix: "references/", ContinuationToken: continuationToken, MaxKeys: 500
    }));
    for (const item of page.Contents || []) {
      if (!item.Key || !item.LastModified || item.LastModified.getTime() > referenceCutoff) continue;
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: item.Key }));
      referencesDeleted++;
    }
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);
  await pool.query("DELETE FROM public.generation_download_tokens WHERE expires_at <= now()");
  console.log("[SYLN_CLEANUP] expired outputs deleted:", deleted, "of", rows.length, "expired references deleted:", referencesDeleted);
} finally {
  await pool.end();
}
