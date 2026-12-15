import { basicSetup, EditorView } from 'codemirror';
import { html } from '@codemirror/lang-html';
import { oneDark } from '@codemirror/theme-one-dark';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/build/pdf.mjs';

GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';

const byId = (id) => document.getElementById(id);
const live = byId('live');
const url = byId('url');
const status = byId('status');
const baselineStatus = byId('baseline-status');
const saveButton = byId('save-baseline');
const errorBox = byId('error');
const viewport = byId('viewport');
const canvas = byId('page');
const pageFrame = byId('page-frame');
const modeTabs = { html: byId('html-tab'), url: byId('url-tab') };
let mode = 'html';
let pageNumber = 1;
let zoom = null;
let fitScale = 1;
let view = 'current';
let revision = 0;
let paintRevision = 0;
let redrawTimer;
let pending;
let current;
let previous;
let pinned;
let savingBaseline;
let baselineRevision = 0;
let sample;

function draft(value) {
  try {
    if (value === undefined) return sessionStorage.getItem('a4-html');
    sessionStorage.setItem('a4-html', value);
  } catch { /* The editor still works when browser storage is unavailable. */ }
  return null;
}

const savedDraft = draft();
const editor = new EditorView({
  doc: savedDraft ?? '',
  parent: byId('editor'),
  extensions: [
    basicSetup,
    html(),
    oneDark,
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': 'HTML 原始碼', spellcheck: 'false' }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        draft(update.state.doc.toString());
        if (mode === 'html') sourceChanged();
      }
    }),
  ],
});

function baseline() { return pinned ?? previous; }

function pages() {
  return Math.max(current?.pdf.numPages ?? 0, view === 'overlay' ? baseline()?.pdf.numPages ?? 0 : 0);
}

function updateControls() {
  const ready = Boolean(current);
  const total = pages();
  pageNumber = Math.min(pageNumber, total || 1);
  byId('download').disabled = !ready;
  byId('pin').disabled = !ready || Boolean(savingBaseline);
  saveButton.disabled = !ready || Boolean(savingBaseline);
  saveButton.textContent = savingBaseline ? '儲存中…' : '儲存基準';
  byId('pin').textContent = pinned ? '解除固定' : '固定基準';
  byId('pin').setAttribute('aria-pressed', Boolean(pinned));
  byId('view-overlay').disabled = !ready || !baseline();
  byId('view-current').setAttribute('aria-pressed', view === 'current');
  byId('view-overlay').setAttribute('aria-pressed', view === 'overlay');
  byId('legend').hidden = view !== 'overlay';
  byId('legend').querySelector('.removed').textContent = pinned ? '基準版' : '上一版';
  byId('previous-page').disabled = pageNumber <= 1;
  byId('next-page').disabled = pageNumber >= total;
  byId('page-number').textContent = total ? `${pageNumber} / ${total}` : '— / —';
  byId('zoom-in').disabled = !ready || (zoom ?? fitScale) >= 2.5;
  byId('zoom-out').disabled = !ready || (zoom ?? fitScale) <= 0.25;
  byId('zoom-fit').disabled = !ready;
  byId('zoom-fit').textContent = zoom === null ? '適合' : `${Math.round(zoom * 100)}%`;
}

function changeMode(next) {
  if (mode === next) return;
  mode = next;
  for (const [name, tab] of Object.entries(modeTabs)) {
    tab.setAttribute('aria-selected', name === mode);
    tab.tabIndex = name === mode ? 0 : -1;
    byId(`${name}-pane`).hidden = name !== mode;
  }
  sourceChanged();
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

function sourceChanged() {
  revision++;
  pending?.abort();
  pending = undefined;
  clearTimeout(redrawTimer);
  redrawTimer = undefined;
  showError('');
  byId('source-info').textContent = mode === 'html' ? `${editor.state.doc.lines} 行` : '僅限本機網址';
  if (live.checked && (mode === 'html' ? editor.state.doc.toString().trim() : url.value.trim())) {
    status.textContent = '等待重繪…';
    redrawTimer = setTimeout(() => {
      redrawTimer = undefined;
      void refresh();
    }, 650);
  } else {
    status.textContent = current ? '來源已變更，可重新繪製。' : '加入來源後即可預覽。';
    if (!current) byId('empty').textContent = '請貼上 HTML，或輸入本機網址。';
  }
}

function retire(record) {
  if (record && record !== current && record !== previous && record !== pinned && record !== savingBaseline) {
    void record.task.destroy().catch(() => {});
  }
}

function setPin(record) {
  const discarded = pinned;
  pinned = record;
  retire(discarded);
}

async function loadPdf(response) {
  const blob = await response.blob();
  const task = getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useSystemFonts: true });
  try {
    return { pdf: await task.promise, task, blob, hash: response.headers.get('X-Preview-Hash') };
  } catch (error) {
    await task.destroy().catch(() => {});
    throw error;
  }
}

