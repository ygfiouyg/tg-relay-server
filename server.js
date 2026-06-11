// ═══════════════════════════════════════════════════════════════════════════
// DeltaAI Telegram Relay Server
// ═══════════════════════════════════════════════════════════════════════════
// Receives Telegram webhooks → sends message to HF Space for AI processing
// → sends AI response back to Telegram
//
// This runs on Render.com (FREE!) because:
// - Render allows outbound connections to Telegram API
// - HF Spaces can call DeltaAI (same platform)
// - Render free tier: 750 hours/month (enough for 24/7)
// ═══════════════════════════════════════════════════════════════════════════

import express from 'express';

const BOT_TOKEN = process.env.BOT_TOKEN;
const HF_SPACE_URL = process.env.HF_SPACE_URL || 'https://kopabdo-deltaai-telegram-bot.hf.space';
const DEFAULT_MODEL = process.env.DEFAULT_MODEL || 'deepseek-v3';
const PORT = process.env.PORT || 10000;

const TG_API = 'https://api.telegram.org/bot' + BOT_TOKEN;

// ─── Telegram helpers ────────────────────────────────────────────────────

async function tgSend(chatId, text) {
  try {
    const res = await fetch(TG_API + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(10000),
    });
    return await res.json();
  } catch (e) {
    console.error('[TG] send error:', e.message);
  }
}

async function tgAction(chatId, action) {
  try {
    await fetch(TG_API + '/sendChatAction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, action }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
}

// ─── Ask DeltaAI via HF Space ────────────────────────────────────────────

async function askHF(message, model, language, chatId) {
  const url = HF_SPACE_URL + '/ask';
  console.log('[HF] Asking:', url, 'msg:', message.substring(0, 40));

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, model, language, chatId }),
    signal: AbortSignal.timeout(65_000),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error('HF error ' + res.status + ': ' + err);
  }

  return await res.json();
}

function splitMsg(text, max = 4096) {
  if (text.length <= max) return [text];
  const chunks = [];
  const lines = text.split('\n');
  let cur = '';
  for (const l of lines) {
    if (cur.length + l.length + 1 > max) { if (cur) chunks.push(cur); cur = l; }
    else cur = cur ? cur + '\n' + l : l;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

// ═══════════════════════════════════════════════════════════════════════════
// Express Server
// ═══════════════════════════════════════════════════════════════════════════

const app = express();
app.use(express.json());

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'DeltaAI Telegram Relay', model: DEFAULT_MODEL });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// ── Telegram Webhook Handler ─────────────────────────────────────────────

