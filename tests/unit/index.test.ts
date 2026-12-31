import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { AddressInfo } from "node:net";
import { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import dotenv from "dotenv";
import { loadEnvironmentConfig, startHttpServer } from "../../src/index";
import logger from "../../src/utils/logger";

jest.mock("../../src/utils/logger");

const token = "1234567890:ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789";
const webhookUrl = "https://example.com/telegram/messages";
const webhookSecret = "test-secret_012345";

describe("Environment configuration", () => {
  beforeEach(() => {
    jest.replaceProperty(process, "env", { TELEGRAM_BOT_TOKEN: token });
    jest.spyOn(dotenv, "config").mockReturnValue({});
  });

  it("defaults to polling on port 3000", () => {
    expect(loadEnvironmentConfig()).toEqual({ token, logLevel: "info", port: 3000 });
    expect(dotenv.config).toHaveBeenCalledWith({ path: [".env.development", ".env"] });
  });

  it.each(["production", "test", "development"])("loads %s settings before .env", (env) => {
    process.env.NODE_ENV = env;
    process.env.LOG_LEVEL = "debug";
    process.env.PORT = "8080";
    expect(loadEnvironmentConfig()).toEqual({ token, logLevel: "debug", port: 8080 });
    expect(dotenv.config).toHaveBeenCalledWith({ path: [`.env.${env}`, ".env"] });
  });

  it("gives process values precedence over the environment file and fills gaps from .env", () => {
    const original = process.cwd();
    const directory = mkdtempSync(join(tmpdir(), "telegram-bot-config-"));
    try {
      process.chdir(directory);
      writeFileSync(".env", "LOG_LEVEL=info\nPORT=8001\n");
      writeFileSync(".env.test", "TELEGRAM_BOT_TOKEN=ignored\nLOG_LEVEL=debug\n");
      process.env.NODE_ENV = "test";
      jest.mocked(dotenv.config).mockRestore();
      expect(loadEnvironmentConfig()).toEqual({ token, logLevel: "debug", port: 8001 });
    } finally {
      process.chdir(original);
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("falls back to the default logging level when unrecognized", () => {
    process.env.LOG_LEVEL = "unknown";
    expect(loadEnvironmentConfig().logLevel).toBe("info");
    expect(logger.warn).toHaveBeenCalled();
  });

  it("rejects missing or malformed tokens without including their values in errors", () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(loadEnvironmentConfig).toThrow("TELEGRAM_BOT_TOKEN environment variable is required");
    process.env.TELEGRAM_BOT_TOKEN = "invalid-sensitive-value";
    expect(loadEnvironmentConfig).toThrow("Invalid TELEGRAM_BOT_TOKEN format");
    expect(loadEnvironmentConfig).not.toThrow("invalid-sensitive-value");
  });

  it.each(["-1", "0", "65536", "abc", "3000junk", "1.5"])("rejects invalid PORT %s", (port) => {
    process.env.PORT = port;
    expect(loadEnvironmentConfig).toThrow("Invalid PORT number");
  });

  it("loads the rate limit and validates its settings", () => {
    process.env.MAX_REQUESTS_PER_MINUTE = "3";
    expect(loadEnvironmentConfig().maxRequestsPerMinute).toBe(3);
    process.env.MAX_REQUESTS_PER_MINUTE = "0";
    expect(loadEnvironmentConfig).toThrow("MAX_REQUESTS_PER_MINUTE");
    process.env.RATE_LIMIT_ENABLED = "false";
    expect(loadEnvironmentConfig().maxRequestsPerMinute).toBe(false);
    process.env.RATE_LIMIT_ENABLED = "off";
    expect(loadEnvironmentConfig).toThrow("RATE_LIMIT_ENABLED");
  });

  it("accepts WEBHOOK_URL with a secret when no mode is specified", () => {
    process.env.WEBHOOK_URL = webhookUrl;
    process.env.WEBHOOK_SECRET = webhookSecret;
    expect(loadEnvironmentConfig()).toMatchObject({ webhookUrl, webhookSecret });
  });

  it("explicit false disables webhook even when the URL and secret exist", () => {
    process.env.ENABLE_WEBHOOK = "false";
    process.env.WEBHOOK_URL = webhookUrl;
    process.env.WEBHOOK_SECRET = webhookSecret;
    expect(loadEnvironmentConfig()).toEqual({ token, logLevel: "info", port: 3000 });
  });

  it("rejects ambiguous modes or a missing URL when explicitly enabled", () => {
    process.env.ENABLE_WEBHOOK = "yes";
    expect(loadEnvironmentConfig).toThrow("ENABLE_WEBHOOK");
    process.env.ENABLE_WEBHOOK = "true";
    expect(loadEnvironmentConfig).toThrow("WEBHOOK_URL");
  });

  it.each([
    "bad-url", "http://example.com/bot", "https://example.com/health", "https://example.com:3000/bot",
    "https://name:password@example.com/bot", "https://example.com/bot?token=a", "https://example.com/bot#hash",
  ])("rejects unsupported callback URL %s", (url) => {
    process.env.WEBHOOK_URL = url;
    expect(loadEnvironmentConfig).toThrow("WEBHOOK_URL");
  });

  it.each(["", "bad secret", "x".repeat(257)])("rejects missing or malformed webhook secrets", (secret) => {
    process.env.WEBHOOK_URL = webhookUrl;
    process.env.WEBHOOK_SECRET = secret;
    expect(loadEnvironmentConfig).toThrow("WEBHOOK_SECRET");
  });
});

describe("HTTP server", () => {
  let server: Server;
  const bot = { isActive: jest.fn(), webhookHandler: jest.fn() };
  const config = { token, logLevel: "info", port: 0 };

  function request(path: string, method = "GET"): Promise<Response> {
    const { port } = server.address() as AddressInfo;
    return fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "X-Telegram-Bot-Api-Secret-Token": webhookSecret },
    });
  }

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("reports live bot activity and exposes no webhook endpoint when polling", async () => {
    server = await startHttpServer(bot, config);
    bot.isActive.mockReturnValue(false);
    const inactive = await request("/health");
    expect(inactive.status).toBe(503);
    expect(await inactive.json()).toEqual({ status: "unavailable" });
    bot.isActive.mockReturnValue(true);
    const active = await request("/health");
    expect(active.status).toBe(200);
    expect(await active.json()).toEqual({ status: "ok" });
    expect((await request("/health", "POST")).status).toBe(404);
    expect((await request("/telegram/messages", "POST")).status).toBe(404);
    expect(bot.webhookHandler).not.toHaveBeenCalled();
  });

  it("only dispatches POSTs to the configured path, after startup", async () => {
    server = await startHttpServer(bot, { ...config, webhookUrl, webhookSecret });
    bot.isActive.mockReturnValue(false);
    expect((await request("/telegram/messages", "POST")).status).toBe(503);
    bot.isActive.mockReturnValue(true);
    expect((await request("/telegram/messages")).status).toBe(404);
    expect((await request("/other", "POST")).status).toBe(404);
    expect(bot.webhookHandler).not.toHaveBeenCalled();
    bot.webhookHandler.mockRejectedValueOnce(new Error("handler failed"));
    expect((await request("/telegram/messages", "POST")).status).toBe(500);
    expect(bot.webhookHandler).toHaveBeenCalledTimes(1);
    expect((await request("/health")).status).toBe(200);
  });
});
