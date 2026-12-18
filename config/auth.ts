import { betterAuth } from "better-auth";

import { createAuthMiddleware, APIError } from "better-auth/api";

import { mongodbAdapter } from "@better-auth/mongo-adapter";

import { env } from "./env.js";
import { authDb, mongoClient } from "./mongo-client.js";

const trustedOrigins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim())

export const auth = betterAuth({
    appName: "PixelMart",
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    database: mongodbAdapter(authDb, {client: mongoClient}),
    trustedOrigins,
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: false,
        minPasswordLength: 6,
        maxPasswordLength: 128
    }
})