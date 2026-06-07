// Cloudflare Pages Function: POST /api/auth/login
// Authenticates a user via AWS Cognito USER_PASSWORD_AUTH flow

import { CognitoIdentityProviderClient, InitiateAuthCommand } from "@aws-sdk/client-cognito-identity-provider";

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
    const { email, password } = await request.json();

    if (!email || !password) {
      return json({ error: "Email and password are required" }, 400);
    }

    const client = new CognitoIdentityProviderClient({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    const command = new InitiateAuthCommand({
      ClientId: env.COGNITO_CLIENT_ID,
      AuthFlow: "USER_PASSWORD_AUTH",
      AuthParameters: {
        USERNAME: email,
        PASSWORD: password,
      },
    });

    const result = await client.send(command);
    const tokens = result.AuthenticationResult;

    return json(tokens, 200);
  } catch (e) {
    const code = e.name || e.__type || "AuthError";
    const status = code === "NotAuthorizedException" ? 401
      : code === "UserNotConfirmedException" ? 400
      : code === "UserNotFoundException" ? 401
      : 400;
    return json({ error: e.message, code }, status);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}
