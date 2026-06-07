// Cloudflare Pages Function: GET /api/chat/rooms
// Returns recent chat room list for the logged-in user,
// sorted by latest Timestamp (pk: ChatRoomId sk: Timestamp)

import {
  DynamoDBClient,
  ScanCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { CognitoJwtVerifier } from "aws-jwt-verify";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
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

  const myUserId = claims.sub;

  try {
    const db = dynamo(env);

    // Scan ChatMessages to find all rooms this user participates in
    // ChatRoomId format: "userId1#userId2" (sorted alphabetically)
    const scanRes = await db.send(new ScanCommand({
      TableName: "ChatMessages",
      FilterExpression: "contains(ChatRoomId, :uid)",
      ExpressionAttributeValues: marshall({ ":uid": myUserId }),
      ProjectionExpression: "ChatRoomId, #ts, message, senderId",
      ExpressionAttributeNames: { "#ts": "TimeStamp" },
    }));

    const items = (scanRes.Items || []).map(i => unmarshall(i));

    // Group by ChatRoomId and keep only the latest message per room
    const roomMap = {};
    for (const item of items) {
      const roomId = item.ChatRoomId;
      if (!roomMap[roomId] || item.TimeStamp > roomMap[roomId].lastTimestamp) {
        roomMap[roomId] = {
          chatRoomId: roomId,
          lastTimestamp: item.TimeStamp,
          lastMessage: item.message,
          lastSenderId: item.senderId,
        };
      }
    }

    // Resolve other user's profile (username) for each room
    const rooms = await Promise.all(
      Object.values(roomMap).map(async (room) => {
        const participants = room.chatRoomId.split("#");
        const otherUserId = participants.find(id => id !== myUserId) || participants[0];

        let otherUsername = otherUserId;
        try {
          const profileRes = await db.send(new QueryCommand({
            TableName: "UserProfile",
            KeyConditionExpression: "UserId = :uid",
            ExpressionAttributeValues: marshall({ ":uid": otherUserId }),
            Limit: 1,
            ProjectionExpression: "username",
          }));
          if (profileRes.Items?.length) {
            const profile = unmarshall(profileRes.Items[0]);
            otherUsername = profile.username || otherUserId;
          }
        } catch {}

        return {
          chatRoomId: room.chatRoomId,
          otherUserId,
          otherUsername,
          lastMessage: room.lastMessage,
          lastTimestamp: room.lastTimestamp,
          unread: room.lastSenderId !== myUserId ? 1 : 0,
        };
      })
    );

    // Sort by latest message timestamp descending
    rooms.sort((a, b) => new Date(b.lastTimestamp) - new Date(a.lastTimestamp));

    return json(rooms);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
