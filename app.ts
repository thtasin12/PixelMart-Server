import express , {type RequestHandler} from "express"

import cors from "cors"
import helmet from "helmet"

import pinoHttp from "pino-http"

import rateLimit from "express-rate-limit"

import { toNodeHandler } from "better-auth/node"

export const app = express()
