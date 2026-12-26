import express, { type RequestHandler } from "express"

import cors from "cors"
import helmet from "helmet"

import pinoHttp from "pino-http"

import rateLimit from "express-rate-limit"

import { toNodeHandler } from "better-auth/node"

import { env } from "./config/env.js"

import { logger } from "./config/logger.js"
import { auth } from "./config/auth.js"

import { aiRouter } from "./modules/ai/ai.routes.js"
import { contactRouter } from "./modules/contact/contact.routes.js"
import { healthRouter } from "./modules/health/health.routes.js"
import { productsRouter } from "./modules/products/products.routes.js"
import { sellersRouter } from "./modules/sellers/sellers.routes.js"

import { reviewsRouter } from "./modules/reviews/reviews.routes.js"

import { ordersRouter } from "./modules/orders/orders.routes.js"
import { adminRouter } from "./modules/admin/admin.routes.js"
import { paymentsRouter, stripeWebhookHandler } from "./modules/payments/payments.routes.js"
import { storageRouter } from "./modules/storage/storage.routes.js"
import { profileRouter } from "./modules/profile/profile.routes.js"
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js"
import { errorHandler } from "./middleware/error-handler.middleware.js"

export const app = express()


const allowedOrigins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean)

app.disable("x-powered-by")

app.set("trust proxy", env.TRUST_PROXY)

app.use(helmet({
    crossOriginResourcePolicy: {
        policy: "cross-origin"
    }
}))

app.use(cors({
    origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true)

        return callback(new Error("Origin is not allowed by CORS"))
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"]
}))

const createPinoHttp = pinoHttp as unknown as (options: { logger: typeof logger }) => RequestHandler

app.use(createPinoHttp({ logger }))

app.all("/api/auth/*splat", toNodeHandler(auth))

app.post(
    "/api/v1/payments/stripe/webhook",
    express.raw({ type: "application/json", limit: "2mb" }),
    stripeWebhookHandler
)

app.use(express.json({ limit: "1mb" }))

app.use(express.urlencoded({
    extended: false,
    limit: "32kb"
}))

app.get("/", (_req, res) => res.status(200).json({
    success: true,
    service: "PixelMart API",
    health: "/api/v1/health/live"
}))

app.use("/api/v1/payments/checkout", rateLimit({ 
    windowMs: 60_000, 
    limit: 5, 
    standardHeaders: "draft-8", 
    legacyHeaders: false 
}))

app.use("/api/v1/ai", rateLimit({ 
    windowMs: 60_000, 
    limit: 12, 
    standardHeaders: "draft-8", 
    legacyHeaders: false 
}), aiRouter)

app.use("/api/v1/contact", rateLimit({ 
    windowMs: 15 * 60_000, 
    limit: 5, 
    standardHeaders: "draft-8", 
    legacyHeaders: false 
}), contactRouter)

app.use("/api/v1/health", healthRouter)

app.use("/api/v1/products", productsRouter)
app.use("/api/v1/sellers", sellersRouter)

app.use("/api/v1/orders", ordersRouter)

app.use("/api/v1/reviews", reviewsRouter)

app.use("/api/v1/admin", adminRouter)

app.use("/api/v1/payments", paymentsRouter)


app.use("/api/v1/storage", storageRouter)
app.use("/api/v1/profile", profileRouter)
app.use("/api/v1/dashboard", dashboardRouter)

app.use(errorHandler)