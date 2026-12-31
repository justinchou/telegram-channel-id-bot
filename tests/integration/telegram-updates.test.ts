import { Telegram } from "telegraf";
import { TelegramBot } from "../../src/bot/bot-handler";

const channel = { id: -1009876543210, type: "channel", title: "Demo" };
const personal = { id: 42, type: "private", first_name: "Test" };
const from = { id: 42, is_bot: false, first_name: "Test" };
const origin = { type: "channel", date: 1, chat: channel, message_id: 17 };
const post = { message_id: 12, date: 2, chat: channel, sender_chat: channel };
const message = { message_id: 15, date: 3, chat: personal, from };

async function deliver(update: object, canPost = true) {
  // Exercise real polling, Telegraf context getters, permission checks and replies.
  const bot = new TelegramBot({ token: "123:test", port: 3000, logLevel: "error" });
  const sent: { chat_id: number; text: string }[] = [];
  let finished!: () => void;
  const processed = new Promise<void>((resolve) => { finished = resolve; });
  const api = jest.spyOn(Telegram.prototype, "callApi").mockImplementation(async (method, payload, options): Promise<any> => {
    switch (method) {
      case "getMe":
        return { id: 55, is_bot: true, username: "test_bot", first_name: "Bot" };
      case "deleteWebhook":
        return true;
      case "getUpdates": {
        if (!options?.signal) return []; // Telegraf's final offset confirmation
        if ("offset" in payload && payload.offset === 0) return [{ update_id: 1, ...update }];
        finished();
        return new Promise<[]>(resolve => options.signal?.addEventListener("abort", () => resolve([])));
      }
      case "getChatMember":
        return { status: "administrator", can_post_messages: canPost };
      case "getChat":
        if ("chat_id" in payload && payload.chat_id === "@missing") throw new Error("Not found");
        if ("chat_id" in payload && payload.chat_id === "@groupname") return { id: -100555, type: "supergroup" };
        return { ...channel, description: "Newest description", invite_link: "never-display" };
      case "getChatMembersCount":
        return 347;
      case "sendMessage":
        sent.push(payload as { chat_id: number; text: string });
        return true;
      default:
        throw new Error("Unexpected API call " + method);
    }
  });
  try {
    await bot.start();
    await processed;
    expect(bot.isActive()).toBe(true);
    expect(api).toHaveBeenCalledWith("getUpdates", expect.objectContaining({
      allowed_updates: expect.arrayContaining(["message", "channel_post"]),
    }), expect.anything());
    return { sent, api };
  } finally {
    await bot.stop();
  }
}

describe("Telegram update ingestion", () => {
  it("handles an actual channel_post with no user and a case-insensitive bot mention", async () => {
    const { sent, api } = await deliver({ channel_post: { ...post, text: "/id@Test_Bot" } });
    expect(api).toHaveBeenCalledWith("getChatMember", { chat_id: channel.id, user_id: 55 });
    expect(sent).toMatchObject([{ chat_id: channel.id, text: expect.stringContaining(String(channel.id)) }]);
    expect(sent[0]?.text).toContain("Channel");
  });

  it("retrieves channel details and member count without displaying an invite link", async () => {
    const { sent } = await deliver({ channel_post: { ...post, text: "/info" } });
    expect(sent[0]?.text).toContain("Newest description");
    expect(sent[0]?.text).toContain("347");
    expect(sent[0]?.text).not.toContain("never-display");
  });

  it("does not run /info if an administrator cannot post", async () => {
    const { sent, api } = await deliver({ channel_post: { ...post, text: "/info" } }, false);
    expect(sent).toEqual([]);
    expect(api.mock.calls.some(([method]) => method === "getChat")).toBe(false);
  });

  it.each([
    { channel_post: { ...post, text: "/unrelated" } },
    { channel_post: { ...post, text: "/chatid@another_bot" } },
    { channel_post: { ...post, text: "https://t.me/news" } },
    { channel_post: { ...post, text: "/info", forward_origin: origin } },
    { message: { ...message, text: "/info", is_automatic_forward: true } },
    { message: { ...message, text: "hello" } },
    { message: { ...message, photo: [] } },
  ])("ignores unrelated updates %#", async update => {
    expect((await deliver(update)).sent).toEqual([]);
  });

  it.each([
    { forward_origin: origin, text: "/info" },
    { forward_origin: origin, photo: [{}] },
    { forward_from_chat: channel, text: "legacy" },
  ])("uses only the explicit source of a forwarded post %#", async forward => {
    const { sent, api } = await deliver({ message: { ...message, ...forward } });
    expect(sent).toMatchObject([{ chat_id: 42, text: expect.stringContaining(String(channel.id)) }]);
    expect(api.mock.calls.some(([method]) => method === "getChat")).toBe(false);
  });

  it("never treats a hidden forward as a command or a private ID", async () => {
    const { sent } = await deliver({ message: { ...message, text: "/chatid", forward_origin: { type: "hidden_user" } } });
    expect(sent[0]?.text).toContain("没有可用的来源");
    expect(sent[0]?.text).not.toContain("42");
  });

  it.each(["@demo_news", "t.me/demo_news/12/45", "https://t.me/demo_news/15?single", "/chatid t.me/s/demo_news/107", "/id @demo_news"])(
    "resolves %s only through Telegram", async text => {
      const { sent, api } = await deliver({ message: { ...message, text } });
      expect(api).toHaveBeenCalledWith("getChat", { chat_id: "@demo_news" });
      expect(sent[0]?.text).toContain(String(channel.id));
    }
  );

  it("recognizes public supergroups", async () => {
    const { sent } = await deliver({ message: { ...message, text: "t.me/groupname" } });
    expect(sent[0]?.text).toContain("超级群");
    expect(sent[0]?.text).toContain("-100555");
  });

  it.each(["t.me/+private", "t.me/c/12/15", "/chatid -100123", "/id https://t.me.example.com/news"])(
    "rejects private, malformed or unrelated targets %s", async text => {
      const { sent, api } = await deliver({ message: { ...message, text } });
      expect(api.mock.calls.some(([method]) => method === "getChat")).toBe(false);
      expect(sent[0]?.text).toContain("公开链接");
    }
  );

  it("does not substitute the private chat ID when lookup fails", async () => {
    const { sent } = await deliver({ message: { ...message, text: "@missing" } });
    expect(sent[0]?.text).toContain("无法获取");
    expect(sent[0]?.text).not.toContain("42");
  });
});