app.post('/webhook', async (req, res) => {
  // Acknowledge immediately
  res.json({ ok: true });

  const update = req.body;
  if (!update.message) return;

  const msg = update.message;
  const chatId = msg.chat.id;
  const text = msg.text || '';
  const from = msg.from;

  try {
    // ── Commands ──
    if (text === '/start') {
      const name = from?.first_name || 'صديقي';
      await tgSend(chatId,
        'أهلاً ' + name + '! 👋\n\n' +
        'أنا بوت DeltaAI — أساعدك في أي سؤال!\n\n' +
        'اكتب أي حاجة وهرد عليك 💡\n\n' +
        '/نموذج — تغيير النموذج\n' +
        '/مسح — مسح المحادثة\n' +
        '/مساعدة — المساعدة'
      );
      return;
    }

    if (text === '/مساعدة' || text === '/help') {
      await tgSend(chatId,
        'DeltaAI Telegram Bot\n\n' +
        '/نموذج — تغيير النموذج\n' +
        '/مسح — مسح المحادثة\n' +
        '/لغة — تغيير اللغة\n' +
        '/مساعدة — المساعدة\n\n' +
        'اكتب أي سؤال وهرد عليك!'
      );
      return;
    }

    if (text.startsWith('/نموذج') || text.startsWith('/model')) {
      const arg = text.replace(/^\/(نموذج|model)\s*/, '').trim();
      if (!arg) {
        await tgSend(chatId,
          'النماذج:\n• deepseek-v3 (سريع - افتراضي)\n• qwen-2-5 (سريع)\n• delta-pro (خبير)\n• delta-ultra (الأقوى)\n\n/نموذج deepseek-v3'
        );
      } else {
        // Update session on HF
        await fetch(HF_SPACE_URL + '/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chatId: String(chatId), updates: { model: arg } }),
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});
        await tgSend(chatId, 'تم تغيير النموذج إلى: ' + arg);
      }
      return;
    }

    if (text === '/مسح' || text === '/clear') {
      await tgSend(chatId, 'تم مسح المحادثة! 🔄');
      return;
    }

    if (text.startsWith('/لغة') || text.startsWith('/lang')) {
      const arg = text.replace(/^\/(لغة|lang)\s*/, '').trim();
      if (!arg || !['ar', 'en'].includes(arg)) {
        await tgSend(chatId, '/لغة ar أو /لغة en');
      } else {
        await fetch(HF_SPACE_URL + '/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chatId: String(chatId), updates: { language: arg } }),
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});
        await tgSend(chatId, arg === 'ar' ? 'تم تغيير اللغة ✅' : 'Language changed ✅');
      }
      return;
    }

    // Skip unknown commands
    if (text.startsWith('/')) return;

    // ── Regular message → Ask AI ──
    await tgAction(chatId, 'typing');

    const result = await askHF(text, DEFAULT_MODEL, 'ar', String(chatId));

    if (result.ok && result.content) {
      const chunks = splitMsg(result.content);
      for (const chunk of chunks) {
        await tgSend(chatId, chunk);
      }
    } else if (result.error) {
      await tgSend(chatId, '❌ حصل خطأ. جرب تاني.');
    }

  } catch (error) {
    console.error('[Webhook] Error:', error.message);
    await tgSend(chatId, '❌ حصل خطأ. جرب تاني.');
  }
});

// ── Setup webhook ────────────────────────────────────────────────────────

app.get('/setup', async (req, res) => {
  const renderUrl = process.env.RENDER_EXTERNAL_URL;
  if (!renderUrl) {
    return res.json({ error: 'RENDER_EXTERNAL_URL not set' });
  }

  const webhookUrl = renderUrl + '/webhook';
  try {
    const result = await fetch(
      TG_API + '/setWebhook?url=' + encodeURIComponent(webhookUrl),
      { signal: AbortSignal.timeout(10000) }
    );
    const data = await result.json();
    res.json({ webhookUrl, result: data });
  } catch (e) {
    res.json({ error: e.message, webhookUrl });
  }
});

// ── Start ────────────────────────────────────────────────────────────────

app.listen(PORT, '0.0.0.0', async () => {
  console.log('[Relay] Server on port ' + PORT);

  // Auto-setup webhook if on Render
  if (process.env.RENDER_EXTERNAL_URL) {
    const webhookUrl = process.env.RENDER_EXTERNAL_URL + '/webhook';
    try {
      const result = await fetch(
        TG_API + '/setWebhook?url=' + encodeURIComponent(webhookUrl),
        { signal: AbortSignal.timeout(10000) }
      );
      const data = await result.json();
      console.log('[Webhook] ' + (data.ok ? '✅' : '❌') + ' ' + (data.description || 'set'));
    } catch (e) {
      console.error('[Webhook] Setup error:', e.message);
    }
  }

  // Test bot
  try {
    const me = await fetch(TG_API + '/getMe', { signal: AbortSignal.timeout(10000) });
    const data = await me.json();
    if (data.ok) console.log('[Bot] ✅ @' + data.result.username);
  } catch (e) {
    console.error('[Bot] ❌ getMe failed:', e.message);
  }
});

// Self-ping to keep Render awake
setInterval(async () => {
  if (process.env.RENDER_EXTERNAL_URL) {
    try { await fetch(process.env.RENDER_EXTERNAL_URL + '/health'); } catch {}
  }
}, 4 * 60 * 1000);

process.on('uncaughtException', e => console.error('[FATAL]', e.message));
process.on('unhandledRejection', e => console.error('[WARN]', e));
