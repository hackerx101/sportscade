// Cloudflare Pages Function: GET /api/user/search?q=username&role=player|coach
// Scans UserProfile for Usernames that begin_with the query string.
// Returns up to 20 matches, excluding the caller and deleted accounts.

import { DynamoDBClient, ScanCommand } from "@aws-sdk/client-dynamodb";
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

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const myUserId = claims.sub;
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") || "").trim().toLowerCase();
  const roleFilter = url.searchParams.get("role") || "";

  if (!query || query.length < 1) return json([]);

  try {
    const db = new DynamoDBClient({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    // begins_with on Username (capital U) AND exclude self AND exclude deleted accounts
    let filterExpr = "begins_with(#un, :q) AND UserId <> :self AND (attribute_not_exists(IsDeleted) OR IsDeleted = :f)";
    const exprNames = { "#un": "Username", "#role": "role", "#pos": "position" };
    const exprVals = {
      ":q": { S: query },
      ":self": { S: myUserId },
      ":f": { BOOL: false },
    };

    if (roleFilter && ["player", "coach"].includes(roleFilter)) {
      filterExpr += " AND #role = :role";
      exprVals[":role"] = { S: roleFilter };
    }

    const result = await db.send(new ScanCommand({
      TableName: "UserProfile",
      FilterExpression: filterExpr,
      ExpressionAttributeNames: exprNames,
      ExpressionAttributeValues: exprVals,
      ProjectionExpression: "UserId, #un, #role, sport, #pos, Bio, avatarUrl",
      Limit: 100,
    }));

    const users = (result.Items || [])
      .map(item => {
        const u = unmarshall(item);
        return {
          userId: u.UserId,
          username: u.Username || u.username || "",
          role: u.role || "player",
          sport: u.sport || "",
          position: u.position || "",
          bio: u.Bio || u.bio || "",
          avatarUrl: u.avatarUrl || null,
        };
      })
      .slice(0, 20);

    return json(users);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
