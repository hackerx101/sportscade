// Cloudflare Pages Function: POST /api/user/follow
// Follows or unfollows a user. Updates FollowersAmount on target and FollowingAmount on caller.

import {
  DynamoDBClient,
  UpdateItemCommand,
  QueryCommand,
  ScanCommand,
  PutItemCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { CognitoJwtVerifier } from "aws-jwt-verify";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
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

// GET /api/user/follow?targetUserId=xxx — check if caller follows target
export async function onRequestGet(context) {
  const { request, env } = context;
  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const myUserId = claims.sub;
  const url = new URL(request.url);
  const targetUserId = url.searchParams.get("targetUserId");
  if (!targetUserId) return json({ error: "targetUserId required" }, 400);

  try {
    const db = dynamo(env);
    const res = await db.send(new ScanCommand({
      TableName: "UserProfile",
      FilterExpression: "UserId = :uid AND contains(FollowingIds, :tid)",
      ExpressionAttributeValues: marshall({ ":uid": myUserId, ":tid": targetUserId }),
      Select: "COUNT",
    }));
    return json({ isFollowing: (res.Count || 0) > 0 });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// POST /api/user/follow — follow or unfollow
export async function onRequestPost(context) {
  const { request, env } = context;
  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const myUserId = claims.sub;

  try {
    const { targetUserId, action } = await request.json();
    if (!targetUserId) return json({ error: "targetUserId is required" }, 400);
    if (targetUserId === myUserId) return json({ error: "Cannot follow yourself" }, 400);

    const db = dynamo(env);
    const isUnfollow = action === "unfollow";

    if (isUnfollow) {
      // Decrement FollowersAmount on target (floor at 0)
      await db.send(new UpdateItemCommand({
        TableName: "UserProfile",
        Key: marshall({ UserId: targetUserId }),
        UpdateExpression: "SET FollowersAmount = if_not_exists(FollowersAmount, :zero) - :one",
        ConditionExpression: "FollowersAmount > :zero",
        ExpressionAttributeValues: marshall({ ":one": 1, ":zero": 0 }),
      })).catch(() => {});

      // Decrement FollowingAmount on self
      await db.send(new UpdateItemCommand({
        TableName: "UserProfile",
        Key: marshall({ UserId: myUserId }),
        UpdateExpression: "SET FollowingAmount = if_not_exists(FollowingAmount, :zero) - :one",
        ConditionExpression: "FollowingAmount > :zero",
        ExpressionAttributeValues: marshall({ ":one": 1, ":zero": 0 }),
      })).catch(() => {});

    } else {
      // Increment FollowersAmount on target
      await db.send(new UpdateItemCommand({
        TableName: "UserProfile",
        Key: marshall({ UserId: targetUserId }),
        UpdateExpression: "SET FollowersAmount = if_not_exists(FollowersAmount, :zero) + :one",
        ExpressionAttributeValues: marshall({ ":one": 1, ":zero": 0 }),
      }));

      // Increment FollowingAmount on self
      await db.send(new UpdateItemCommand({
        TableName: "UserProfile",
        Key: marshall({ UserId: myUserId }),
        UpdateExpression: "SET FollowingAmount = if_not_exists(FollowingAmount, :zero) + :one",
        ExpressionAttributeValues: marshall({ ":one": 1, ":zero": 0 }),
      }));

      // AuditLog
      await db.send(new PutItemCommand({
        TableName: "AuditLogs",
        Item: marshall({
          UserId: myUserId,
          TimeStamp: new Date().toISOString(),
          action: "follow",
          targetUserId,
        }),
      }));
    }

    return json({ success: true, action: isUnfollow ? "unfollowed" : "followed", targetUserId });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
