// Cloudflare Pages Function: POST /api/auth/signup
// Registers a new user in Cognito and creates their DynamoDB UserProfile

import { CognitoIdentityProviderClient, SignUpCommand } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient, PutItemCommand } from "@aws-sdk/client-dynamodb";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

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

    const cognito = new CognitoIdentityProviderClient({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    // Sign up in Cognito
    const signupCmd = new SignUpCommand({
      ClientId: env.COGNITO_CLIENT_ID,
      Username: email,
      Password: password,
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "preferred_username", Value: username },
        { Name: "custom:role", Value: role },
      ],
    });

    const signupResult = await cognito.send(signupCmd);
    const userId = signupResult.UserSub;

    // Create UserProfile in DynamoDB
    const dynamo = new DynamoDBClient({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    await dynamo.send(new PutItemCommand({
      TableName: "UserProfile",
      Item: {
        UserId: { S: userId },
        username: { S: username },
        email: { S: email },
        role: { S: role },
        bio: { S: "" },
        sport: { S: "" },
        position: { S: "" },
        blockedUsers: { L: [] },
        followers: { N: "0" },
        following: { N: "0" },
        postCount: { N: "0" },
        createdAt: { S: new Date().toISOString() },
      },
    }));

    return json({ success: true, userId, message: "Account created. Check your email for confirmation code." }, 201);
  } catch (e) {
    const code = e.name || e.__type || "SignupError";
    const status = code === "UsernameExistsException" ? 409 : 400;
    return json({ error: e.message, code }, status);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}
