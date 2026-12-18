import { betterAuth } from "better-auth";

import { createAuthMiddleware, APIError } from "better-auth/api";

import { mongodbAdapter } from "@better-auth/mongo-adapter";

import { env } from "./env.js";

const trustedOrigins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim())

export const auth = betterAuth({
    appName: "PixelMart",
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
})