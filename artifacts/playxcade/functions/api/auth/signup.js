// Cloudflare Pages Function: POST /api/auth/signup
// Registers a new user in Cognito and creates their DynamoDB UserProfile.
// Enforces username uniqueness via DynamoDB scan BEFORE calling Cognito.

import { CognitoIdentityProviderClient, SignUpCommand } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient, PutItemCommand, ScanCommand } from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";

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
  try {
    const { email, password, username, role } = await request.json();

    if (!email || !password || !username || !role) {
      return json({ error: "All fields are required" }, 400);
    }

    if (!["player", "coach"].includes(role)) {
      return json({ error: "Role must be 'player' or 'coach'" }, 400);
    }

    // Validate username format
    const cleanUsername = username.trim().toLowerCase();
    if (cleanUsername.length < 3) {
      return json({ error: "Username must be at least 3 characters" }, 400);
    }
    if (!/^[a-z0-9_\.]+$/.test(cleanUsername)) {
      return json({ error: "Username may only contain letters, numbers, underscores and dots" }, 400);
    }

    // ── Username uniqueness check ─────────────────────────────────────
    const db = dynamo(env);
    const existing = await db.send(new ScanCommand({
      TableName: "UserProfile",
      FilterExpression: "#un = :u",
      ExpressionAttributeNames: { "#un": "username" },
      ExpressionAttributeValues: marshall({ ":u": cleanUsername }),
      Select: "COUNT",
    }));

    if ((existing.Count || 0) > 0) {
      return json({
        error: "That username is already taken. Please choose a different one.",
        code: "UsernameTaken",
      }, 409);
    }

    // ── Cognito signup ────────────────────────────────────────────────
    const cognito = new CognitoIdentityProviderClient({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    const signupResult = await cognito.send(new SignUpCommand({
      ClientId: env.COGNITO_CLIENT_ID,
      Username: email,
      Password: password,
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "preferred_username", Value: cleanUsername },
        { Name: "custom:role", Value: role },
      ],
    }));

    const userId = signupResult.UserSub;

    // ── Create UserProfile in DynamoDB ────────────────────────────────
    await db.send(new PutItemCommand({
      TableName: "UserProfile",
      Item: marshall({
        UserId: userId,
        username: cleanUsername,
        email: email,
        role: role,
        bio: "",
        sport: "",
        position: "",
        blockedUsers: [],
        followers: 0,
        following: 0,
        postCount: 0,
        createdAt: new Date().toISOString(),
      }),
      // Belt-and-suspenders: reject if username was just taken by a race condition
      ConditionExpression: "attribute_not_exists(UserId)",
    }));

    return json({
      success: true,
      userId,
      message: "Account created. Check your email for a confirmation code.",
    }, 201);

  } catch (e) {
    if (e.name === "ConditionalCheckFailedException") {
      return json({ error: "Account creation conflict. Please try again.", code: "ConflictError" }, 409);
    }
    const code = e.name || e.__type || "SignupError";
    const status = ["UsernameExistsException", "UsernameTaken"].includes(code) ? 409 : 400;
    return json({ error: e.message, code }, status);
  }
}
