#!/usr/bin/env node
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {Bot} from 'grammy';
import {connectTelegram} from './telegram.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const token = process.env.TELEGRAM_BOT_TOKEN;
const userId = Number(process.env.TELEGRAM_USER_ID);
if (!token || !Number.isSafeInteger(userId) || userId <= 0) {
  throw new Error('Set TELEGRAM_BOT_TOKEN and a positive numeric TELEGRAM_USER_ID in .env or the environment.');
}
const agentDir = resolve(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.meanwhile'));
process.env.PI_CODING_AGENT_DIR = agentDir;
const {openTelegramSession} = await import('./telegram-session.js');
const bot = new Bot(token);
try {
  await bot.init();
} catch {
  throw new Error('Could not connect to Telegram. Check the bot token and network.');
}
const session = await openTelegramSession(process.cwd(), agentDir,
  join(agentDir, 'telegram', String(bot.botInfo.id), String(userId)));
const bridge = connectTelegram(bot, userId, session);
const stop = () => { if (bot.isRunning()) void bot.stop(); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  console.log(`Meanwhile Telegram: @${bot.botInfo.username}; ${session.model?.provider}/${session.model?.id}; reasoning ${session.thinkingLevel}`);
  await bot.start({allowed_updates: ['message'], drop_pending_updates: false});
} catch {
  console.error('Telegram polling stopped unexpectedly. Check the network and ensure only one bot process is running.');
  process.exitCode = 1;
} finally {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  await session.abort();
  await session.extensionRunner.emit({type: 'session_shutdown', reason: 'quit'});
  await bridge.close();
  session.dispose();
}
