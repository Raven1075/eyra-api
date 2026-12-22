import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env.js";

const configured = Boolean(env.S3_ENDPOINT && env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY);
export const objectStorageConfigured = configured;
const client = configured ? new S3Client({
  region: env.S3_REGION,
  endpoint: env.S3_ENDPOINT,
  forcePathStyle: true,
  credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! }
}) : null;

export async function createUploadUrl(key: string, contentType: string): Promise<string> {
  if (!client || !env.S3_BUCKET) throw new Error("Object storage is not configured");
  const command = new PutObjectCommand({
    Bucket: env.S3_BUCKET, Key: key, ContentType: contentType
  });
  return getSignedUrl(client, command, { expiresIn: 600 });
}
