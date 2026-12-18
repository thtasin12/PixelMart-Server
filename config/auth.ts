import { betterAuth, google, socialProviderList, socialProviders, string } from "better-auth";

import { createAuthMiddleware, APIError } from "better-auth/api";

import { mongodbAdapter } from "@better-auth/mongo-adapter";

import { env } from "./env.js";
import { authDb, mongoClient } from "./mongo-client.js";
import { isStrongPassword } from "../shared/password-policy.js";
import { phoneNumber } from "better-auth/plugins";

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
    }, 
    hooks: {
        before: createAuthMiddleware(async (ctx) => {
            if(ctx.path === "sign-up/email") {
                const password = ctx.body?.password
                if(!isStrongPassword(password)) {
                    throw new APIError("BAD_REQUEST", {
                        message: "password must be 6-128 characters and contain uppercase and lowercase letters."
                    })
                }
            }
        })
    }, 
    user: {
        additionalFields: {
            role: {
                type: "string",
                required: false,
                defaultValue: "buyer",
                input: false
            },
            accountStatus: {
                type: "string",
                required: false,
                defaultValue: "active",
                input: false
            },
            phone: {
                type: "string",
                required: false,
                input: true
            },
            bio: {
                type: "string",
                required: false,
                input: true
            },
            storeName: {
                type: "string",
                required: false,
                input: true
            }
        }
    },
    advanced: {
        database: {
            joins: true,
            generateId: "uuid"
        },
        defaultCookieAttributes: {
            httpOnly: true,
            sameSite: "lax",
            secure: env.NODE_ENV === "production"
        }
    }, 
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {socialProviders: {
        google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET
        }
    }}: {})
})