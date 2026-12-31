# Telegram Chat ID Bot

用 Telegram 机器人查询私聊、群组、超级群组和频道的数字 ID。配置消息推送时，复制完整 ID，保留开头的负号。负责推送的机器人还需要在目标聊天中具备发送权限。

机器人已运行时，在私聊里发送 `/chatid` 查询当前聊天，或发送 `@telegram` 查询 Telegram News 频道。首次部署请从 [Docker Compose 配置](#通过-docker-compose-运行) 开始。运行[自动化测试](#构建与测试)无需 Telegram 令牌。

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

启动 Docker，在项目根目录执行以下命令。容器包含 Node.js 22，并按 npm 锁文件安装 TypeScript 和 Telegraf 等依赖。已有的 `.env` 会保留。

macOS Bash

```bash
test -f .env || cp .env.example .env
```

Windows PowerShell

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

在 [@BotFather](https://t.me/BotFather) 发送 `/newbot`，按提示输入显示名称和以 `bot` 结尾的唯一用户名。已有闲置机器人可跳过创建。记下机器人用户名，用编辑器将令牌填入本机 `.env` 的 `TELEGRAM_BOT_TOKEN`。请勿将令牌写入 `.env.example`、提交到 Git 或贴到公开日志中。

**同一令牌只选一种运行方式。** 切换前先停止原实例。一次性实测和常驻开发还会占用同一个本机端口。

| 运行方式 | 适用场景 | 默认健康检查地址 |
| --- | --- | --- |
| [用 Telegram 实测](#用-telegram-实测) | 首次验证，在前台观察收发结果 | [8789/health](http://127.0.0.1:8789/health) |
| [开发服务](#开发服务) | 后台运行，修改源码后自动重载 | [8789/health](http://127.0.0.1:8789/health) |
| [生产服务](#生产服务) | 后台运行构建好的应用 | [8788/health](http://127.0.0.1:8788/health) |

### 用 Telegram 实测

实测使用长轮询。按示例将 `WEBHOOK_URL` 留空，`ENABLE_WEBHOOK` 留空或设为 `false`。若有 `.env.development`，确认它没有覆盖测试令牌或启用 Webhook。**启动长轮询会清除该机器人已有的 Webhook**，请使用闲置机器人。

在第一个终端启动一次性开发容器。若 Docker 连接 Telegram 时频繁超时，可在 `.env` 中启用示例里的 `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=3000`，再重新创建测试容器。

macOS Bash

```bash
docker compose -f docker-compose.yml --profile dev run --rm --build --service-ports telegram-bot-dev
```

Windows PowerShell

```powershell
docker compose -f docker-compose.yml --profile dev run --rm --build --service-ports telegram-bot-dev
```

保持容器运行，另开一个终端检查健康状态。默认日志级别 `info` 下，启动成功会显示 `Telegram bot is ready`。若设置了 `BOT_DEV_HOST_PORT`，请替换下面的 `8789`。

macOS Bash

```bash
curl -fsS http://127.0.0.1:8789/health
```

Windows PowerShell

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8789/health'
```

健康检查结果中 `status` 为 `ok` 表示本地进程已就绪。要验证 Telegram 能否收发消息，用创建时的用户名找到机器人，逐条测试。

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

默认使用长轮询。健康检查在启动期间返回 503，机器人就绪后返回 200。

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

### 停止后台服务

按当前运行方式选择对应的一行。停止生产服务会保留日志卷。

macOS Bash

```bash
docker compose -f docker-compose.yml --profile dev stop telegram-bot-dev  # 开发
docker compose -f docker-compose.yml stop telegram-bot                    # 生产
```

Windows PowerShell

```powershell
docker compose -f docker-compose.yml --profile dev stop telegram-bot-dev  # 开发
docker compose -f docker-compose.yml stop telegram-bot                    # 生产
```

### 配置

| 环境变量 | 作用 |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | 必填，运行时注入 |
| `PORT` | 容器内 HTTP 端口，默认 3000 |
| `BOT_HOST_PORT`、`BOT_DEV_HOST_PORT` | 本机生产、开发服务映射端口，默认 8788 和 8789，绑定 127.0.0.1 |
| `LOG_LEVEL` | 默认 `info`，另支持 `error`、`warn`、`http`、`debug` |
| `RATE_LIMIT_ENABLED`、`MAX_REQUESTS_PER_MINUTE` | 默认启用，每用户每分钟 10 次。无发送者的频道帖子按频道计数，首次超限后暂停 5 分钟 |
| `WEBHOOK_URL`、`WEBHOOK_SECRET` | 使用 Webhook 时必须同时提供 HTTPS 回调地址和独立密钥 |
| `ENABLE_WEBHOOK` | 留空时按 `WEBHOOK_URL` 是否已填写选择 Webhook 或长轮询。设为 `false` 强制长轮询，设为 `true` 强制启用 Webhook，缺少地址或密钥会启动失败 |

应用优先使用进程环境变量，再读取对应的 `.env.<NODE_ENV>`，最后用 `.env` 补充缺失值。Compose 在运行时注入 `.env` 及对应的 `.env.production` 或 `.env.development`，同名配置以后者为准。建议将端口统一放在 `.env`，以便 Compose 解析端口映射。镜像不包含环境文件。

### Webhook 与日志

Webhook 需要可被 Telegram 访问的 HTTPS 地址，例如 `https://bot.example.com/incoming`。通过反向代理将同路径的 POST 请求转到应用，保留 `X-Telegram-Bot-Api-Secret-Token` 请求头。密钥由 1 到 256 个英文字母、数字、下划线或短横线组成。缺少或填错密钥返回 403。回调路径不能使用 `/health`。端口和回调参数见 [Telegram setWebhook 文档](https://core.telegram.org/bots/api#setwebhook)。

生产服务同时输出控制台日志和 Winston 文件日志。`/app/logs/app.log` 与 `/app/logs/error.log` 保存在 `bot-logs` 数据卷，每个文件达到 5 MiB 后轮转，各保留最多 5 份。日志中可能包含用户 ID、聊天 ID 和用户名，分享前请检查。

## 构建与测试

以下检查使用一次性开发容器，清空容器内的机器人令牌并模拟 Telegram 网络请求。保持 `NODE_ENV=test`，以便日志测试读取无颜色标记的 JSON。Jest 对语句、分支、函数及行覆盖率分别设置了 80% 的最低门槛。

macOS Bash

```bash
docker compose -f docker-compose.yml --profile dev build telegram-bot-dev
docker compose -f docker-compose.yml --profile dev run --rm -T --no-deps -e NODE_ENV=test -e TELEGRAM_BOT_TOKEN= telegram-bot-dev sh -c 'npm run typecheck && npm run lint && npm run build:clean && npm run test:ci -- --maxWorkers=2'
```

Windows PowerShell

```powershell
docker compose -f docker-compose.yml --profile dev build telegram-bot-dev
docker compose -f docker-compose.yml --profile dev run --rm -T --no-deps -e NODE_ENV=test -e TELEGRAM_BOT_TOKEN= telegram-bot-dev sh -c 'npm run typecheck && npm run lint && npm run build:clean && npm run test:ci -- --maxWorkers=2'
```

可用 `npm run test:unit` 和 `npm run test:integration` 分别运行两组测试。其他进程管理方式见 [PM2 指南](docs/PM2_GUIDE.md)。
