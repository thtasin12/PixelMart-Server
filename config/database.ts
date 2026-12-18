import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "./logger.js";
import { connectAuthDatabase, disconnectAuthDatabase } from "./mongo-client.js";
import { MarketplaceRecord } from "../models/marketplace-record.model.js";
import { Product } from "../models/product.model.js";

export async function connectDatabase(): Promise<void> {
    mongoose.set("strictQuery", true);
    await Promise.all([
        mongoose.connect(env.MONGODB_URI, {
            dbName: env.DB_NAME,
            maxPoolSize: env.DB_MAX_POOL_SIZE,
            minPoolSize: env.DB_MIN_POOL_SIZE,
            serverSelectionTimeoutMS: 5_000,
            socketTimeoutMS: 45_000,
            waitQueueTimeoutMS: 5_000,
            autoIndex: env.NODE_ENV !== "production",
        }),
        connectAuthDatabase(),
    ])
    await Promise.all([
        Product.createIndexes(),
        MarketplaceRecord.createIndexes()
    ])
    const categoryNames = ["UI Kits", "Website Templates", "Source Code", "Graphics", "Illustrations", "E-books", "Presentation Templates", "Fonts", "Audio & Video"]
    const categoryCount = await MarketplaceRecord.countDocuments({ kind: "category" })
    if (categoryCount === 0) {
        await MarketplaceRecord.insertMany(categoryNames.map((name) => ({
            kind: "category",
            name,
            slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
            active: true
        })) as any[])
    }
    logger.info({
        database: mongoose.connection.name,
        mongoosePool: env.DB_MAX_POOL_SIZE,
        authPool: env.AUTH_DB_MAX_POOL_SIZE
    }, "MongoDB connections ready")
}

export function isDatabaseReady(): boolean {
    return mongoose.connection.readyState === 1
}

export async function disconnectDatabase(): Promise<void> {
    await Promise.all([
        mongoose.disconnect(),
        disconnectAuthDatabase()
    ])
    logger.info("MongoDB connections closed")
}
