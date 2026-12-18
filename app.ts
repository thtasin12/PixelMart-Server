import express , {type RequestHandler} from "express"

import cors from "cors"
import helmet from "helmet"

import pinoHttp from "pino-http"

import rateLimit from "express-rate-limit"

import { toNodeHandler } from "better-auth/node"

import { env } from "./config/env.js"

import { logger } from "./config/logger.js"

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
        if(!origin || allowedOrigins.includes(origin)) return callback(null, true)
        
        return callback(new Error("Origin is not allowed by CORS"))
    }, 
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"]
}))

const createPinoHttp = pinoHttp as unknown as (options: {logger: typeof logger}) => RequestHandler

app.use(createPinoHttp({logger}))
