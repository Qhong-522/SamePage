#!/usr/bin/env node
import http from 'node:http';
import { execFile } from 'node:child_process';
import { createCodexRequestHandler, resolveCodexBinary } from './codex-handler.mjs';

function parseArgs(argv) {
  const args = {
    port: Number(process.env.PORT || process.env.SAMEPAGE_AI_PORT || 4177),
    codexBin: process.env.CODEX_BIN || '',
    token: process.env.SAMEPAGE_AI_TOKEN || '',
    allowedOrigins: (process.env.ALLOW_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if ((flag === '--port' || flag === '-p') && argv[i + 1]) {
      args.port = Number(argv[++i]) || 4177;
    } else if (flag === '--codex' && argv[i + 1]) {
      args.codexBin = argv[++i];
    } else if (flag === '--token' && argv[i + 1]) {
      args.token = argv[++i];
    } else if (flag === '--allow-origin' && argv[i + 1]) {
      args.allowedOrigins.push(argv[++i]);
    } else if (flag === '--help' || flag === '-h') {
      console.log(`
同页 SamePage — 本地 Codex AI 阅读助手桥接服务

用法:
  node server/codex-bridge.mjs [选项]

选项:
  -p, --port <端口>            监听端口（仅绑定 127.0.0.1，默认 4177）
  --codex <路径>               指定 codex 可执行文件路径（默认自动查找）
  --allow-origin <Origin>      允许跨域访问的站点（如 https://<user>.github.io，可重复）
  --token <密钥>               可选：要求前端在设置中填写相同访问令牌
`);
      process.exit(0);
    }
  }
  return args;
}

const config = parseArgs(process.argv.slice(2));
const codexBin = resolveCodexBinary(config.codexBin);
const handler = createCodexRequestHandler({
  codexBin,
  allowedOrigins: config.allowedOrigins,
  token: config.token,
});

const server = http.createServer((req, res) => {
  void handler(req, res);
});

server.listen(config.port, '127.0.0.1', () => {
  console.log(`\n[SamePage Codex Bridge] 已启动：http://127.0.0.1:${config.port}`);
  console.log(`[SamePage Codex Bridge] 模式：只读沙箱 (read-only) · 隔离临时工作目录 · 临时无痕会话`);
  if (config.allowedOrigins.length > 0) {
    console.log(`[SamePage Codex Bridge] 额外放行来源：${config.allowedOrigins.join(', ')}`);
  } else {
    console.log('[SamePage Codex Bridge] 允许来源：仅本机 localhost / 127.0.0.1（搭配 GitHub Pages 可加 --allow-origin https://<你的用户名>.github.io）');
  }
  if (config.token) {
    console.log('[SamePage Codex Bridge] 访问令牌校验：已开启');
  }

  execFile(codexBin, ['--version'], { timeout: 4000 }, (err, stdout) => {
    if (err) {
      console.warn(`[SamePage Codex Bridge] 警告：未检测到可用 codex (${codexBin})，请使用 --codex 指定路径或检查 PATH。\n`);
    } else {
      console.log(`[SamePage Codex Bridge] 已检测到：${stdout.trim()} (${codexBin})\n`);
    }
  });
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
