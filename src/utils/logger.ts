import { join } from "node:path";
import winston from "winston";

export enum LogLevel {
  ERROR = "error",
  WARN = "warn",
  INFO = "info",
  HTTP = "http",
  DEBUG = "debug",
}

// Redact at serialization, including nested metadata and URLs in exception stacks.
function redact(key: string, value: unknown): unknown {
  if (/(?:token(?:prefix)?|secret)$/i.test(key)) return "[REDACTED]";
  if (typeof value !== "string") return value;
  let text = value;
  for (const secret of [process.env.TELEGRAM_BOT_TOKEN, process.env.WEBHOOK_SECRET]) {
    if (secret) text = text.split(secret).join("[REDACTED]");
  }
  return text.replace(/\d{1,20}(?::|%3a)[a-z0-9_-]{20,}/gi, "[REDACTED]");
}

// Load configuration on first use so dotenv settings take effect.
let instance: winston.Logger | undefined;

function getLogger(): winston.Logger {
  if (instance) return instance;

  const production = process.env.NODE_ENV === "production";
  const test = process.env.NODE_ENV === "test";
  const requested = process.env.LOG_LEVEL as LogLevel;
  const level = Object.values(LogLevel).includes(requested) ? requested : LogLevel.INFO;
  const consoleTransport = new winston.transports.Console({
    forceConsole: true,
    stderrLevels: ["error", "warn"],
    ...(!production && !test && { format: winston.format.colorize({ all: true }) }),
  });
  const options = { dirname: join(process.cwd(), "logs"), maxsize: 5 * 1024 * 1024, maxFiles: 5, tailable: true };
  const files = production
    ? [
        new winston.transports.File({ ...options, filename: "app.log" }),
        new winston.transports.File({ ...options, filename: "error.log", level: "error" }),
      ]
    : [];

  instance = winston.createLogger({
    level: test ? LogLevel.ERROR : level,
    format: winston.format.combine(
      winston.format.errors({ stack: true }),
      winston.format.timestamp(),
      winston.format.json({ replacer: redact })
    ),
    transports: [consoleTransport, ...files],
    exitOnError: false,
  });
  instance.on("error", () => process.stderr.write("Failed to write bot log. Check log directory permissions.\n"));
  return instance;
}

function logAt(level: LogLevel) {
  return (message: string, meta?: Record<string, unknown>): void => {
    getLogger().log(level, message, meta);
  };
}

export function createChildLogger(context: Record<string, unknown>): winston.Logger {
  return getLogger().child(context);
}

export async function flushLogs(): Promise<void> {
  const logger = instance;
  if (!logger) return;
  instance = undefined;
  await new Promise<void>((resolve) => logger.end(resolve));
}

export default {
  error: logAt(LogLevel.ERROR),
  warn: logAt(LogLevel.WARN),
  info: logAt(LogLevel.INFO),
  http: logAt(LogLevel.HTTP),
  debug: logAt(LogLevel.DEBUG),
  child: createChildLogger,
};
