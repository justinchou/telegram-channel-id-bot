import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import winston from "winston";
import logger, { createChildLogger, flushLogs, LogLevel } from "../../src/utils/logger";

describe("Winston logging", () => {
  let stdout: jest.SpyInstance;
  let stderr: jest.SpyInstance;
  let directory: string;

  beforeEach(() => {
    jest.replaceProperty(process, "env", { NODE_ENV: "test" });
    directory = mkdtempSync(join(tmpdir(), "telegram-bot-log-"));
    jest.spyOn(process, "cwd").mockReturnValue(directory);
    stdout = jest.spyOn(console, "log").mockImplementation(() => {});
    stderr = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    await flushLogs();
    jest.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it("emits only errors during tests", () => {
    process.env.LOG_LEVEL = LogLevel.DEBUG;
    logger.debug("debug");
    logger.info("info");
    logger.warn("warning");
    logger.error("failure");
    expect(stdout).not.toHaveBeenCalled();
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(JSON.parse(stderr.mock.calls[0][0])).toMatchObject({
      level: "error",
      message: "failure",
      timestamp: expect.any(String),
    });
  });

  it("reads environment on first use and colorizes development output", () => {
    process.env.NODE_ENV = "development";
    process.env.LOG_LEVEL = LogLevel.DEBUG;
    logger.debug("debug");
    logger.http("http");
    expect(stdout).toHaveBeenCalledTimes(2);
    expect(stdout.mock.calls[0][0]).toContain("\x1b[");
    expect(stdout.mock.calls[0][0]).toContain("debug");
    expect(stdout.mock.calls[1][0]).toContain("http");
  });

  it("filters below info for invalid log levels and preserves child context", () => {
    process.env.NODE_ENV = "development";
    process.env.LOG_LEVEL = "invalid";
    const child = createChildLogger({ chatId: -1122 });
    child.debug("filtered");
    child.info("executed", { command: "help" });
    expect(stdout).toHaveBeenCalledTimes(1);
    expect(stdout.mock.calls[0][0]).toContain('"chatId":-1122');
    expect(stdout.mock.calls[0][0]).toContain('"command":"help"');
  });

  it("redacts credentials in strings, nested metadata and encoded API request URLs", () => {
    process.env.TELEGRAM_BOT_TOKEN = "configured-token";
    process.env.WEBHOOK_SECRET = "secret-for-webhook";
    const token = "123456789:" + "a".repeat(35);
    const child = createChildLogger({ botToken: "short-prefix" });
    child.error("request failed: configured-token secret-for-webhook", {
      metadata: { tokenPrefix: "sensitive", secret_token: "secret-value", webhookSecret: "webhook-value" },
      error: "https://api.telegram.org/bot" + token + "/getMe",
      stack: "at /bot" + encodeURIComponent(token) + "/getUpdates",
    });
    const entry = JSON.parse(stderr.mock.calls[0][0]);
    expect(entry).toMatchObject({
      message: "request failed: [REDACTED] [REDACTED]",
      metadata: { tokenPrefix: "[REDACTED]", secret_token: "[REDACTED]", webhookSecret: "[REDACTED]" },
      botToken: "[REDACTED]",
      error: "https://api.telegram.org/bot[REDACTED]/getMe",
      stack: "at /bot[REDACTED]/getUpdates",
    });
  });

  it("writes separate production files with bounded rotation and flushes on shutdown", async () => {
    process.env.NODE_ENV = "production";
    const logDir = join(directory, "logs");
    mkdirSync(logDir);
    writeFileSync(join(logDir, "app.log"), "previous run");
    truncateSync(join(logDir, "app.log"), 5 * 1024 * 1024);
    const child = createChildLogger({ chatId: 123 });
    const files = child.transports.filter((transport) => transport instanceof winston.transports.File);
    expect(files).toHaveLength(2);
    for (const file of files) expect(file).toMatchObject({ maxsize: 5 * 1024 * 1024, maxFiles: 5 });
    logger.info("started");
    child.error("failed", { token: "private-value" });
    await flushLogs();

    expect(statSync(join(logDir, "app1.log")).size).toBe(5 * 1024 * 1024);
    const readEntries = (file: string) =>
      readFileSync(join(logDir, file), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const app = readEntries("app.log");
    const errors = readEntries("error.log");
    expect(app.map((entry) => entry.message)).toEqual(["started", "failed"]);
    expect(errors).toEqual([app[1]]);
    expect(errors[0]).toMatchObject({ level: "error", token: "[REDACTED]", chatId: 123 });
    expect(stderr.mock.calls[0][0]).not.toContain("private-value");
  });
});
