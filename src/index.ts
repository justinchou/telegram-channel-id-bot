import { once } from "node:events";
import { createServer, Server } from "node:http";
import dotenv from "dotenv";
import { TelegramBot } from "./bot/bot-handler";
import { BotConfig } from "./types";
import logger, { flushLogs, LogLevel } from "./utils/logger";
import { quickRetryHandler } from "./utils/retry-handler";

export function loadEnvironmentConfig(): BotConfig {
  // dotenv preserves existing environment values and the first file's values.
  const env = process.env.NODE_ENV || "development";
  dotenv.config({ path: [`.env.${env}`, ".env"] });

  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN environment variable is required.");
  if (!/^\d+:[A-Za-z0-9_-]{35}$/.test(token)) throw new Error("Invalid TELEGRAM_BOT_TOKEN format.");

  const portText = process.env.PORT || "3000";
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    throw new Error("Invalid PORT number. Port must be between 1 and 65535.");
  }

  const logLevel = Object.values(LogLevel).find((level) => level === process.env.LOG_LEVEL) || LogLevel.INFO;
  if (process.env.LOG_LEVEL && process.env.LOG_LEVEL !== logLevel) {
    logger.warn("Invalid LOG_LEVEL, using 'info' as default");
  }

  const config: BotConfig = { token, logLevel, port };
  const rateLimit = process.env.RATE_LIMIT_ENABLED?.trim().toLowerCase();
  if (rateLimit && rateLimit !== "true" && rateLimit !== "false") {
    throw new Error("RATE_LIMIT_ENABLED must be true or false.");
  }
  if (rateLimit === "false") {
    config.maxRequestsPerMinute = false;
  } else if (process.env.MAX_REQUESTS_PER_MINUTE) {
    const max = Number(process.env.MAX_REQUESTS_PER_MINUTE);
    if (!Number.isSafeInteger(max) || max < 1) throw new Error("Invalid MAX_REQUESTS_PER_MINUTE.");
    config.maxRequestsPerMinute = max;
  }

  const mode = process.env.ENABLE_WEBHOOK?.trim().toLowerCase();
  const webhookUrl = process.env.WEBHOOK_URL?.trim();
  if (mode && mode !== "true" && mode !== "false") {
    throw new Error("ENABLE_WEBHOOK must be true or false.");
  }
  if (mode === "false" || (!mode && !webhookUrl)) return config;

  const url = webhookUrl && URL.canParse(webhookUrl) ? new URL(webhookUrl) : undefined;
  if (
    !url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
    url.pathname === "/health" || !["", "80", "88", "8443"].includes(url.port)
  ) {
    throw new Error("Invalid WEBHOOK_URL. Provide an HTTPS URL for Telegram, separate from /health.");
  }

  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (!webhookSecret || !/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret)) {
    throw new Error("WEBHOOK_SECRET must contain 1–256 letters, numbers, underscores or hyphens.");
  }
  return { ...config, webhookUrl: url.href, webhookSecret };
}

export async function startHttpServer(
  bot: Pick<TelegramBot, "isActive" | "webhookHandler">,
  config: BotConfig
): Promise<Server> {
  const webhookPath = config.webhookUrl && new URL(config.webhookUrl).pathname;
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      const active = bot.isActive();
      res.writeHead(active ? 200 : 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ status: active ? "ok" : "unavailable" }));
    } else if (webhookPath && req.method === "POST" && req.url === webhookPath) {
      if (!bot.isActive()) {
        res.writeHead(503).end();
        return;
      }
      // Telegraf compares header values as strings. Never coerce a missing header.
      if (!req.headers["x-telegram-bot-api-secret-token"]) {
        res.writeHead(403).end();
        return;
      }
      try {
        await bot.webhookHandler(req, res);
      } catch {
        logger.error("Failed to handle Telegram webhook");
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    } else {
      res.writeHead(404).end();
    }
  });

  await once(server.listen(config.port), "listening");
  return server;
}

export async function main(): Promise<void> {
  let server: Server | undefined;
  let bot: TelegramBot | undefined;
  let stopping = false;

  async function shutdown(exitCode: number): Promise<void> {
    if (stopping) return;
    stopping = true;

    const timeout = setTimeout(() => process.exit(1), 10_000);
    try {
      const closing = server && new Promise<void>((resolve) => server?.close(() => resolve()));
      await Promise.all([closing, bot?.stop()]);
    } catch {
      logger.error("Failed to stop bot cleanly");
      exitCode = 1;
    }
    await flushLogs();
    clearTimeout(timeout);
    process.exit(exitCode);
  }

  function fatal(error: unknown): Promise<void> {
    logger.error("Bot stopped after a fatal error", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return shutdown(1);
  }

  try {
    const config = loadEnvironmentConfig();
    logger.info("Starting Telegram Chat ID Bot", {
      port: config.port,
      mode: config.webhookUrl ? "webhook" : "polling",
      logLevel: config.logLevel,
    });

    const instance = new TelegramBot(config);
    bot = instance;
    // Bind before registering the webhook. While Telegram is starting, return 503.
    server = await startHttpServer(instance, config);
    process.once("SIGINT", () => shutdown(0));
    process.once("SIGTERM", () => shutdown(0));
    process.once("uncaughtException", fatal);
    process.once("unhandledRejection", fatal);

    await quickRetryHandler.retryWithBackoff(() => instance.start(fatal), "Bot startup");
    logger.info("Telegram bot is ready");
  } catch (error) {
    await fatal(error);
  }
}

if (require.main === module) {
  void main();
}
