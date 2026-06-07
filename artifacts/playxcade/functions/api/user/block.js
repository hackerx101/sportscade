// Cloudflare Pages Function: POST /api/user/block
// Adds or removes a userId from UserProfile.blockedUsers array
// Blocking also creates an AuditLogs entry

import {
  DynamoDBClient,
  UpdateItemCommand,
  PutItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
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

  const myUserId = claims.sub;

  try {
    const { targetUserId, action } = await request.json();
    if (!targetUserId) return json({ error: "targetUserId is required" }, 400);
    if (targetUserId === myUserId) return json({ error: "Cannot block yourself" }, 400);

    const db = dynamo(env);
    const isUnblock = action === "unblock";

    // Get current profile to read blockedUsers
    const profileRes = await db.send(new QueryCommand({
      TableName: "UserProfile",
      KeyConditionExpression: "UserId = :uid",
      ExpressionAttributeValues: marshall({ ":uid": myUserId }),
      Limit: 1,
    }));
    const profile = profileRes.Items?.length ? unmarshall(profileRes.Items[0]) : {};
    const blockedUsers = profile.blockedUsers || [];

    let newBlockedUsers;
    if (isUnblock) {
      newBlockedUsers = blockedUsers.filter(id => id !== targetUserId);
    } else {
      if (blockedUsers.includes(targetUserId)) {
        return json({ success: true, message: "Already blocked" });
      }
      newBlockedUsers = [...blockedUsers, targetUserId];
    }

    // Update blockedUsers list
    await db.send(new UpdateItemCommand({
      TableName: "UserProfile",
      Key: marshall({ UserId: myUserId }),
      UpdateExpression: "SET blockedUsers = :bu",
      ExpressionAttributeValues: marshall({ ":bu": newBlockedUsers }),
    }));

    // Write AuditLog entry for block actions (not unblock)
    if (!isUnblock) {
      await db.send(new PutItemCommand({
        TableName: "AuditLogs",
        Item: marshall({
          UserId: myUserId,
          Timestamp: new Date().toISOString(),
          action: "block",
          targetUserId,
          details: `User ${myUserId} blocked ${targetUserId}`,
        }),
      }));
    }

    return json({
      success: true,
      action: isUnblock ? "unblocked" : "blocked",
      targetUserId,
      blockedCount: newBlockedUsers.length,
    });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
