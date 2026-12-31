import { S3Client, DeleteObjectCommand, HeadObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { Readable } from "node:stream";

const endpoint = process.env.SYLN_S3_ENDPOINT || "https://s3.syln.dev";
const bucket = process.env.SYLN_S3_BUCKET || "";
const client = new S3Client({
  endpoint,
  region: process.env.SYLN_S3_REGION || "auto",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.SYLN_S3_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.SYLN_S3_SECRET_ACCESS_KEY || ""
  }
});

export function assertSylnConfigured() {
  if (!bucket || !process.env.SYLN_S3_ACCESS_KEY_ID || !process.env.SYLN_S3_SECRET_ACCESS_KEY) {
    throw new Error("Konfigurasi penyimpanan video belum lengkap.");
  }
}

export function isSylnObject(value: unknown): boolean {
  return typeof value === "string" && value.startsWith("syln:");
}

export function sylnKey(value: string): string {
  if (!isSylnObject(value)) throw new Error("Referensi objek Syln tidak valid.");
  return value.slice(5);
}

export async function storeTelegramReference(fileId: string, kind: "image" | "video" | "audio", ownerId: number) {
  assertSylnConfigured();
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  if (!token || !fileId) throw new Error("Media Telegram tidak valid.");
  const metaResponse = await fetch("https://api.telegram.org/bot" + token + "/getFile?file_id=" + encodeURIComponent(fileId), {
    cache: "no-store", signal: AbortSignal.timeout(20000)
  });
  const meta = await metaResponse.json().catch(() => ({}));
  const path = String(meta?.result?.file_path || "");
  if (!metaResponse.ok || !meta?.ok || !path) throw new Error("File referensi tidak dapat diambil dari Telegram.");
  const fileResponse = await fetch("https://api.telegram.org/file/bot" + token + "/" + path, {
    cache: "no-store", signal: AbortSignal.timeout(60000)
  });
  if (!fileResponse.ok || !fileResponse.body) throw new Error("Unduhan media referensi dari Telegram gagal.");
  const declared = Number(fileResponse.headers.get("content-length") || 0);
  if (declared > 20 * 1024 * 1024) { await fileResponse.body.cancel(); throw new Error("Ukuran media referensi maksimal 20 MB."); }
  // Telegram can return application/octet-stream for valid image files; inspect bytes.
  const bytes = Buffer.from(await fileResponse.arrayBuffer());
  if (bytes.byteLength <= 0 || bytes.byteLength > 20 * 1024 * 1024) throw new Error("Ukuran media referensi maksimal 20 MB.");
  let contentType = (fileResponse.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (kind === "image") {
    const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = bytes.length >= 8 && bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    const webp = bytes.length >= 12 && bytes.toString("ascii",0,4) === "RIFF" && bytes.toString("ascii",8,12) === "WEBP";
    contentType = jpeg ? "image/jpeg" : png ? "image/png" : webp ? "image/webp" : "";
  } else if (kind === "video" && !contentType.startsWith("video/") && /\.(mp4|mov|webm)$/i.test(path)) {
    contentType = /\.webm$/i.test(path) ? "video/webm" : /\.mov$/i.test(path) ? "video/quicktime" : "video/mp4";
  } else if (kind === "audio" && !contentType.startsWith("audio/")) {
    const ext = path.toLowerCase().split(".").pop() || "";
    const audioTypes: Record<string,string> = { mp3:"audio/mpeg", m4a:"audio/mp4", mp4:"audio/mp4", wav:"audio/wav", ogg:"audio/ogg", oga:"audio/ogg", opus:"audio/ogg", aac:"audio/aac", flac:"audio/flac", amr:"audio/amr" };
    contentType = audioTypes[ext] || "";
  }
  if (kind === "image" ? !contentType.startsWith("image/") : kind === "video" ? !contentType.startsWith("video/") : !contentType.startsWith("audio/")) {
    throw new Error("Format media referensi tidak sesuai. Gunakan format foto, video, atau audio yang didukung Telegram.");
  }
  const key = "references/" + ownerId + "/" + new Date().toISOString().slice(0, 10) + "/" + crypto.randomUUID();
  const body = Readable.from(bytes);
  try {
    const upload = new Upload({
      client,
      params: { Bucket: bucket, Key: key, Body: body, ContentType: contentType },
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      leavePartsOnError: false
    });
    await upload.done();
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const size = Number(head.ContentLength || 0);
    if (size <= 0 || size > 20 * 1024 * 1024) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
      throw new Error("Ukuran media referensi tidak didukung.");
    }
    return { reference: "syln:" + key, key, size, contentType };
  } catch (error) {
    body.destroy();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
    throw error;
  }
}

export async function storeProviderStream(source: ReadableStream<Uint8Array>, contentTypeValue: string, jobId: string) {
  assertSylnConfigured();
  const contentType = String(contentTypeValue || "video/mp4").split(";")[0].trim().toLowerCase();
  if (!contentType.startsWith("video/") && contentType !== "application/octet-stream") {
    await source.cancel().catch(() => undefined);
    throw new Error("Format hasil bukan video yang didukung.");
  }
  const key = "videos/" + new Date().toISOString().slice(0, 10) + "/" + jobId + "-" + crypto.randomUUID() + ".mp4";
  const body = Readable.fromWeb(source as any);
  try {
    const upload = new Upload({
      client,
      params: { Bucket: bucket, Key: key, Body: body, ContentType: contentType },
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      leavePartsOnError: false
    });
    await upload.done();
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { reference: "syln:" + key, key, size: Number(head.ContentLength || 0), contentType };
  } catch (error) {
    body.destroy();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
    throw error;
  }
}

export async function storeProviderVideo(sourceUrl: string, jobId: string) {
  assertSylnConfigured();
  if (!/^https:\/\//i.test(sourceUrl)) throw new Error("URL hasil video tidak valid.");
  const response = await fetch(sourceUrl, { redirect: "follow", signal: AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Hasil video dari layanan tidak dapat diambil (HTTP " + response.status + ").");
  }
  const contentType = (response.headers.get("content-type") || "video/mp4").split(";")[0].trim();
  if (!contentType.startsWith("video/") && contentType !== "application/octet-stream") {
    await response.body.cancel();
    throw new Error("Format hasil bukan video yang didukung.");
  }
  const key = "videos/" + new Date().toISOString().slice(0, 10) + "/" + jobId + "-" + crypto.randomUUID() + ".mp4";
  const body = Readable.fromWeb(response.body as any);
  try {
    const upload = new Upload({
      client,
      params: { Bucket: bucket, Key: key, Body: body, ContentType: contentType },
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      leavePartsOnError: false
    });
    await upload.done();
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { reference: "syln:" + key, key, size: Number(head.ContentLength || 0), contentType };
  } catch (error) {
    body.destroy();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
    throw error;
  }
}

export async function headSylnObject(key: string) {
  assertSylnConfigured();
  const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  return { size: Number(result.ContentLength || 0), contentType: result.ContentType || "video/mp4" };
}

export async function getSylnObject(key: string, range?: string) {
  assertSylnConfigured();
  return client.send(new GetObjectCommand({ Bucket: bucket, Key: key, ...(range ? { Range: range } : {}) }));
}

export async function deleteSylnObject(key: string) {
  assertSylnConfigured();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export const SYLN_BUCKET = bucket;
