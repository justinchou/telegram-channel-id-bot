const environments = { prod: "production", staging: "staging", dev: "development" };

module.exports = {
  apps: Object.entries(environments).map(([name, environment]) => ({
    name: "telegram-bot-" + name,
    cwd: __dirname,
    script: name === "dev" ? "src/index.ts" : "dist/index.js",
    interpreter: "node",
    ...(name === "dev" && { node_args: "-r ts-node/register/transpile-only" }),
    env: { NODE_ENV: environment },
    instances: 1,
    exec_mode: "fork",
    watch: name === "dev" ? ["src"] : false,
    autorestart: true,
    max_memory_restart: "500M",
    restart_delay: 5000,
    max_restarts: 10,
    min_uptime: "10s",
    kill_timeout: 12000,
    ...(name === "prod" && { cron_restart: "0 3 * * *" }),
    log_file: name === "prod" ? "logs/pm2-combined.log" : "logs/pm2-" + name + ".log",
    ...(name === "prod" && { out_file: "logs/pm2-out.log", error_file: "logs/pm2-error.log" }),
    merge_logs: true,
  })),
};
