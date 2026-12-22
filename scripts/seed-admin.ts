import "dotenv/config";

import {
  authDb,
  connectAuthDatabase,
  disconnectAuthDatabase,
} from "../config/mongo-client.js";
import { canonicalUserId } from "../shared/user-identity.js";

const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase()

const usersCollection = authDb.collection("user")

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

async function seedAdmin(): Promise<void> {
  if (!adminEmail) {
    throw new Error(
      "ADMIN_EMAIL is required in the server .env file.",
    )
  }

  let connected = false

  try {
    await connectAuthDatabase();
    connected = true;

    console.log(`Connected to MongoDB database: ${authDb.databaseName}`);

    const matches = await usersCollection
      .find(
        {
          email: {
            $regex: `^${escapeRegex(adminEmail)}$`,
            $options: "i",
          },
        },
        {
          projection: {
            _id: 1,
            id: 1,
            email: 1,
            role: 1,
            accountStatus: 1,
          },
        },
      )
      .limit(2)
      .toArray()

    if (matches.length === 0) {
      throw new Error(
        `No existing account found for ${adminEmail} in database "${authDb.databaseName}". ` +
          "Check DB_NAME in server/.env or sign in to PixelMart using Google with this email first.",
      )
    }

    if (matches.length > 1) {
      throw new Error(
        `Multiple user accounts match ${adminEmail} in database "${authDb.databaseName}". ` +
          "Refusing to modify any account automatically.",
      )
    }

    const existingUser = matches[0]!

    const rawId = existingUser._id as { 
      _bsontype?: string
      constructor?: { name?: string } 
    }
    const idType = rawId?._bsontype
      ? `${rawId._bsontype} (${rawId.constructor?.name ?? "unknown"})`
      : typeof existingUser._id

    const result = await usersCollection.updateOne(
      { _id: existingUser._id },
      {
        $set: {
          role: "admin",
          accountStatus: "active",
          updatedAt: new Date(),
        },
      },
    )

    if (result.matchedCount !== 1) {
      throw new Error(
        "Could not find the user while updating the Admin role.",
      )
    }

    const updatedUser = await usersCollection.findOne(
      { _id: existingUser._id },
      {
        projection: {
          _id: 1,
          id: 1,
          email: 1,
          role: 1,
          accountStatus: 1,
        },
      },
    )

    if (
      !updatedUser ||
      updatedUser.role !== "admin" ||
      updatedUser.accountStatus !== "active"
    ) {
      throw new Error("Admin role verification failed.")
    }

    console.log("--------------------------------")
    console.log("Admin account successfully configured!")
    console.log(`Database: ${authDb.databaseName}`)
    console.log(`User ID: ${canonicalUserId(updatedUser)} (${idType})`)
    console.log(`Email: ${adminEmail}`)
    console.log(`Role: ${updatedUser.role}`)
    console.log(`Status: ${updatedUser.accountStatus}`)
    console.log("--------------------------------")
  } finally {
    if (connected) {
      await disconnectAuthDatabase();
      console.log("MongoDB connection closed.")
    }
  }
}

try {
  await seedAdmin()
} catch (error) {
  console.error("Admin seed failed:", error)
  process.exitCode = 1
}
