import { createServer } from "node:http";
import { app } from "./app.js";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { logger } from "./config/logger.js";

const httpServer = createServer(app);
let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info({ signal }, "Graceful shutdown started");

  const forcedExit = setTimeout(() => {
    logger.error("Graceful shutdown timed out; forcing process exit");
    process.exit(1);
  }, 10_000);
  forcedExit.unref();

  httpServer.close(async (error) => {
    if (error) logger.error({ err: error }, "HTTP server close failed");
    try {
      await disconnectDatabase();
      clearTimeout(forcedExit);
      process.exit(error ? 1 : 0);
    } catch (disconnectError) {
      logger.error({ err: disconnectError }, "Database disconnect failed");
      process.exit(1);
    }
  });
}

async function bootstrap(): Promise<void> {
  await connectDatabase();
  httpServer.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, "PixelMart API listening");
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  logger.fatal({ err: reason }, "Unhandled promise rejection");
  void shutdown("unhandledRejection");
});
process.on("uncaughtException", (error) => {
  logger.fatal({ err: error }, "Uncaught exception");
  void shutdown("uncaughtException");
});

bootstrap().catch((error: unknown) => {
  logger.fatal({ err: error }, "API bootstrap failed");
  process.exit(1);
});
