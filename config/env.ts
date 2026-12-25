import "dotenv/config"

import { z } from "zod"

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
    ADMIN_EMAIL: z.string().trim().toLowerCase().optional().default(""),
    ADMIN_PASSWORD: z.string().optional().default(""),
    GOOGLE_CLIENT_ID: z.string(),
    GOOGLE_CLIENT_SECRET: z.string(),
    GEMINI_API_KEY: z.string(),
    GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
    STRIPE_SECRET_KEY: z.string().trim().optional().default(""),
    STRIPE_WEBHOOK_SECRET: z.string().trim().optional().default(""),
    STRIPE_CURRENCY: z
        .string()
        .trim()
        .toUpperCase()
        .pipe(z.enum(["BDT", "USD", "EUR", "INR"]))
        .default("BDT"),
    STORAGE_PROVIDER: z.enum(["local"]),
    LOCAL_STORAGE_DIR: z.string().min(1)
}).superRefine((data, ctx) => {
    if (data.STRIPE_SECRET_KEY && !data.STRIPE_SECRET_KEY.startsWith("sk_")) {
        ctx.addIssue({
            code: "custom",
            path: ["STRIPE_SECRET_KEY"],
            message: "STRIPE_SECRET_KEY must start with sk_",
        })
    }

    if (data.STRIPE_WEBHOOK_SECRET && !data.STRIPE_WEBHOOK_SECRET.startsWith("whsec_")) {
        ctx.addIssue({
            code: "custom",
            path: ["STRIPE_WEBHOOK_SECRET"],
            message: "STRIPE_WEBHOOK_SECRET must start with whsec_",
        })
    }

    if (data.NODE_ENV === "production") {
        if (!data.STRIPE_SECRET_KEY) {
            ctx.addIssue({
                code: "custom",
                path: ["STRIPE_SECRET_KEY"],
                message: "STRIPE_SECRET_KEY is required in production",
            })
        }

        if (!data.STRIPE_WEBHOOK_SECRET) {
            ctx.addIssue({
                code: "custom",
                path: ["STRIPE_WEBHOOK_SECRET"],
                message: "STRIPE_WEBHOOK_SECRET is required in production",
            })
        }
    }
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
    console.error("Invalid server environment: ", z.treeifyError(parsed.error))
    process.exit(1)
}

export const env = parsed.data