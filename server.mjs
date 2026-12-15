import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { createServer } from 'node:http';
import { delimiter, join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { isBaselinePdf, maxBaselineBytes, readBaseline, writeBaseline } from './baseline.mjs';

const host = '127.0.0.1';
const port = Number(process.env.A4_PORT ?? '4173');
const origin = `http://${host}:${port}`;
const maxBody = 1024 * 1024;
const root = new URL('.', import.meta.url);
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const routes = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
  ['/app.css', ['public/app.css', 'text/css; charset=utf-8']],
  ['/sample.html', ['public/sample.html', 'text/html; charset=utf-8']],
  ['/pdf.worker.mjs', ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'text/javascript; charset=utf-8']],
]);
let browserPromise;
let activeRenders = 0;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function startBrowser() {
  if (process.env.CHROME_PATH) {
    return puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  }
  const candidates = process.platform === 'win32' ? [
    ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .filter(Boolean)
      .flatMap((base) => [
        join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ]),
  ] : process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ] : (process.env.PATH ?? '').split(delimiter).filter(Boolean).flatMap((path) => [
    join(path, 'google-chrome'), join(path, 'chromium'), join(path, 'chromium-browser'),
  ]);

  for (const executablePath of candidates) {
    try {
      await access(executablePath);
    } catch {
      continue;
    }
    return puppeteer.launch({ executablePath, headless: true });
  }
  throw new Error('找不到 Chrome、Edge 或 Chromium。請安裝瀏覽器，或用 CHROME_PATH 指定執行檔。');
}

function browser() {
  if (!browserPromise) {
    browserPromise = startBrowser().then((instance) => {
      instance.once('disconnected', () => { browserPromise = undefined; });
      return instance;
    }).catch((error) => {
      browserPromise = undefined;
      throw error;
    });
  }
  return browserPromise;
}

async function readBody(request, limit, tooLarge) {
  if (Number(request.headers['content-length']) > limit) throw new RequestError(413, tooLarge);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, tooLarge);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJob(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new RequestError(415, '預覽請求的格式不正確。');
  }
  const dataBuffer = await readBody(request, maxBody, 'HTML 原始碼的大小上限為 1 MiB。');
  let data;
  try {
    data = JSON.parse(dataBuffer.toString('utf8'));
  } catch {
    throw new RequestError(400, '預覽請求的格式不正確。');
  }
  if (data?.mode === 'html' && typeof data.source === 'string' && data.source.trim()) return data;
  if (data?.mode === 'url' && typeof data.source === 'string') {
    let url;
    try { url = new URL(data.source); } catch { /* Explain the expected URL below. */ }
    if (url && ['http:', 'https:'].includes(url.protocol) && loopback.has(url.hostname) &&
        !url.username && !url.password && url.origin !== origin) return { mode: 'url', url };
    throw new RequestError(400, '請輸入本機開發網址，例如 http://localhost:5173/invoice。');
  }
  throw new RequestError(400, '請貼上要預覽的 HTML。');
}

async function render(job, response) {
  const context = await (await browser()).createBrowserContext();
  const cancel = () => { if (!response.writableEnded) void context.close().catch(() => {}); };
  response.once('close', cancel);
  try {
    if (response.destroyed) throw new Error('已取消預覽。');
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const pasted = job.mode === 'html';
    if (pasted) await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const target = new URL(request.url());
      const embedded = ['data:', 'about:', 'blob:'].includes(target.protocol);
      const web = ['http:', 'https:'].includes(target.protocol);
      const mainNavigation = request.isNavigationRequest() && request.frame() === page.mainFrame();
      const permitted = pasted ? embedded : embedded || (web && (!mainNavigation || target.origin === job.url.origin));
      void (permitted ? request.continue() : request.abort()).catch(() => {});
    });
    await page.emulateMediaType('print');
    if (pasted) {
      await page.setContent(job.source, { waitUntil: 'load' });
    } else {
      let result;
      try {
        result = await page.goto(job.url.href, { waitUntil: 'networkidle2' });
      } catch {
        throw new RequestError(422, '無法載入這個本機網址。請確認開發伺服器已啟動，再重繪。');
      }
      if (result && result.status() >= 400) {
        throw new RequestError(422, `本機網頁回傳 HTTP ${result.status()}。`);
      }
    }
    return Buffer.from(await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: false,
      margin: { top: '14mm', bottom: '14mm', left: '15mm', right: '15mm' },
      timeout: 10_000,
    }));
  } finally {
    response.off('close', cancel);
    await context.close().catch(() => {});
  }
}

