# PM2 管理指南

本项目在 Windows 开发机上使用 [Docker Compose](../README.md) 运行。以下内容供已经使用 PM2 管理进程的 Node.js 22 容器参考。PM2 随 npm 开发依赖安装。生产镜像直接运行 Node.js。

## 选择进程

| 环境 | 进程名 | 配置文件 | 启动方式 |
| --- | --- | --- | --- |
| 生产 | `telegram-bot-prod` | `.env.production` | 编译后运行，按进程所在时区每天 03 点重启 |
| 预发布 | `telegram-bot-staging` | `.env.staging` | 编译后运行 |
| 开发 | `telegram-bot-dev` | `.env.development` | 通过 ts-node 加载源码，监听 src 目录 |

每个环境只运行一个实例。多个环境共用一个容器时，需分别配置 `TELEGRAM_BOT_TOKEN` 和 `PORT`。应用读取进程环境变量、环境专用文件和公共 `.env` 文件。密钥和日志留在运行环境。

## 生产进程

在包含源码和 npm 锁文件的容器内准备配置。将令牌写入 `.env.production` 后再启动。

macOS Bash

```bash
test -f .env.production || cp .env.example .env.production
npm ci
```

Windows PowerShell

```powershell
if (-not (Test-Path -LiteralPath .env.production)) { Copy-Item -LiteralPath .env.example -Destination .env.production }
npm ci
```

启动并检查进程和 HTTP 健康状态。

macOS Bash

```bash
npm run pm2:start
npm run pm2:status
npm run pm2:health
```

Windows PowerShell

```powershell
npm run pm2:start
npm run pm2:status
npm run pm2:health
```

更新代码后，部署命令会执行测试、编译并启动或重启指定进程。

macOS Bash

```bash
npm run pm2:deploy
```

Windows PowerShell

```powershell
npm run pm2:deploy
```

## 其他管理命令

按需选择其中一项。生产环境的应用日志写入 `logs/app.log` 和 `logs/error.log`，PM2 同时记录进程输出。

macOS Bash

```bash
npm run pm2:logs
npm run pm2:monitor
npm run pm2:restart
npm run pm2:reload
npm run pm2:stop
```

Windows PowerShell

```powershell
npm run pm2:logs
npm run pm2:monitor
npm run pm2:restart
npm run pm2:reload
npm run pm2:stop
```

## 开发与预发布

在对应环境中按需选择启动或部署命令。运行命令前请核对该环境的令牌和端口。

macOS Bash

```bash
npm run pm2:start:dev
npm run pm2:deploy:dev
npm run pm2:start:staging
npm run pm2:deploy:staging
```

Windows PowerShell

```powershell
npm run pm2:start:dev
npm run pm2:deploy:dev
npm run pm2:start:staging
npm run pm2:deploy:staging
```
