import { IncomingMessage, ServerResponse } from "node:http";
import { Telegraf } from "telegraf";
import { TelegrafContext, BotConfig } from "../types";
import { CommandRouter } from "../commands/command-router";
import { ErrorHandler } from "../utils/error-handler";
import logger from "../utils/logger";

const allowedUpdates = ["message", "channel_post", "my_chat_member", "inline_query"] as const;

export class TelegramBot {
  private readonly bot: Telegraf;
  private readonly commandRouter: CommandRouter;
  private readonly errorHandler = new ErrorHandler();
  private isRunning = false;
  private webhook: ReturnType<Telegraf["webhookCallback"]> | undefined;
  private polling: Promise<void> | undefined;

  constructor(private readonly config: BotConfig) {
    this.bot = new Telegraf(config.token);
    this.commandRouter = new CommandRouter(config.maxRequestsPerMinute);
    this.setupMiddleware();
    this.setupEventHandlers();
  }

  async start(onFatalError?: (error: unknown) => void): Promise<void> {
    if (this.isRunning) return;
    try {
      this.bot.botInfo = await this.getBotInfo();
      if (this.config.webhookUrl) {
        const url = new URL(this.config.webhookUrl);
        if (!this.config.webhookSecret) throw new Error("Missing WEBHOOK_SECRET");
        this.webhook = await this.bot.createWebhook({
          domain: url.host,
          path: url.pathname,
          secret_token: this.config.webhookSecret,
          allowed_updates: [...allowedUpdates],
        });
      } else {
        // Telegraf's launch promise settles when polling ends, not when it begins.
        const loop = this.bot.launch({ allowedUpdates: [...allowedUpdates] });
        this.polling = loop.then(
          () => this.pollingEnded(new Error("Polling stopped unexpectedly"), onFatalError),
          (error) => this.pollingEnded(error, onFatalError)
        );
      }
      this.isRunning = true;
      logger.info("Bot started", { mode: this.webhook ? "webhook" : "polling" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/^401\b|unauthorized/i.test(message)) throw new Error("Invalid bot token. Check TELEGRAM_BOT_TOKEN.");
      if (/network|timeout|ECONN|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|connection refused/i.test(message)) {
        throw new Error("Network connection failed. Please check your internet connection.");
      }
      const details = error as { code?: unknown; parameters?: unknown } | undefined;
      throw Object.assign(new Error("Bot startup failed: " + message), {
        code: details?.code,
        parameters: details?.parameters,
      });
    }
  }

  private pollingEnded(error: unknown, onFatalError?: (error: unknown) => void): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    logger.error("Polling failed", { error: error instanceof Error ? error.message : String(error) });
    onFatalError?.(error);
  }

  async webhookHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.webhook || !this.isRunning) {
      res.writeHead(503).end();
      return;
    }
    await this.webhook(req, res);
  }

  async stop(): Promise<void> {
    this.commandRouter.stop();
    if (!this.isRunning) return;
    this.isRunning = false;
    this.webhook = undefined;
    if (this.polling) {
      this.bot.stop();
      await this.polling;
      this.polling = undefined;
    }
  }

  isActive(): boolean {
    return this.isRunning;
  }

  getBotInfo() {
    return this.bot.telegram.getMe();
  }

  /**
   * Get security statistics from command router
   */
  getSecurityStatistics() {
    return this.commandRouter.getSecurityStatistics();
  }

  /**
   * Setup middleware for the bot
   * Implements requirement 5.2: Bot handles invalid messages gracefully
   */
  private setupMiddleware(): void {
    // Global error handling middleware
    this.bot.catch(async (err, ctx) => {
      const error = err instanceof Error ? err : new Error(String(err));
      const errorContext = this.errorHandler.createErrorContext(ctx);

      logger.error("Unhandled bot error", {
        error: error.message,
        stack: error.stack,
        ...errorContext,
      });

      await this.errorHandler.handleError(ctx, error, errorContext);
    });

    // Logging middleware for all updates
    this.bot.use(async (ctx, next) => {
      const startTime = Date.now();

      try {
        await next();

        const duration = Date.now() - startTime;
        logger.debug("Update processed successfully", {
          updateType: ctx.updateType,
          chatId: ctx.chat?.id,
          chatType: ctx.chat?.type,
          userId: ctx.from?.id,
          duration,
        });
      } catch (error) {
        const duration = Date.now() - startTime;
        logger.error("Error processing update", {
          updateType: ctx.updateType,
          chatId: ctx.chat?.id,
          chatType: ctx.chat?.type,
          userId: ctx.from?.id,
          duration,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    });

    // Add command router middleware with enhanced security
    this.commandRouter.addMiddleware(CommandRouter.createLoggingMiddleware());

    this.bot.on("text", (ctx) => this.commandRouter.routeCommand(ctx));
    this.bot.on("channel_post", (ctx) => this.commandRouter.routeCommand(ctx));
  }

  private setupEventHandlers(): void {
    this.bot.on("my_chat_member", async (ctx) => {
      const { new_chat_member: current, old_chat_member: previous } = ctx.myChatMember;
      if (["left", "kicked"].includes(previous.status) && ["member", "administrator"].includes(current.status)) {
        await this.sendWelcomeMessage(ctx);
      }
    });

    this.bot.on("new_chat_members", async (ctx) => {
      const botId = ctx.botInfo?.id ?? (await this.getBotInfo()).id;
      if (ctx.message.new_chat_members.some(member => member.id === botId)) {
        await this.sendWelcomeMessage(ctx);
      }
    });

    // Forwarded photos and other media need not include text.
    this.bot.on("message", (ctx) => this.commandRouter.routeCommand(ctx));

    this.bot.on("inline_query", async (ctx) => {
      try {
        await ctx.answerInlineQuery([{
          type: "article",
          id: "chatid",
          title: "如何获取当前聊天 ID",
          description: "请在目标聊天中直接发送 /chatid",
          input_message_content: { message_text: "请在目标聊天中直接发送 /chatid 来查询聊天 ID。" },
        }]);
      } catch {
        logger.warn("Unable to answer inline query");
      }
    });
  }

  // Telegram may deliver both membership updates for a single group join.
  private readonly welcomes = new Set<number>();

  private async sendWelcomeMessage(ctx: TelegrafContext): Promise<void> {
    const chat = ctx.chat;
    if (!chat || !["group", "supergroup"].includes(chat.type) || this.welcomes.has(chat.id)) return;
    this.welcomes.add(chat.id);
    setTimeout(() => this.welcomes.delete(chat.id), 10000).unref();
    try {
      await ctx.reply(
        "👋 *欢迎使用 Chat ID Bot！*\n\n/chatid 获取当前群组的 ID\n/info 查看群组详情\n/help 查看使用说明",
        { parse_mode: "Markdown" }
      );
    } catch (error) {
      this.welcomes.delete(chat.id);
      logger.warn("Cannot send group welcome", { chatId: chat.id, error: String(error) });
    }
  }
}
