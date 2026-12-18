import { MongoClient } from "mongodb";
import { env } from "./env.js";

export const mongoClient = new MongoClient(env.MONGODB_URI, {
    maxPoolSize: env.AUTH_DB_MAX_POOL_SIZE,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 10_000,
    maxIdleTimeMS: 60_000
})

export const authDb = mongoClient.db(env.DB_NAME)

export async function connectAuthDatabase(): Promise<void> {
  await mongoClient.connect();
}

export async function disconnectAuthDatabase(): Promise<void> {
  await mongoClient.close();
}