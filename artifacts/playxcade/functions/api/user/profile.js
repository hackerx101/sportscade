// Cloudflare Pages Function: GET/PUT /api/user/profile
// GET: Fetch own profile (no userId param) or another user's profile (?userId=xxx)
// PUT: Update own profile fields (bio, username, sport, position)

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

async function getProfile(db, userId) {
  const res = await db.send(new QueryCommand({
    TableName: "UserProfile",
    KeyConditionExpression: "UserId = :uid",
    ExpressionAttributeValues: marshall({ ":uid": userId }),
    Limit: 1,
  }));
  return res.Items?.length ? unmarshall(res.Items[0]) : null;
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
    const profile = await getProfile(db, targetUserId);

    if (!profile) {
      return json({ error: "Profile not found" }, 404);
    }

    // Count posts by this user
    const postsRes = await db.send(new QueryCommand({
      TableName: "FeedPosts",
      KeyConditionExpression: "UserId = :uid",
      ExpressionAttributeValues: marshall({ ":uid": targetUserId }),
      Select: "COUNT",
    }));

    return json({
      userId: profile.UserId,
      username: profile.username,
      email: profile.email,
      role: profile.role,
      bio: profile.bio || "",
      sport: profile.sport || "",
      position: profile.position || "",
      blockedUsers: profile.blockedUsers || [],
      followers: profile.followers || 0,
      following: profile.following || 0,
      postCount: postsRes.Count || profile.postCount || 0,
      avatarUrl: profile.avatarUrl || null,
      createdAt: profile.createdAt,
    });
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
    const allowed = ["username", "bio", "sport", "position", "avatarUrl"];
    const setExprs = [];
    const exprNames = {};
    const exprVals = {};

    for (const field of allowed) {
      if (updates[field] !== undefined) {
        const nameKey = `#${field}`;
        const valKey = `:${field}`;
        setExprs.push(`${nameKey} = ${valKey}`);
        exprNames[nameKey] = field;
        exprVals[valKey] = { S: String(updates[field]) };
      }
    }

    if (setExprs.length === 0) {
      return json({ error: "No valid fields to update" }, 400);
    }

    const db = dynamo(env);
    await db.send(new UpdateItemCommand({
      TableName: "UserProfile",
      Key: marshall({ UserId: myUserId }),
      UpdateExpression: `SET ${setExprs.join(", ")}`,
      ExpressionAttributeNames: exprNames,
      ExpressionAttributeValues: exprVals,
    }));

    return json({ success: true, updated: Object.keys(updates).filter(k => allowed.includes(k)) });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
