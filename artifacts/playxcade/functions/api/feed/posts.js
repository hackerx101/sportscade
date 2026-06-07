// Cloudflare Pages Function: GET/POST /api/feed/posts
// GET: Returns role-filtered feed (players see coach posts, coaches see player posts)
// POST: Creates a new post in FeedPosts DynamoDB table

import {
  DynamoDBClient,
  QueryCommand,
  ScanCommand,
  PutItemCommand,
  DeleteItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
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
    const payload = await verifier.verify(token);
    return payload;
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
  const url = new URL(request.url);
  const typeFilter = url.searchParams.get("type"); // 'video' | null

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const myUserId = claims.sub;
  const myRole = claims["custom:role"] || "player";

  try {
    // Get caller's UserProfile (to check blockedUsers)
    const db = dynamo(env);
    const profileRes = await db.send(new QueryCommand({
      TableName: "UserProfile",
      KeyConditionExpression: "UserId = :uid",
      ExpressionAttributeValues: marshall({ ":uid": myUserId }),
      Limit: 1,
    }));
    const myProfile = profileRes.Items?.length ? unmarshall(profileRes.Items[0]) : {};
    const blocked = myProfile.blockedUsers || [];

    // Conditional routing: players see coach posts, coaches see player posts
    const targetRole = myRole === "coach" ? "player" : "coach";

    // Scan FeedPosts for the target role
    const filterParts = ["#role = :role"];
    const exprAttrNames = { "#role": "role" };
    const exprAttrVals = { ":role": { S: targetRole } };

    if (typeFilter === "video") {
      filterParts.push("mediaType = :mt");
      exprAttrVals[":mt"] = { S: "video" };
    }

    const scanRes = await db.send(new ScanCommand({
      TableName: "FeedPosts",
      FilterExpression: filterParts.join(" AND "),
      ExpressionAttributeNames: exprAttrNames,
      ExpressionAttributeValues: exprAttrVals,
      Limit: 50,
    }));

    let posts = (scanRes.Items || [])
      .map(item => unmarshall(item))
      .filter(p => !blocked.includes(p.UserId))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Resolve S3 signed URLs if mediaKey present
    const s3 = new S3Client({
      region: env.AWS_REGION || "us-east-1",
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });

    posts = await Promise.all(posts.map(async (post) => {
      if (post.mediaKey && !post.mediaUrl) {
        try {
          const cmd = new GetObjectCommand({ Bucket: env.S3_BUCKET_NAME, Key: post.mediaKey });
          post.mediaUrl = await getSignedUrl(s3, cmd, { expiresIn: 3600 });
        } catch {}
      }
      return {
        postId: post.PostId || post.postId,
        userId: post.UserId || post.userId,
        username: post.username,
        role: post.role,
        content: post.content,
        mediaUrl: post.mediaUrl,
        mediaType: post.mediaType,
        likes: post.likes || 0,
        comments: post.comments || 0,
        likedByMe: (post.likedBy || []).includes(myUserId),
        createdAt: post.createdAt,
        timestamp: post.createdAt,
      };
    }));

    return json(posts);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathParts = url.pathname.split("/").filter(Boolean);

  const claims = await verifyToken(request, env);
  if (!claims) return json({ error: "Unauthorized" }, 401);

  const myUserId = claims.sub;
  const db = dynamo(env);

  // Handle sub-routes: /api/feed/posts/:id/like  /api/feed/posts/:id/delete
  if (pathParts.length >= 5) {
    const postId = pathParts[4];
    const action = pathParts[5];

    if (action === "like") {
      try {
        // Toggle like
        const getRes = await db.send(new QueryCommand({
          TableName: "FeedPosts",
          KeyConditionExpression: "PostId = :pid",
          ExpressionAttributeValues: marshall({ ":pid": postId }),
          Limit: 1,
        }));
        if (!getRes.Items?.length) return json({ error: "Post not found" }, 404);
        const post = unmarshall(getRes.Items[0]);
        const likedBy = post.likedBy || [];
        const alreadyLiked = likedBy.includes(myUserId);

        const newLikedBy = alreadyLiked
          ? likedBy.filter(id => id !== myUserId)
          : [...likedBy, myUserId];

        await db.send(new UpdateItemCommand({
          TableName: "FeedPosts",
          Key: marshall({ UserId: post.UserId, PostId: postId }),
          UpdateExpression: "SET likedBy = :lb, likes = :lc",
          ExpressionAttributeValues: marshall({ ":lb": newLikedBy, ":lc": newLikedBy.length }),
        }));

        return json({ liked: !alreadyLiked, count: newLikedBy.length });
      } catch (e) {
        return json({ error: e.message }, 500);
      }
    }

    if (action === "delete") {
      try {
        const getRes = await db.send(new QueryCommand({
          TableName: "FeedPosts",
          KeyConditionExpression: "PostId = :pid",
          ExpressionAttributeValues: marshall({ ":pid": postId }),
          Limit: 1,
        }));
        if (!getRes.Items?.length) return json({ error: "Post not found" }, 404);
        const post = unmarshall(getRes.Items[0]);
        if (post.UserId !== myUserId) return json({ error: "Forbidden" }, 403);

        await db.send(new DeleteItemCommand({
          TableName: "FeedPosts",
          Key: marshall({ UserId: post.UserId, PostId: postId }),
        }));
        return json({ success: true });
      } catch (e) {
        return json({ error: e.message }, 500);
      }
    }
  }

  // Create new post
  try {
    const { content, mediaKey, mediaType } = await request.json();
    if (!content && !mediaKey) return json({ error: "Post must have content or media" }, 400);

    // Get poster's profile for username/role
    const profileRes = await db.send(new QueryCommand({
      TableName: "UserProfile",
      KeyConditionExpression: "UserId = :uid",
      ExpressionAttributeValues: marshall({ ":uid": myUserId }),
      Limit: 1,
    }));
    const profile = profileRes.Items?.length ? unmarshall(profileRes.Items[0]) : {};

    const postId = `post_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();

    const item = {
      UserId: myUserId,
      PostId: postId,
      username: profile.username || claims.email || "Athlete",
      role: profile.role || claims["custom:role"] || "player",
      content: content || "",
      mediaKey: mediaKey || null,
      mediaType: mediaType || null,
      likes: 0,
      likedBy: [],
      comments: 0,
      views: 0,
      createdAt: now,
    };

    await db.send(new PutItemCommand({
      TableName: "FeedPosts",
      Item: marshall(item, { removeUndefinedValues: true }),
    }));

    // Increment postCount on UserProfile
    await db.send(new UpdateItemCommand({
      TableName: "UserProfile",
      Key: marshall({ UserId: myUserId }),
      UpdateExpression: "ADD postCount :one",
      ExpressionAttributeValues: marshall({ ":one": 1 }),
    }));

    return json({ success: true, postId }, 201);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
