import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, HeadObjectCommand, NotFound } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";

const storageEnvironment = z.object({ S3_ENDPOINT: z.url(), S3_REGION: z.string().min(1), S3_BUCKET: z.string().min(1), S3_ACCESS_KEY_ID: z.string().min(1), S3_SECRET_ACCESS_KEY: z.string().min(1) });
function storage() {
  const config = storageEnvironment.parse(process.env), endpoint = new URL(config.S3_ENDPOINT);
  if (endpoint.protocol !== "https:" && !(process.env.APP_ENV !== "production" && endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))) throw new Error("Storage requires HTTPS outside local development.");
  return { bucket: config.S3_BUCKET, client: new S3Client({ endpoint: config.S3_ENDPOINT, region: config.S3_REGION, forcePathStyle: true,
    credentials: { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY }, requestHandler: { connectionTimeout: 3000, requestTimeout: 15000 } }) };
}
// No ACL, public URL, original filename or personal data appears in an object key.
export async function storePrivateResume(key: string, bytes: Uint8Array) {
  const { client, bucket } = storage();
  try { await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: "application/pdf", ContentDisposition: 'attachment; filename="resume.pdf"' })); }
  finally { client.destroy(); }
}
export async function deletePrivateResume(key: string) {
  const { client, bucket } = storage();
  try { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); }
  finally { client.destroy(); }
}
export async function privateResumeUrl(key: string) {
  const { client, bucket } = storage();
  try { return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: 'attachment; filename="resume.pdf"' }), { expiresIn: 60 }); }
  finally { client.destroy(); }
}

// Recording files. The job runner has no storage keys: it gets links that last one stitch.
const recordingLinkSeconds = 900;
export async function privateRecordingUrl(key: string, direction: "download" | "upload") {
  const { client, bucket } = storage();
  const command = direction === "upload" ? new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: "video/mp4" })
    : new GetObjectCommand({ Bucket: bucket, Key: key });
  try { return await getSignedUrl(client, command, { expiresIn: recordingLinkSeconds }); }
  finally { client.destroy(); }
}
// When the object was stored, or undefined when there is none.
export async function privateObjectStoredAt(key: string) {
  const { client, bucket } = storage();
  try { return (await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))).LastModified ?? new Date(); }
  catch (error) { if (error instanceof NotFound) return undefined; throw error; }
  finally { client.destroy(); }
}
export const privateObjectExists = async (key: string) => (await privateObjectStoredAt(key)) !== undefined;
// Deleting a missing object succeeds, so a repeated cleanup is safe.
export const deletePrivateObject = deletePrivateResume;

// Deletes every object whose key starts with the prefix, whether or not anything else knows its key.
export async function deletePrivateFolder(prefix: string) {
  const { client, bucket } = storage();
  try {
    for (;;) {
      const keys = (await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }))).Contents?.flatMap(item => item.Key ? [item.Key] : []) ?? [];
      if (!keys.length) return;
      for (const Key of keys) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
    }
  } finally { client.destroy(); }
}