async function restoreBaseline() {
  const revision = baselineRevision;
  try {
    const response = await fetch('/api/baseline');
    if (response.status === 404) return;
    if (!response.ok) throw new Error((await response.json()).error);
    const record = await loadPdf(response);
    if (revision !== baselineRevision) {
      retire(record);
      return;
    }
    setPin(record);
    baselineStatus.textContent = '已載入專案基準';
    void paint();
  } catch (error) {
    if (revision === baselineRevision) baselineStatus.textContent = `無法載入基準。${error.message}`;
  }
}

async function saveBaseline() {
  if (!current || savingBaseline) return;
  baselineRevision++;
  const record = current;
  savingBaseline = record;
  baselineStatus.textContent = '';
  updateControls();
  try {
    const response = await fetch('/api/baseline', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: record.blob,
    });
    if (!response.ok) throw new Error((await response.json()).error);
    setPin(record);
    baselineStatus.textContent = '已儲存至 .a4diff/baseline.pdf';
    void paint();
  } catch (error) {
    baselineStatus.textContent = `無法儲存基準。${error.message}`;
  } finally {
    savingBaseline = undefined;
    retire(record);
    updateControls();
  }
}

async function refresh(quiet = false) {
  clearTimeout(redrawTimer);
  redrawTimer = undefined;
  const source = mode === 'html' ? editor.state.doc.toString() : url.value.trim();
  if (!source.trim()) {
    sourceChanged();
    return;
  }
  const requestMode = mode;
  const cycle = ++revision;
  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  if (!quiet || !current) status.textContent = 'Chromium 正在產生 PDF…';
  try {
    const response = await fetch('/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: requestMode, source }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error((await response.json()).error);
    const hash = response.headers.get('X-Preview-Hash');
    if (hash && hash === current?.hash) {
      await response.body?.cancel();
      if (cycle === revision) {
        showError('');
        status.textContent = `A4 PDF · ${current.pdf.numPages} 頁 · 內容相同`;
      }
      return;
    }
    const record = await loadPdf(response);
    if (cycle !== revision) {
      retire(record);
      return;
    }
    const discarded = previous;
    previous = current;
    current = record;
    retire(discarded);
    showError('');
    status.textContent = `A4 PDF · ${record.pdf.numPages} 頁 · 已更新`;
    await paint();
  } catch (error) {
    if (cycle !== revision || controller.signal.aborted) return;
    showError(error.message);
    status.textContent = current ? '重繪失敗，畫面保留最近一次成功的預覽。' : '尚無可預覽的 PDF。';
    if (!current) byId('empty').textContent = '修正來源後，再重新繪製。';
  } finally {
    if (pending === controller) pending = undefined;
  }
}

async function paintPdf(page, width, height, scale) {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d', { alpha: false, willReadFrequently: view === 'overlay' });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  if (page) {
    await page.render({ canvasContext: context, viewport: page.getViewport({ scale }), background: '#fff' }).promise;
  }
  return surface;
}

function blend(latest, earlier) {
  const width = latest.width;
  const height = latest.height;
  const context = latest.getContext('2d');
  const image = context.getImageData(0, 0, width, height);
  const next = image.data;
  const prior = earlier.getContext('2d').getImageData(0, 0, width, height).data;
  for (let i = 0; i < next.length; i += 4) {
    const difference = Math.max(
      Math.abs(next[i] - prior[i]), Math.abs(next[i + 1] - prior[i + 1]), Math.abs(next[i + 2] - prior[i + 2]),
    );
    if (difference < 17) continue;
    const nextLuma = next[i] * 0.2126 + next[i + 1] * 0.7152 + next[i + 2] * 0.0722;
    const oldLuma = prior[i] * 0.2126 + prior[i + 1] * 0.7152 + prior[i + 2] * 0.0722;
    const color = nextLuma <= oldLuma + 7 ? [20, 75, 205] : [177, 50, 29];
    const strength = Math.min(0.98, 0.24 + difference / 285);
    for (let channel = 0; channel < 3; channel++) {
      next[i + channel] = 255 - (255 - color[channel]) * strength;
    }
  }
  context.putImageData(image, 0, 0);
  return latest;
}