function fingerprint(pdf) {
  // Skia regenerates the PDF timestamps for visually identical page contents.
  const normalized = pdf.toString('latin1').replace(/\/(CreationDate|ModDate)\s*\(D:[^)]*\)/g, '/$1 ()');
  return createHash('sha256').update(normalized, 'latin1').digest('hex');
}

function json(response, status, error) {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify({ error }));
}

function sendPdf(response, pdf) {
  if (response.destroyed) return;
  response.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Length': pdf.length,
    'X-Preview-Hash': fingerprint(pdf),
  });
  response.end(pdf);
}

async function handleBaseline(request, response) {
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  try {
    if (request.method === 'GET') {
      const pdf = await readBaseline();
      if (!pdf) return json(response, 404, '專案裡還沒有已儲存的基準。');
      if (!isBaselinePdf(pdf)) return json(response, 422, '已儲存的基準不是有效的 PDF。');
      return sendPdf(response, pdf);
    }
    if (request.method !== 'PUT') return json(response, 405, '這個請求方式不適用於基準檔。');
    if (request.headers.origin !== origin) return json(response, 403, '請從列印工作台儲存基準。');
    if (request.headers['content-type']?.split(';')[0] !== 'application/pdf') {
      return json(response, 415, '基準必須是 PDF。');
    }
    const pdf = await readBody(request, maxBaselineBytes, '基準 PDF 的大小上限為 32 MiB。');
    if (!isBaselinePdf(pdf)) return json(response, 422, '基準必須是有效的 PDF。');
    await writeBaseline(pdf);
    if (!response.destroyed) response.writeHead(204).end();
  } catch (error) {
    json(response, error.status ?? 500, error.status
      ? error.message
      : '無法讀寫 .a4diff/baseline.pdf。請檢查專案目錄及檔案權限。');
  }
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.headers.host !== `${host}:${port}`) {
    return json(response, 403, '請使用終端機顯示的本機預覽網址。');
  }
  const path = new URL(request.url, origin).pathname;
  if (path === '/api/baseline') return handleBaseline(request, response);
  if (request.method === 'GET' && routes.has(path)) {
    const [file, type] = routes.get(path);
    const stream = createReadStream(new URL(file, root));
    stream.once('open', () => {
      response.setHeader('Content-Type', type);
      stream.pipe(response);
    });
    stream.on('error', () => {
      if (!response.headersSent) json(response, 404, '檔案不存在，請先執行 npm start。');
      else response.destroy();
    });
    return;
  }
  if (request.method !== 'POST' || path !== '/api/preview') return json(response, 404, '找不到這個路徑。');
  if (request.headers.origin !== origin) return json(response, 403, '請從列印工作台送出預覽。');
  if (activeRenders >= 3) return json(response, 429, '預覽正在處理中，請稍後重繪。');
  activeRenders++;
  try {
    const job = await readJob(request);
    const pdf = await render(job, response);
    sendPdf(response, pdf);
  } catch (error) {
    json(response, error.status ?? 500, error.message || 'Chromium 無法產生 PDF。');
  } finally {
    activeRenders--;
  }
});

server.requestTimeout = 30_000;
server.listen(port, host, () => console.log(`A4 列印工作台 ${origin}`));
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `連接埠 ${port} 已被使用。可以設定 A4_PORT 後重試。` : error.message);
  process.exitCode = 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    server.close();
    await (await browserPromise?.catch(() => undefined))?.close().catch(() => {});
  });
}
