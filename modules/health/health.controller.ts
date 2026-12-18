import type { Request, Response } from "express";
import { isDatabaseReady } from "../../config/database.js";

export function live(_req: Request, res: Response): void {
    res.status(200).json({
        success: true,
        status: "alive",
        service: "pixelmart-api",
        timestamp: new Date().toISOString()
    })
}

export function ready(_req: Request, res: Response): void {
    const databaseReady = isDatabaseReady()
    res.status(databaseReady ? 200 : 503).json({
        success: databaseReady,
        status: databaseReady ? "ready" : "not_ready",
        dependencies: { mongodb: databaseReady ? "connected" : "disconnected" },
        timestamp: new Date().toISOString(),
    })
}
