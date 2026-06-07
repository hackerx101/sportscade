// Cloudflare Pages Function: GET/PUT /api/user/profile
// Uses new DynamoDB schema: Username, Bio, CreatedAt, FollowersAmount, FollowingAmount, IsDeleted

import {
  DynamoDBClient,
  QueryCommand,
  UpdateItemCommand,
  ScanCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { CognitoJwtVerifier } from "aws-jwt-verify";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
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

async function getProfileItem(db, userId) {
  const res = await db.send(new QueryCommand({
    TableName: "UserProfile",
    KeyConditionExpression: "UserId = :uid",
    ExpressionAttributeValues: marshall({ ":uid": userId }),
    Limit: 1,
  }));
  return res.Items?.length ? unmarshall(res.Items[0]) : null;
}

// Map DynamoDB item → API response (keeps frontend field names stable)
function profileResponse(p, postCount = 0) {
  return {
    userId: p.UserId,
    username: p.Username || p.username || "",
    email: p.email || "",
    role: p.role || "player",
    bio: p.Bio || p.bio || "",
    sport: p.sport || "",
    position: p.position || "",
    blockedUsers: p.blockedUsers || [],
    followers: p.FollowersAmount ?? p.followers ?? 0,
    following: p.FollowingAmount ?? p.following ?? 0,
    postCount: postCount || p.postCount || 0,
    avatarUrl: p.avatarUrl || null,
    createdAt: p.CreatedAt || p.createdAt || null,
    isDeleted: p.IsDeleted || false,
    deletionScheduledAt: p.DeletionScheduledAt || null,
  };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const url = new URL(request.url);
  const targetUserId = url.searchParams.get("userId") || claims.sub;

  try {
    const db = dynamo(env);
    const profile = await getProfileItem(db, targetUserId);

    if (!profile) return json({ error: "Profile not found" }, 404);

    // Count posts
    const postsRes = await db.send(new QueryCommand({
      TableName: "FeedPosts",
      KeyConditionExpression: "UserId = :uid",
      ExpressionAttributeValues: marshall({ ":uid": targetUserId }),
      Select: "COUNT",
    })).catch(() => ({ Count: 0 }));

    return json(profileResponse(profile, postsRes.Count));
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

export async function onRequestPut(context) {
  const { request, env } = context;

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const myUserId = claims.sub;

  try {
    const updates = await request.json();
    const db = dynamo(env);

    // ── Deactivation ──────────────────────────────────────────────────
    if (updates.deactivate === true) {
      await db.send(new UpdateItemCommand({
        TableName: "UserProfile",
        Key: marshall({ UserId: myUserId }),
        UpdateExpression: "SET IsDeleted = :t",
        ExpressionAttributeValues: { ":t": { BOOL: true } },
      }));
      return json({ success: true, action: "deactivated" });
    }

    // ── Schedule deletion (30 days) ───────────────────────────────────
    if (updates.scheduleDelete === true) {
      const deletionDate = new Date();
      deletionDate.setDate(deletionDate.getDate() + 30);
      await db.send(new UpdateItemCommand({
        TableName: "UserProfile",
        Key: marshall({ UserId: myUserId }),
        UpdateExpression: "SET IsDeleted = :t, DeletionScheduledAt = :d",
        ExpressionAttributeValues: {
          ":t": { BOOL: true },
          ":d": { S: deletionDate.toISOString() },
        },
      }));
      return json({ success: true, action: "deletion_scheduled", deletionDate: deletionDate.toISOString() });
    }

    // ── Regular profile update ─────────────────────────────────────────
    // Map frontend field names → DynamoDB attribute names
    const fieldMap = {
      username: "Username",
      bio: "Bio",
      sport: "sport",
      position: "position",
      avatarUrl: "avatarUrl",
    };

    const setExprs = [];
    const exprNames = {};
    const exprVals = {};

    for (const [frontendKey, dbKey] of Object.entries(fieldMap)) {
      if (updates[frontendKey] !== undefined) {
        const nameKey = `#f${setExprs.length}`;
        const valKey = `:v${setExprs.length}`;
        setExprs.push(`${nameKey} = ${valKey}`);
        exprNames[nameKey] = dbKey;
        exprVals[valKey] = { S: String(updates[frontendKey]) };
      }
    }

    if (setExprs.length === 0) {
      return json({ error: "No valid fields to update" }, 400);
    }

    await db.send(new UpdateItemCommand({
      TableName: "UserProfile",
      Key: marshall({ UserId: myUserId }),
      UpdateExpression: `SET ${setExprs.join(", ")}`,
      ExpressionAttributeNames: exprNames,
      ExpressionAttributeValues: exprVals,
    }));

    return json({ success: true, updated: Object.keys(updates).filter(k => fieldMap[k]) });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
