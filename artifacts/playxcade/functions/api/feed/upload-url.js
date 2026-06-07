// Cloudflare Pages Function: POST /api/feed/upload-url
// Returns a pre-signed S3 POST URL so the browser uploads directly to S3
// Workers have a 100MB request limit — direct-to-S3 bypasses that

import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { CognitoJwtVerifier } from "aws-jwt-verify";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

async function verifyToken(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.replace("Bearer ", "").trim();
  if (!token) return null;
  try {
    const verifier = CognitoJwtVerifier.create({
      userPoolId: env.COGNITO_USER_POOL_ID,
      tokenUse: "id",
      clientId: env.COGNITO_CLIENT_ID,
    });
    return await verifier.verify(token);
  } catch {
    return null;
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  try {
    const { filename, contentType, fileSize } = await request.json();

    if (!filename || !contentType) {
      return json({ error: "filename and contentType are required" }, 400);
    }

    // Validate file type
    const allowed = [
      "image/jpeg", "image/png", "image/gif", "image/webp",
      "video/mp4", "video/quicktime", "video/webm",
    ];
    if (!allowed.includes(contentType)) {
      return json({ error: "File type not allowed" }, 400);
    }

    // 50 MB limit
    if (fileSize && fileSize > 50 * 1024 * 1024) {
      return json({ error: "File too large. Maximum 50 MB." }, 400);
    }

    const ext = filename.split(".").pop()?.toLowerCase() || "bin";
    const userId = claims.sub;
    const timestamp = Date.now();
    const rand = Math.random().toString(36).slice(2, 8);
    const fileKey = `uploads/${userId}/${timestamp}_${rand}.${ext}`;

    const s3 = new S3Client({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    // Generate pre-signed PUT URL (browser uploads directly to S3)
    const command = new PutObjectCommand({
      Bucket: env.S3_BUCKET_NAME,
      Key: fileKey,
      ContentType: contentType,
    });

    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 600 }); // 10 min

    return json({
      uploadUrl,
      fileKey,
      method: "PUT",
      expiresIn: 600,
    });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
