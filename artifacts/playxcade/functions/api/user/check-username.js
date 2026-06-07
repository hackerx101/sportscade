// Cloudflare Pages Function: GET /api/user/check-username?username=xxx
// Returns { available: true } if the username is not taken, { available: false } if taken.
// No auth required so signup page can call it before login exists.

import { DynamoDBClient, ScanCommand } from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const username = (url.searchParams.get("username") || "").trim().toLowerCase();

  if (!username || username.length < 3) {
    return json({ available: false, reason: "Username must be at least 3 characters" });
  }

  if (!/^[a-z0-9_\.]+$/.test(username)) {
    return json({ available: false, reason: "Only letters, numbers, _ and . allowed" });
  }

  try {
    const db = new DynamoDBClient({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    const result = await db.send(new ScanCommand({
      TableName: "UserProfile",
      FilterExpression: "#un = :u",
      ExpressionAttributeNames: { "#un": "username" },
      ExpressionAttributeValues: marshall({ ":u": username }),
      Select: "COUNT",
    }));

    const taken = (result.Count || 0) > 0;
    return json({ available: !taken, username });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
