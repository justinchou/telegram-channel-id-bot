import { once } from "node:events";
import { createServer, Server } from "node:http";
import { AddressInfo } from "node:net";
import dotenv from "dotenv";
import { Telegram } from "telegraf";
import { TelegramBot } from "../../src/bot/bot-handler";
import { main } from "../../src/index";
import logger, { flushLogs } from "../../src/utils/logger";

jest.mock("../../src/utils/logger");

const token = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ123456789";
const webhookUrl = "https://example.com/incoming/telegram";
const secret = "test-secret_abc";
const botInfo = {
  id: 123456789,
  is_bot: true as const,
  first_name: "Test",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: true,
  supports_inline_queries: false,
};
const update = JSON.stringify({
  update_id: 7,
  message: {
    message_id: 1,
    date: 123456,
    from: { id: 42, is_bot: false, first_name: "Test" },
    chat: { id: 42, type: "private", first_name: "Test" },
    text: "/chatid",
  },
});

async function bind(port: number): Promise<Server> {
  const server = createServer().listen(port);
  await once(server, "listening");
  return server;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function mockApi() {
  // All Telegraf contexts use this prototype. Only the external transport is stubbed.
  return jest.spyOn(Telegram.prototype, "callApi").mockImplementation(async (method) => {
    if (method === "getMe") return botInfo;
    if (method === "setWebhook" || method === "sendMessage") return true;
    throw new Error(`Unexpected Telegram call: ${method}`);
  });
}

describe("Application lifecycle", () => {
  let api: ReturnType<typeof mockApi>;
  let port: number;
  const handlers = new Map<string, (error?: Error) => Promise<void>>();

  function request(path: string, init?: Parameters<typeof fetch>[1]) {
    return fetch(`http://127.0.0.1:${port}${path}`, init);
  }

  function post(header: string, body = update) {
    return request("/incoming/telegram", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": header, "Content-Type": "application/json" },
      body,
    });
  }

  beforeEach(async () => {
    const probe = await bind(0);
    port = (probe.address() as AddressInfo).port;
    await close(probe);
    jest.replaceProperty(process, "env", {
      TELEGRAM_BOT_TOKEN: token,
      NODE_ENV: "test",
      PORT: String(port),
      ENABLE_WEBHOOK: "true",
      WEBHOOK_URL: webhookUrl,
      WEBHOOK_SECRET: secret,
    });
    jest.spyOn(dotenv, "config").mockReturnValue({});
    api = mockApi();
    handlers.clear();
    jest.spyOn(process, "exit").mockReturnValue(undefined as never);
    jest.spyOn(process, "once").mockImplementation((event, handler) => {
      handlers.set(String(event), handler as (error?: Error) => Promise<void>);
      return process;
    });
  });

  afterEach(async () => {
    await handlers.get("SIGTERM")?.();
  });

  it("authenticates webhook requests and dispatches real Telegraf updates over HTTP", async () => {
    await main();
    expect(process.exit).not.toHaveBeenCalled();
    expect(api).toHaveBeenCalledWith("setWebhook", expect.objectContaining({
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: expect.arrayContaining(["message", "channel_post"]),
    }));
    expect((await request("/health")).status).toBe(200);
    expect((await request("/incoming/telegram", { method: "POST", body: update })).status).toBe(403);
    expect((await post("wrong-secret")).status).toBe(403);
    expect((await post(secret, "broken json")).status).toBe(415);
    expect(api.mock.calls.map(([method]) => method)).toEqual(["getMe", "setWebhook"]);
    expect((await post(secret)).status).toBe(200);
    expect(api).toHaveBeenCalledWith("sendMessage", expect.objectContaining({
      chat_id: 42,
      text: expect.stringContaining("42"),
    }));
  });

  it("reports unavailable before authentication and recovers after a transient failure", async () => {
    let started!: () => void;
    let resume!: () => void;
    const firstRequest = new Promise<void>((resolve) => { started = resolve; });
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    api.mockImplementationOnce(async () => {
      started();
      await paused;
      throw new Error("network timeout");
    });
    const startup = main();
    await firstRequest;
    try {
      expect((await request("/health")).status).toBe(503);
      expect((await post(secret)).status).toBe(503);
    } finally {
      resume();
      await startup;
    }
    expect((await request("/health")).status).toBe(200);
    expect(api.mock.calls.map(([method]) => method)).toEqual(["getMe", "getMe", "setWebhook"]);
  });

  it("releases the HTTP listener if long polling terminates unexpectedly", async () => {
    process.env.ENABLE_WEBHOOK = "false";
    api.mockResolvedValueOnce(botInfo)
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("polling conflict"))
      .mockResolvedValueOnce([]);
    const stopped = new Promise<void>((resolve) => {
      jest.mocked(process.exit).mockImplementation(() => {
        resolve();
        return undefined as never;
      });
    });
    await main();
    await stopped;
    expect(api.mock.calls.slice(0, 3).map(([method]) => method)).toEqual(["getMe", "deleteWebhook", "getUpdates"]);
    expect(process.exit).toHaveBeenCalledWith(1);
    await close(await bind(port));
  });

  it.each(["SIGTERM", "SIGINT"])("stops and releases the listener exactly once on %s", async (signal) => {
    const stop = jest.spyOn(TelegramBot.prototype, "stop");
    await main();
    await Promise.all([handlers.get(signal)!(), handlers.get("SIGTERM")!()]);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(flushLogs).toHaveBeenCalledTimes(1);
    expect(process.exit).toHaveBeenCalledTimes(1);
    expect(process.exit).toHaveBeenCalledWith(0);
    await close(await bind(port));
  });

  it.each(["uncaughtException", "unhandledRejection"])("exits with failure after %s", async (event) => {
    await main();
    await handlers.get(event)!(new Error("fatal"));
    expect(process.exit).toHaveBeenCalledWith(1);
    await close(await bind(port));
  });

  it("propagates shutdown failures without leaving a listener", async () => {
    const stop = TelegramBot.prototype.stop;
    jest.spyOn(TelegramBot.prototype, "stop").mockImplementation(async function (this: TelegramBot) {
      await stop.call(this);
      throw new Error("shutdown failed");
    });
    await main();
    await handlers.get("SIGTERM")!();
    expect(process.exit).toHaveBeenCalledWith(1);
    await close(await bind(port));
  });

  it("rejects invalid configuration before any Telegram request", async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    await main();
    expect(api).not.toHaveBeenCalled();
    expect(process.exit).toHaveBeenCalledWith(1);
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), {
      error: expect.stringContaining("TELEGRAM_BOT_TOKEN"),
    });
  });

  it("does not register the webhook when the port is already occupied", async () => {
    const otherServer = await bind(port);
    try {
      await main();
      expect(api).not.toHaveBeenCalled();
      expect(process.exit).toHaveBeenCalledWith(1);
    } finally {
      await close(otherServer);
    }
  });

  it.each(["401 Unauthorized", "Unexpected failure"])("cleans up without retry on %s", async (error) => {
    api.mockRejectedValue(new Error(error));
    await main();
    expect(api).toHaveBeenCalledTimes(1);
    expect(process.exit).toHaveBeenCalledWith(1);
    expect(logger.error).toHaveBeenCalled();
    await close(await bind(port));
  });
});
