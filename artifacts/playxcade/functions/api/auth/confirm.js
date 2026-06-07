// Cloudflare Pages Function: POST /api/auth/confirm
// Confirms a Cognito user's email address with the verification code

import {
  CognitoIdentityProviderClient,
  ConfirmSignUpCommand,
  ResendConfirmationCodeCommand,
} from "@aws-sdk/client-cognito-identity-provider";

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
    const body = await request.json();
    const { email, code, resend } = body;

    if (!email) {
      return json({ error: "Email is required" }, 400);
    }

    const client = new CognitoIdentityProviderClient({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    if (resend) {
      await client.send(new ResendConfirmationCodeCommand({
        ClientId: env.COGNITO_CLIENT_ID,
        Username: email,
      }));
      return json({ success: true, message: "Confirmation code resent" });
    }

    if (!code) {
      return json({ error: "Confirmation code is required" }, 400);
    }

    await client.send(new ConfirmSignUpCommand({
      ClientId: env.COGNITO_CLIENT_ID,
      Username: email,
      ConfirmationCode: String(code).trim(),
    }));

    return json({ success: true, message: "Email confirmed successfully" });
  } catch (e) {
    const code = e.name || e.__type || "ConfirmError";
    return json({ error: e.message, code }, 400);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}
