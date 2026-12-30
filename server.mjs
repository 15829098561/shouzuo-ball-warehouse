import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');

// 轻量读取 .env，无需额外依赖；未创建时使用系统环境变量。
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^image\//.test(file.mimetype)) cb(null, true);
    else cb(new Error('只支持图片文件'));
  }
});

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (!allowedOrigins.length || allowedOrigins.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(express.static(publicDir, { maxAge: '1h', index: 'index.html' }));

const SYSTEM_PROMPT = `你是手作球订单截图结构化识别助手。只根据图片可见内容识别，不要编造。
请输出严格 JSON，不要 Markdown 代码块，不要解释。字段如下：
{
  "shop": "店铺名，没有则空字符串",
  "currency": "CNY",
  "total": 数字或null,
  "items": [
    {
      "name": "球名/商品名",
      "quantity": 数字,
      "price": 数字或null,
      "spec": "规格、尺寸、颜色、款式、备注等，没有则空字符串",
      "status": "未拆封/已拆封/已拆封但保存良好/未知",
      "raw": "该商品在截图中的原始文字"
    }
  ],
  "notes": "订单中与商品有关的备注，没有则空字符串",
  "confidence": 0到1之间的数字
}
注意：
1. 合集标题、包邮、拍下须知、客服话术、按钮文字不要当成商品。
2. 若一行是多个球或多个规格，尽量拆成多个 items；无法确定数量时不要猜。
3. 价格只提取商品单价、小计或总价中明确出现的数字，并在 spec/raw 中保留原文。
4. 若图片不是订单或无法识别，返回 {"shop":"","total":null,"items":[],"notes":"","confidence":0,"error":"原因"}。`;

function extractJson(text) {
  if (!text) throw new Error('模型没有返回内容');
  let clean = String(text).trim();
  const fence = clean.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) clean = fence[1].trim();
  const start = clean.indexOf('{');
  const end = clean.lastIndexOf('}');
  if (start >= 0 && end > start) clean = clean.slice(start, end + 1);
  return JSON.parse(clean);
}

function getModels() {
  const primary = process.env.ARK_MODEL || 'doubao-seed-2-1-turbo-260628';
  const fallback = process.env.ARK_FALLBACK_MODEL || 'doubao-seed-2-1-lite-260915';
  return [...new Set([primary, fallback].filter(Boolean))];
}

function shouldTryFallback(status, bodyText) {
  const text = String(bodyText || '').toLowerCase();
  const retryableStatus = [408, 409, 429, 500, 502, 503, 504].includes(status);
  const quotaOrAccess = [
    'quota',
    'rate limit',
    'too many requests',
    'modelnotopen',
    'does not have access',
    'model or endpoint does not exist',
    'endpoint',
    'permission',
    'billing',
    'insufficient balance'
  ].some(keyword => text.includes(keyword));
  return retryableStatus || quotaOrAccess;
}

async function callArk(apiKey, model, dataUrl) {
  const arkRes = await fetch('https://ark.cn-beijing.volces.com/api/v3/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.05,
      max_tokens: 4000,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: '请识别这张手作球订单截图，并只返回结构化 JSON。' },
            { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } }
          ]
        }
      ]
    })
  });

  const raw = await arkRes.text();
  if (!arkRes.ok) {
    const error = new Error(raw.slice(0, 1200) || `火山方舟返回 ${arkRes.status}`);
    error.status = arkRes.status;
    error.body = raw;
    error.retryable = shouldTryFallback(arkRes.status, raw);
    throw error;
  }

  const arkJson = JSON.parse(raw);
  const content = arkJson?.choices?.[0]?.message?.content || '';
  const parsed = extractJson(content);
  return { parsed, content, usage: arkJson.usage || null };
}

app.post('/api/recognize', upload.single('image'), async (req, res) => {
  try {
    const apiKey = process.env.ARK_API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        ok: false,
        code: 'NO_KEY',
        message: '服务器尚未配置 ARK_API_KEY'
      });
    }
    if (!req.file) return res.status(400).json({ ok: false, message: '请上传图片' });

    const models = getModels();
    const mime = req.file.mimetype || 'image/jpeg';
    const dataUrl = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
    const attempts = [];
    let lastError = null;

    for (const model of models) {
      try {
        const result = await callArk(apiKey, model, dataUrl);
        return res.json({
          ok: true,
          model,
          usedFallback: model !== models[0],
          data: result.parsed,
          rawText: result.content,
          usage: result.usage
        });
      } catch (err) {
        lastError = err;
        attempts.push({
          model,
          status: err.status || null,
          message: err.message
        });
        console.error(`[recognize] ${model} 失败：`, err.message);
        if (!err.retryable) break;
      }
    }

    return res.status(502).json({
      ok: false,
      code: 'ARK_HTTP_ERROR',
      message: lastError?.message || '所有模型均识别失败',
      attempts
    });
  } catch (err) {
    console.error('[recognize]', err);
    return res.status(500).json({
      ok: false,
      code: 'PARSE_OR_SERVER_ERROR',
      message: err?.message || '识别服务异常'
    });
  }
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    keyConfigured: Boolean(process.env.ARK_API_KEY),
    models: getModels(),
    primaryModel: getModels()[0],
    fallbackModel: getModels()[1] || null
  });
});

const port = Number(process.env.PORT || 8787);
app.listen(port, '0.0.0.0', () => {
  console.log(`手作球小仓库 PWA 已启动：http://localhost:${port}`);
  console.log(`豆包 Key：${process.env.ARK_API_KEY ? '已配置' : '未配置'}`);
});
