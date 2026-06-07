// Cloudflare Pages Function: GET/POST /api/chat/messages
// GET: Returns messages for a chat room (pk: ChatRoomId, sk: Timestamp)
// POST: Sends a new message

import {
  DynamoDBClient,
  QueryCommand,
  PutItemCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { CognitoJwtVerifier } from "aws-jwt-verify";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

export async function onRequestGet(context) {
  const { request, env } = context;

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const url = new URL(request.url);
  const chatRoomId = url.searchParams.get("roomId");
  if (!chatRoomId) return json({ error: "roomId is required" }, 400);

  // Validate the caller is a participant
  const myUserId = claims.sub;
  if (!chatRoomId.includes(myUserId)) {
    return json({ error: "Forbidden" }, 403);
  }

  try {
    const db = dynamo(env);
    const result = await db.send(new QueryCommand({
      TableName: "ChatMessages",
      KeyConditionExpression: "ChatRoomId = :room",
      ExpressionAttributeValues: marshall({ ":room": chatRoomId }),
      ScanIndexForward: true, // oldest first
      Limit: 100,
    }));

    const messages = (result.Items || []).map(item => {
      const m = unmarshall(item);
      return {
        messageId: m.MessageId,
        chatRoomId: m.ChatRoomId,
        senderId: m.senderId,
        message: m.message,
        timestamp: m.Timestamp,
        read: m.read || false,
      };
    });

    return json(messages);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const myUserId = claims.sub;

  try {
    const { chatRoomId, recipientId, message } = await request.json();

    if (!message || message.trim().length === 0) {
      return json({ error: "Message cannot be empty" }, 400);
    }

    // Derive chatRoomId from participants if not provided
    const roomId = chatRoomId || [myUserId, recipientId].sort().join("#");
    const timestamp = new Date().toISOString();
    const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const db = dynamo(env);

    await db.send(new PutItemCommand({
      TableName: "ChatMessages",
      Item: marshall({
        ChatRoomId: roomId,
        Timestamp: timestamp,
        MessageId: messageId,
        senderId: myUserId,
        recipientId: recipientId || "",
        message: message.trim(),
        read: false,
      }),
    }));

    return json({
      success: true,
      messageId,
      chatRoomId: roomId,
      timestamp,
    }, 201);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
