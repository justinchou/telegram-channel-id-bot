import { TelegramError } from "telegraf";
import { CommandRouter } from "../../src/commands/command-router";
import { flushLogs } from "../../src/utils/logger";
import { RetryHandler } from "../../src/utils/retry-handler";

function groupCommand(text: string) {
  const chat = { id: -123456789, type: "group", title: "Local group" };
  return {
    chat,
    from: { id: 123, is_bot: false, first_name: "Member" },
    message: { chat, date: 0, message_id: 1, text },
    telegram: {
      getMe: jest.fn().mockResolvedValue({ id: 777 }),
      getChatMember: jest.fn().mockResolvedValue({ status: "member" }),
      getChat: jest.fn(),
      getChatMembersCount: jest.fn(),
    },
    reply: jest.fn().mockResolvedValue({}),
  };
}

describe("Error handling through the command router and Winston", () => {
  let router: CommandRouter;
  let stderr: jest.SpyInstance;

  beforeEach(() => {
    stderr = jest.spyOn(console, "error").mockImplementation(() => {});
    router = new CommandRouter();
  });

  afterEach(async () => {
    jest.useRealTimers();
    router.stop();
    await flushLogs();
  });

  it("redacts API URLs from errors and stacks and handles failed error replies", async () => {
    const ctx = groupCommand("/chatid");
    const token = "987654321:" + "x".repeat(35);
    const failure = new Error("request to https://api.telegram.org/bot" + token + "/sendMessage failed");
    ctx.reply.mockRejectedValueOnce(failure).mockRejectedValueOnce(
      new TelegramError({ error_code: 403, description: "Forbidden: bot is not a member" })
    );

    await router.routeCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledTimes(2);
    expect(ctx.reply.mock.calls[1][0]).not.toContain(token);
    expect(stderr).toHaveBeenCalledTimes(2);
    const entries = stderr.mock.calls.map(([line]) => JSON.parse(line));
    expect(entries[0]).toMatchObject({
      level: "error",
      command: "chatid",
      chatId: ctx.chat.id,
      stack: expect.stringContaining("[REDACTED]"),
    });
    expect(entries[1].replyError).toContain("403");
    expect(JSON.stringify(entries)).not.toContain(token);
    await router.routeCommand(ctx);
    expect(ctx.reply.mock.calls[2][0]).toContain(String(ctx.chat.id));
  });

  it("returns safe feedback for a failing command and ignores a missing message", async () => {
    const handler = jest.fn().mockRejectedValue(new Error("private exception details"));
    router.registerCommand({ command: "crash", handler });
    const ctx = groupCommand("/crash");
    await router.routeCommand(ctx);
    await router.routeCommand({ reply: ctx.reply });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(ctx.reply).toHaveBeenCalledTimes(1);
    expect(ctx.reply.mock.calls[0][0]).not.toContain("private exception details");
  });

  it("keeps the chat ID when one or both optional Telegram requests fail", async () => {
    const ctx = groupCommand("/info");
    ctx.telegram.getChat.mockRejectedValueOnce(new Error("503: Service Unavailable"))
      .mockResolvedValueOnce({ title: "Fresh group" });
    ctx.telegram.getChatMembersCount.mockRejectedValue(new TelegramError({
      error_code: 403, description: "Forbidden",
    }));
    await router.routeCommand(ctx);
    await router.routeCommand(ctx);
    expect(ctx.reply.mock.calls[0][0]).toContain("Local group");
    expect(ctx.reply.mock.calls[1][0]).toContain("Fresh group");
    for (const [text] of ctx.reply.mock.calls) {
      expect(text).toContain(String(ctx.chat.id));
      expect(text).not.toContain("Forbidden");
    }
  });

  it("respects the Telegram retry_after cooldown and never retries unauthorized requests", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    const retry = new RetryHandler(2, 2, 100);
    const request = jest.fn().mockRejectedValueOnce(new TelegramError({
      error_code: 429, description: "Too Many Requests", parameters: { retry_after: 3 },
    })).mockResolvedValueOnce("recovered");
    const pending = retry.retryWithBackoff(request);
    await jest.advanceTimersByTimeAsync(2999);
    expect(request).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe("recovered");
    const permanent = jest.fn().mockRejectedValue(new TelegramError({
      error_code: 401, description: "Unauthorized",
    }));
    await expect(retry.retryWithBackoff(permanent)).rejects.toThrow("Unauthorized");
    expect(permanent).toHaveBeenCalledTimes(1);
  });
});
