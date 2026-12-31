# Telegram Chat ID Bot

用 Telegram 机器人查询私聊、群组、超级群组和频道的数字 ID。配置消息推送时，复制完整 ID，保留开头的负号。负责推送的机器人还需要在目标聊天中具备发送权限。

## 在 Telegram 中查询

| 场景 | 操作 | 返回结果 |
| --- | --- | --- |
| 私聊 | 向机器人发送 `/chatid` 或 `/id` | 你和机器人的私聊 ID |
| 群组、超级群组 | 把机器人加入群组，在群里发送 `/chatid` | 当前群组 ID |
| 频道 | 将机器人设为有发布消息权限的管理员，在频道发布纯文本 `/chatid` | 机器人在频道内公开回复频道 ID |
| 转发频道帖子 | 私聊中转发保留频道来源的帖子，支持文字和媒体 | 原频道 ID |
| 公开频道或超级群组 | 私聊发送 `@username`、`https://t.me/username/123` 或 `/chatid @username` | Telegram 能查询到的目标 ID |
| 聊天详情 | 在目标聊天发送 `/info` | ID、类型及可获取的标题、用户名、简介、成员数或订阅人数 |
| 帮助 | 发送 `/start`、`/help` 或 `/h` | 欢迎信息或命令列表 |

群里有多个机器人时，可用 `/chatid@机器人用户名` 指定接收者。机器人加入群组时会发送使用说明。频道内只响应已注册的命令。希望私下查询频道 ID 时，优先使用转发或公开链接。