async function paint() {
  if (!baseline()) view = 'current';
  updateControls();
  if (!current) return;
  const cycle = ++paintRevision;
  const number = pageNumber;
  const comparing = view === 'overlay';
  const before = comparing ? baseline() : null;
  const latest = current;
  const getPage = (record) => number <= (record?.pdf.numPages ?? 0) ? record.pdf.getPage(number) : null;
  try {
    const [page, oldPage] = await Promise.all([getPage(latest), getPage(before)]);
    if (cycle !== paintRevision) return;
    const dimension = (page ?? oldPage).getViewport({ scale: 1 });
    const padding = getComputedStyle(viewport);
    const availableWidth = viewport.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
    const availableHeight = viewport.clientHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom);
    const unit = 96 / 72;
    fitScale = Math.max(0.22, Math.min(1.3, availableWidth / (dimension.width * unit), availableHeight / (dimension.height * unit)));
    const scale = (zoom ?? fitScale) * unit;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.ceil(dimension.width * scale * ratio);
    const height = Math.ceil(dimension.height * scale * ratio);
    const [sheet, oldSheet] = await Promise.all([
      paintPdf(page, width, height, scale * ratio),
      comparing ? paintPdf(oldPage, width, height, scale * ratio) : null,
    ]);
    if (cycle !== paintRevision) return;
    const output = oldSheet ? blend(sheet, oldSheet) : sheet;
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width / ratio}px`;
    canvas.style.height = `${height / ratio}px`;
    canvas.setAttribute('aria-label', `第 ${number} 頁${comparing ? '，版本疊圖' : ''}`);
    canvas.getContext('2d').drawImage(output, 0, 0);
    pageFrame.hidden = false;
    byId('empty').hidden = true;
    updateControls();
  } catch (error) {
    if (cycle === paintRevision) showError(`無法顯示這一頁。${error.message}`);
  }
}

function navigate(offset) {
  const target = pageNumber + offset;
  if (target < 1 || target > pages()) return;
  pageNumber = target;
  viewport.scrollTo(0, 0);
  void paint();
}

async function loadSample() {
  try {
    const initialRevision = revision;
    sample ??= fetch('/sample.html').then((response) => {
      if (!response.ok) throw new Error('範例無法載入。');
      return response.text();
    }).catch((error) => {
      sample = undefined;
      throw error;
    });
    const source = await sample;
    if (initialRevision !== revision) return;
    changeMode('html');
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: source } });
    void refresh();
  } catch (error) {
    showError(error.message);
  }
}

for (const [name, tab] of Object.entries(modeTabs)) {
  tab.addEventListener('click', () => changeMode(name));
}
byId('source-tabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 'html' : event.key === 'End' ? 'url' : mode === 'html' ? 'url' : 'html';
  changeMode(next);
  modeTabs[next].focus();
});
live.addEventListener('change', sourceChanged);
url.addEventListener('input', sourceChanged);
url.addEventListener('keydown', (event) => { if (event.key === 'Enter') void refresh(); });
byId('sample').addEventListener('click', () => void loadSample());
byId('redraw').addEventListener('click', () => void refresh());
byId('view-current').addEventListener('click', () => { view = 'current'; void paint(); });
byId('view-overlay').addEventListener('click', () => { view = 'overlay'; void paint(); });
saveButton.addEventListener('click', () => void saveBaseline());
byId('pin').addEventListener('click', () => {
  baselineRevision++;
  setPin(pinned ? null : current);
  void paint();
  status.textContent = pinned ? '已固定目前版本，後續重繪將與此版本比較。' : '已解除固定，疊圖會使用上一次成功的版本。';
});
byId('previous-page').addEventListener('click', () => navigate(-1));
byId('next-page').addEventListener('click', () => navigate(1));
byId('viewport').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  navigate(event.key === 'ArrowLeft' ? -1 : 1);
});
byId('zoom-out').addEventListener('click', () => { zoom = Math.max(0.25, (zoom ?? fitScale) / 1.22); void paint(); });
byId('zoom-in').addEventListener('click', () => { zoom = Math.min(2.5, (zoom ?? fitScale) * 1.22); void paint(); });
byId('zoom-fit').addEventListener('click', () => { zoom = null; viewport.scrollTo(0, 0); void paint(); });
byId('download').addEventListener('click', () => {
  if (!current) return;
  const href = URL.createObjectURL(current.blob);
  const link = Object.assign(document.createElement('a'), { href, download: 'print-a4.pdf' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1_000);
});

new ResizeObserver(() => { if (zoom === null) void paint(); }).observe(viewport);
setInterval(() => {
  if (mode === 'url' && live.checked && !document.hidden && !pending && !redrawTimer &&
      current && errorBox.hidden && url.value.trim()) void refresh(true);
}, 4_000);

sourceChanged();
void restoreBaseline();
if (savedDraft === null) void loadSample();
