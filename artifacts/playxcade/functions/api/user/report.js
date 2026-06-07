// Cloudflare Pages Function: POST /api/user/report
// Creates an AuditLogs entry (pk: UserId, sk: Timestamp) for moderation review

import {
  DynamoDBClient,
  PutItemCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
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

function dynamo(env) {
  return new DynamoDBClient({
    region: env.AWS_REGION || "us-east-1",
    credentials: {
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    },
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const reporterId = claims.sub;

  try {
    const { reportedUserId, postId, reason, details } = await request.json();

    if (!reportedUserId) return json({ error: "reportedUserId is required" }, 400);
    if (!reason) return json({ error: "reason is required" }, 400);

    const validReasons = [
      "Inappropriate content",
      "Harassment",
      "Spam",
      "Misinformation",
      "Hate speech",
      "Violence",
      "Other",
    ];
    if (!validReasons.includes(reason)) {
      return json({ error: `reason must be one of: ${validReasons.join(", ")}` }, 400);
    }

    const now = new Date().toISOString();
    const auditId = `report_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const db = dynamo(env);

    // AuditLogs: pk = reportedUserId, sk = Timestamp
    await db.send(new PutItemCommand({
      TableName: "AuditLogs",
      Item: marshall({
        UserId: reportedUserId,
        Timestamp: now,
        AuditId: auditId,
        action: "report",
        reporterId,
        reportedUserId,
        postId: postId || null,
        reason,
        details: details || "",
        status: "pending",
      }),
    }));

    // Also log from reporter's perspective
    await db.send(new PutItemCommand({
      TableName: "AuditLogs",
      Item: marshall({
        UserId: reporterId,
        Timestamp: `${now}_sent`,
        AuditId: `${auditId}_reporter`,
        action: "reported",
        reportedUserId,
        postId: postId || null,
        reason,
        status: "submitted",
      }),
    }));

    return json({
      success: true,
      message: "Report submitted. Our moderation team will review it.",
      auditId,
    }, 201);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