- 公开链接查询只向 Telegram 提交用户名。私密邀请链接、内部消息链接和隐藏来源的转发无法用于查 ID。
- `/info` 分别请求聊天资料和人数。单项请求失败时仍会显示可用字段。私聊仅展示 ID、类型和可用的用户名。
- 机器人没有发言权限时可能无法在原聊天中提示。请检查群组发言权限或频道的[发布消息权限](https://core.telegram.org/bots/api#chatmemberadministrator)。

## 通过 Docker Compose 运行

镜像使用 Node.js 22、TypeScript、Telegraf 和 npm 锁文件。以下命令在项目根目录执行。先准备本机 `.env`，再用编辑器将 [@BotFather](https://t.me/BotFather) 提供的令牌填入 `TELEGRAM_BOT_TOKEN`。不要在命令行、截图或 Git 提交中暴露令牌。

macOS Bash

```bash
test -f .env || cp .env.example .env
```

Windows PowerShell

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

### 用 Telegram 实测

**只用闲置的测试机器人。** 没有测试机器人时，在 [@BotFather](https://t.me/BotFather) 发送 `/newbot`，依次输入显示名称和以 `bot` 结尾的唯一用户名。将返回的令牌填入本机 `.env` 的 `TELEGRAM_BOT_TOKEN`，记下机器人用户名，稍后用它打开私聊。

同一令牌只运行一个接收更新的实例。启动长轮询会清除该机器人已有的 Webhook。按示例将 `WEBHOOK_URL` 留空即可使用长轮询。若有 `.env.development`，先确认它没有覆盖测试令牌或启用 Webhook。

在第一个终端启动一次性开发容器。若 Docker 连接 Telegram 时频繁超时，可在 `.env` 中启用示例里的 `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=3000`，再重新创建测试容器。

macOS Bash

```bash
docker compose -f docker-compose.yml --profile dev run --rm --build --service-ports telegram-bot-dev
```

Windows PowerShell

```powershell
docker compose -f docker-compose.yml --profile dev run --rm --build --service-ports telegram-bot-dev
```

看到 `Telegram bot is ready` 后，保持容器运行，另开一个终端检查健康状态。

macOS Bash

```bash
curl -fsS http://127.0.0.1:8789/health
```

Windows PowerShell

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8789/health'
```

健康检查返回 `status` 为 `ok` 后，在 Telegram 逐条验证。

1. 私聊发送 `/start`、`/help`，应分别收到欢迎信息和命令列表。再发 `/chatid`、`/info`，两次显示的私聊 ID 应一致。
2. 私聊分别发送 `@telegram` 和 `https://t.me/telegram`，再从 Telegram News 频道转发一条保留来源的帖子。三次应返回同一个频道 ID。实测值为 `-1001005640892`，注意保留负号。
3. 将机器人加入自己的测试群并允许发言。在群里发送 `/chatid`，应收到群 ID，群成员可见。
4. 将机器人设为自己测试频道的管理员并授予发布消息权限。在频道发布纯文本 `/chatid`，机器人会公开发布频道 ID，所有订阅者可见。

测试结束后，在第一个终端按 `Ctrl+C` 退出，Compose 会自动移除本次容器。

### 生产服务

macOS Bash

```bash
docker compose -f docker-compose.yml up -d --build telegram-bot
docker compose -f docker-compose.yml ps telegram-bot
docker compose -f docker-compose.yml logs --tail=50 telegram-bot
```

Windows PowerShell

```powershell
docker compose -f docker-compose.yml up -d --build telegram-bot
docker compose -f docker-compose.yml ps telegram-bot
docker compose -f docker-compose.yml logs --tail=50 telegram-bot
```

默认使用长轮询。服务在本机的健康检查地址为 [http://127.0.0.1:8788/health](http://127.0.0.1:8788/health)。启动期间返回 503，机器人启动后返回 200。健康检查反映本地进程状态，无法证明 Telegram 已经投递消息。

### 开发服务

开发容器挂载本项目的 `src` 和 `tests`，使用 Node.js 直接加载 TypeScript 源码。修改依赖时需重新构建镜像。默认健康检查端口为 8789。

macOS Bash

```bash
docker compose -f docker-compose.yml --profile dev up -d --build telegram-bot-dev
docker compose -f docker-compose.yml --profile dev logs --tail=50 telegram-bot-dev
```

Windows PowerShell

```powershell
docker compose -f docker-compose.yml --profile dev up -d --build telegram-bot-dev
docker compose -f docker-compose.yml --profile dev logs --tail=50 telegram-bot-dev
```

### 配置

| 环境变量 | 作用 |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | 必填，运行时注入 |
| `PORT` | 容器内 HTTP 端口，默认 3000 |
| `BOT_HOST_PORT`、`BOT_DEV_HOST_PORT` | 本机生产、开发服务映射端口，默认 8788 和 8789，绑定 127.0.0.1 |
| `LOG_LEVEL` | 默认 `info`，另支持 `error`、`warn`、`http`、`debug` |
| `RATE_LIMIT_ENABLED`、`MAX_REQUESTS_PER_MINUTE` | 默认启用，每用户每分钟 10 次。无发送者的频道帖子按频道计数，首次超限后暂停 5 分钟 |
| `WEBHOOK_URL`、`WEBHOOK_SECRET` | 同时设置 HTTPS 回调地址和独立密钥即可启用 Webhook |
| `ENABLE_WEBHOOK` | 可选。设为 `false` 强制长轮询，设为 `true` 时必须提供回调地址和密钥 |

应用优先使用进程环境变量，再读取对应的 `.env.<NODE_ENV>`，最后用 `.env` 补充缺失值。Compose 在运行时注入 `.env` 及对应的 `.env.production` 或 `.env.development`，同名配置以后者为准。建议将端口统一放在 `.env`，以便 Compose 解析端口映射。镜像不包含环境文件。

### Webhook 与日志

Webhook 需要可被 Telegram 访问的 HTTPS 地址，例如 `https://bot.example.com/incoming`。通过反向代理将同路径的 POST 请求转到应用，保留 `X-Telegram-Bot-Api-Secret-Token` 请求头。密钥由 1 到 256 个英文字母、数字、下划线或短横线组成。缺少或填错密钥返回 403。回调路径不能使用 `/health`。端口和回调参数见 [Telegram setWebhook 文档](https://core.telegram.org/bots/api#setwebhook)。

生产服务同时输出控制台日志和 Winston 文件日志。`/app/logs/app.log` 与 `/app/logs/error.log` 保存在 `bot-logs` 数据卷，每个文件达到 5 MiB 后轮转，各保留最多 5 份。日志中可能包含用户 ID、聊天 ID 和用户名，分享前请检查。

## 构建与测试

以下检查使用一次性开发容器，模拟 Telegram 网络请求。无需真实令牌。Jest 对语句、分支、函数及行覆盖率分别设置了 80% 的最低门槛。

macOS Bash

```bash
docker compose -f docker-compose.yml --profile dev build telegram-bot-dev
docker compose -f docker-compose.yml --profile dev run --rm -T --no-deps -e NODE_ENV=test telegram-bot-dev sh -c 'npm run typecheck && npm run lint && npm run build:clean && npm run test:ci -- --maxWorkers=2'
```

Windows PowerShell

```powershell
docker compose -f docker-compose.yml --profile dev build telegram-bot-dev
docker compose -f docker-compose.yml --profile dev run --rm -T --no-deps -e NODE_ENV=test telegram-bot-dev sh -c 'npm run typecheck && npm run lint && npm run build:clean && npm run test:ci -- --maxWorkers=2'
```

可用 `npm run test:unit` 和 `npm run test:integration` 分别运行两组测试。其他进程管理方式见 [PM2 指南](docs/PM2_GUIDE.md)。
