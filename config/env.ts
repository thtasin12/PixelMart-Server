import "dotenv/config"

import { z } from "zod"

const optionalUrl = z.string().trim().optional().or(z.literal(""))

const envSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000), 
    CLIENT_ORIGIN: z.string().refine((value) => value.split(",").every((origin) => z.string().url().safeParse(origin.trim()).success),
        "CLIENT_ORIGIN must contain valid comma-separated URLs"),
    PUBLIC_APP_URL: z.string().url(),
    PUBLIC_API_URL: z.string(),
    TRUST_PROXY: z.string().default("false").transform((value) => value === "true"),
    MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
    DB_NAME: z.string(),
    DB_MAX_POOL_SIZE: z.coerce.number().int().min(5).max(200).default(40),
    DB_MIN_POOL_SIZE: z.coerce.number().int().min(5).max(100).default(20),
    AUTH_DB_MAX_POOL_SIZE: z.coerce.number().int().min(5).max(100).default(20),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]),
    BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
    BETTER_AUTH_URL: z.string().url(),
    GOOGLE_CLIENT_ID: z.string(),
    GOOGLE_CLIENT_SECRET: z.string(),
    GEMINI_API_KEY: z.string(),
    GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
    SSLCOMMERZ_STORE_ID: z.string().optional().default(""),
    SSLCOMMERZ_STORE_PASSWORD: z.string().optional().default(""),
    SSLCOMMERZ_IS_LIVE: z.string().transform((value) => value === "true"),
    SSLCOMMERZ_CURRENCY: z.enum(["BDT", "USD", "EUR", "INR"]).default("BDT"),
    REDIS_URL: optionalUrl,
    STORAGE_PROVIDER: z.enum(["local"]),
    LOCAL_STORAGE_DIR: z.string().min(1)
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
    console.error("Invalid server environment: ", z.treeifyError(parsed.error))
    process.exit(1)
}

export const env = parsed.data