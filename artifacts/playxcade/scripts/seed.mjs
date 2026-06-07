#!/usr/bin/env node
// Seed script — populates all 4 DynamoDB tables with sample data.
// Run: node artifacts/playxcade/scripts/seed.mjs
//
// Requires env vars: AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
// (already set in Replit Secrets)

import {
  DynamoDBClient,
  PutItemCommand,
  BatchWriteItemCommand,
} from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";

const region = process.env.AWS_REGION || "us-east-1";
const db = new DynamoDBClient({
  region,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

// ─── Sample Users ──────────────────────────────────────────────────────────
const users = [
  {
    UserId: "seed-user-001",
    username: "jordan_hoops",
    email: "jordan@example.com",
    role: "player",
    bio: "Basketball guard | D1 prospect | 🏀 Grind never stops",
    sport: "Basketball",
    position: "Point Guard",
    blockedUsers: [],
    followers: 142,
    following: 87,
    postCount: 23,
    createdAt: "2026-01-15T10:00:00.000Z",
  },
  {
    UserId: "seed-user-002",
    username: "coach_mike",
    email: "mike@example.com",
    role: "coach",
    bio: "Head Basketball Coach | 15 yrs experience | Building champions 🏆",
    sport: "Basketball",
    position: "Head Coach",
    blockedUsers: [],
    followers: 310,
    following: 54,
    postCount: 41,
    createdAt: "2026-01-10T09:00:00.000Z",
  },
  {
    UserId: "seed-user-003",
    username: "alex_striker",
    email: "alex@example.com",
    role: "player",
    bio: "Soccer forward | Top scorer | ⚽ Living the dream",
    sport: "Soccer",
    position: "Striker",
    blockedUsers: [],
    followers: 98,
    following: 62,
    postCount: 17,
    createdAt: "2026-02-01T08:30:00.000Z",
  },
  {
    UserId: "seed-user-004",
    username: "coach_sara",
    email: "sara@example.com",
    role: "coach",
    bio: "Soccer & Fitness Coach | Women's team specialist | 💪",
    sport: "Soccer",
    position: "Assistant Coach",
    blockedUsers: [],
    followers: 205,
    following: 33,
    postCount: 29,
    createdAt: "2026-01-20T11:00:00.000Z",
  },
  {
    UserId: "seed-user-005",
    username: "tyrell_speed",
    email: "tyrell@example.com",
    role: "player",
    bio: "Track & Field | 100m sprinter | 🏃 State champion 2025",
    sport: "Track & Field",
    position: "Sprinter",
    blockedUsers: [],
    followers: 76,
    following: 44,
    postCount: 11,
    createdAt: "2026-02-10T07:00:00.000Z",
  },
];

// ─── Sample Posts ──────────────────────────────────────────────────────────
const posts = [
  {
    UserId: "seed-user-001",
    PostId: "post-001",
    username: "jordan_hoops",
    role: "player",
    sport: "Basketball",
    caption: "Morning grind 🏀 3-pointer drills before the sun comes up. Put in the work every single day. #Basketball #Grind",
    mediaUrl: null,
    mediaType: null,
    likes: 34,
    comments: 5,
    likedBy: [],
    createdAt: "2026-06-01T06:30:00.000Z",
  },
  {
    UserId: "seed-user-002",
    PostId: "post-002",
    username: "coach_mike",
    role: "coach",
    sport: "Basketball",
    caption: "Film session today 📽️ Reviewing footwork mechanics with the team. Details win championships. #CoachLife #Basketball",
    mediaUrl: null,
    mediaType: null,
    likes: 58,
    comments: 12,
    likedBy: [],
    createdAt: "2026-06-02T14:00:00.000Z",
  },
  {
    UserId: "seed-user-003",
    PostId: "post-003",
    username: "alex_striker",
    role: "player",
    sport: "Soccer",
    caption: "Hat-trick in today's scrimmage ⚽⚽⚽ The movement is clicking. Big things coming this season 🔥",
    mediaUrl: null,
    mediaType: null,
    likes: 91,
    comments: 18,
    likedBy: [],
    createdAt: "2026-06-03T17:45:00.000Z",
  },
  {
    UserId: "seed-user-004",
    PostId: "post-004",
    username: "coach_sara",
    role: "coach",
    sport: "Soccer",
    caption: "Speed & agility drills on point today 💪 Watch your first step — it wins or loses every challenge. #SoccerCoach",
    mediaUrl: null,
    mediaType: null,
    likes: 47,
    comments: 8,
    likedBy: [],
    createdAt: "2026-06-04T10:15:00.000Z",
  },
  {
    UserId: "seed-user-005",
    PostId: "post-005",
    username: "tyrell_speed",
    role: "player",
    sport: "Track & Field",
    caption: "Personal best in the 100m today — 10.31s 🔥 Hard work is paying off. Championships here we come 🏆 #TrackAndField",
    mediaUrl: null,
    mediaType: null,
    likes: 122,
    comments: 21,
    likedBy: [],
    createdAt: "2026-06-05T08:00:00.000Z",
  },
];

// ─── Sample Chat Messages ─────────────────────────────────────────────────
const messages = [
  {
    ChatRoomId: "seed-user-001#seed-user-002",
    TimeStamp: "2026-06-04T12:00:00.000Z",
    MessageId: "msg-001",
    senderId: "seed-user-001",
    recipientId: "seed-user-002",
    message: "Coach Mike, would love to get some extra footwork training this week!",
    read: true,
  },
  {
    ChatRoomId: "seed-user-001#seed-user-002",
    TimeStamp: "2026-06-04T12:05:00.000Z",
    MessageId: "msg-002",
    senderId: "seed-user-002",
    recipientId: "seed-user-001",
    message: "Absolutely Jordan. Come by Thursday at 7am. We'll work on your first step.",
    read: false,
  },
];

// ─── Sample Audit Logs ────────────────────────────────────────────────────
const auditLogs = [
  {
    UserId: "seed-user-001",
    TimeStamp: "2026-05-20T09:00:00.000Z",
    AuditId: "audit-001",
    action: "profile_created",
    details: "User seed-user-001 created their profile",
  },
  {
    UserId: "seed-user-002",
    TimeStamp: "2026-05-18T11:00:00.000Z",
    AuditId: "audit-002",
    action: "profile_created",
    details: "User seed-user-002 created their profile",
  },
];

// ─── Write helpers ────────────────────────────────────────────────────────
async function putItem(table, item) {
  await db.send(new PutItemCommand({
    TableName: table,
    Item: marshall(item, { removeUndefinedValues: true }),
  }));
}

async function seed() {
  console.log("🌱 Seeding Playxcade DynamoDB tables...\n");

  console.log("📋 Writing UserProfile...");
  for (const user of users) {
    await putItem("UserProfile", user);
    console.log(`  ✅ ${user.username} (${user.role})`);
  }

  console.log("\n📰 Writing FeedPosts...");
  for (const post of posts) {
    await putItem("FeedPosts", post);
    console.log(`  ✅ ${post.PostId} by @${post.username}`);
  }

  console.log("\n💬 Writing ChatMessages...");
  for (const msg of messages) {
    await putItem("ChatMessages", msg);
    console.log(`  ✅ ${msg.MessageId}`);
  }

  console.log("\n📝 Writing AuditLogs...");
  for (const log of auditLogs) {
    await putItem("AuditLogs", log);
    console.log(`  ✅ ${log.AuditId}`);
  }

  console.log("\n🎉 Seed complete! Tables populated:");
  console.log(`   UserProfile  — ${users.length} users`);
  console.log(`   FeedPosts    — ${posts.length} posts`);
  console.log(`   ChatMessages — ${messages.length} messages`);
  console.log(`   AuditLogs    — ${auditLogs.length} entries`);
}

seed().catch(err => {
  console.error("❌ Seed failed:", err.message);
  process.exit(1);
});
