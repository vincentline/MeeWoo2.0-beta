/**
 * Avatar 小图标生成 · 页面交互层（纯前端，无本地服务）
 *
 * 拖入素材 → 自动识别类型（文件名 token 优先，无 token 时画面特征兜底）→ 浏览器 Canvas
 * 按图标口径合成 198×198 图标 → 单张下载 / 批量打包 ZIP。
 * 口径、识别、命名、布局全部来自 avatar-icon-core.js（与 zaky-avatar make_icon.py 同源）。
 */
import {
  ICON,
  CATEGORY_ORDER,
  CATEGORY_LABELS,
  FACE_PARTS,
  SMALL_PARTS,
  SPEC_ROWS,
  analyzeAsset,
  parseName,
  suggestOutName,
  normalizeOutName,
  hairPairKey,
  swapRoleCandidates,
  findCounterpartEntry,
  defaultPartFor,
  ratioForPart,
  cleanNum,
  computeLayout
} from './avatar-icon-core.js';

const CONF_LABEL = { high: '高', medium: '中', low: '低' };
const MODEL_URLS = { famale: './assets/models/nv.png', male: './assets/models/nan.png' };
const IMAGE_NAME_RE = /\.(png|jpe?g|webp|bmp)$/i;
const IMAGE_MIME_RE = /^image\//;

const state = {
  items: [],
  seq: 0,
  modelPromises: new Map(),
  downloading: false
};
let el = {};
const bboxCache = new WeakMap();
let analyzeChain = Promise.resolve();

function $(id) {
  return document.getElementById(id);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = null;
function toast(msg, isError) {
  const t = el.toast;
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.className = 'toast';
  }, isError ? 4200 : 2400);
}

// ────────────────────────────── 图片加载 / 像素读取 ──────────────────────────────

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = url;
  });
}

function imgSize(img) {
  if (img && typeof img.naturalWidth === 'number' && img.naturalWidth) {
    return { w: img.naturalWidth, h: img.naturalHeight };
  }
  return { w: (img && img.width) || 0, h: (img && img.height) || 0 };
}

async function loadFileImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return { image: await createImageBitmap(file), url: '' };
    } catch (_e) {
      /* 回退到 <img> 解码 */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return { image: await loadImage(url), url };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function readPixels(img) {
  const { w, h } = imgSize(img);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  c.width = 0;
  c.height = 0;
  return imageData;
}

/** 内容边界（alpha > 0），与 PIL `Image.getbbox()` 同口径（x1/y1 为开区间）。 */
function bboxFromPixels(width, height, data) {
  let x0 = width;
  let y0 = height;
  let x1 = 0;
  let y1 = 0;
  let found = false;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] > 0) {
        if (x < x0) x0 = x;
        if (x + 1 > x1) x1 = x + 1;
        if (y < y0) y0 = y;
        if (y + 1 > y1) y1 = y + 1;
        found = true;
      }
    }
  }
  return found ? { x0, y0, x1, y1 } : null;
}

function alphaBbox(img) {
  if (bboxCache.has(img)) return bboxCache.get(img);
  const { w, h } = imgSize(img);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  c.width = 0;
  c.height = 0;
  const bbox = bboxFromPixels(w, h, data);
  bboxCache.set(img, bbox);
  return bbox;
}

async function fileSha(file) {
  try {
    if (!window.crypto || !window.crypto.subtle) return '';
    const buf = await file.arrayBuffer();
    const hash = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (_e) {
    return '';
  }
}

function getModel(gender) {
  const key = MODEL_URLS[gender] ? gender : 'famale';
  if (!state.modelPromises.has(key)) {
    const p = loadImage(MODEL_URLS[key]).catch((err) => {
      state.modelPromises.delete(key);
      throw err;
    });
    state.modelPromises.set(key, p);
  }
  return state.modelPromises.get(key);
}

// ────────────────────────────── 合成（对照 make_icon.py render_icon） ──────────────────────────────

/**
 * 按图标口径合成 198×198 PNG。
 * @returns {Promise<{blob: Blob, notes: string[]}>}
 */
async function renderIcon(item) {
  const cat = item.category;
  if (!cat) throw new Error('请选择图标类型');
  const notes = [];
  const canvas = document.createElement('canvas');
  canvas.width = ICON;
  canvas.height = ICON;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const fillBg = (rgb) => {
    if (!rgb) return;
    ctx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    ctx.fillRect(0, 0, ICON, ICON);
  };

  if (cat === 'background') {
    ctx.drawImage(item.image, 0, 0, ICON, ICON);
  } else if (cat === 'hair') {
    const other = item.role === 'back' ? 'front' : 'back';
    let backImg = item.role === 'back' ? item.image : null;
    let frontImg = item.role === 'back' ? null : item.image;
    if (item.pair && item.pair.image) {
      if (other === 'back') backImg = item.pair.image;
      else frontImg = item.pair.image;
      notes.push(`已配对${other === 'back' ? '后片' : '前片'}：${item.pair.name}`);
    } else {
      notes.push(
        `未找到另一片发片（网页读不到同目录）：把前后片一起拖入，或在卡片上点「从文件夹查找另一片」；当前按单层合成（${other === 'back' ? '后片' : '前片'}透明）`
      );
    }
    let model = null;
    try {
      model = await getModel(item.gender || 'famale');
    } catch (_e) {
      notes.push(`缺少白模 ${item.gender === 'male' ? 'nan.png' : 'nv.png'}，未叠加白模`);
    }
    const comp = document.createElement('canvas');
    comp.width = 750;
    comp.height = 750;
    const cctx = comp.getContext('2d');
    cctx.imageSmoothingEnabled = true;
    cctx.imageSmoothingQuality = 'high';
    // 后发 → 白模 → 前发（顺序错了后发会盖脸）；非 750×750 的先整张缩到 750（同 _to_750）
    for (const layer of [backImg, model, frontImg]) {
      if (!layer) continue;
      const { w, h } = imgSize(layer);
      if (w === 750 && h === 750) cctx.drawImage(layer, 0, 0);
      else cctx.drawImage(layer, 0, 0, 750, 750);
    }
    const layout = computeLayout('hair', { zoom: item.zoom });
    fillBg(layout.bg);
    ctx.drawImage(comp, layout.drawX, layout.drawY, layout.scaledW, layout.scaledH);
  } else {
    const { w, h } = imgSize(item.image);
    const bbox = alphaBbox(item.image);
    if (!bbox) throw new Error('图片是全透明的，无法生成图标');
    const isSmall = cat === 'face' || cat === 'small';
    const ratio = isSmall ? (cleanNum(item.ratio, 0.05, 1.0) != null ? cleanNum(item.ratio, 0.05, 1.0) : ratioForPart(item.part)) : undefined;
    const layout = computeLayout(cat, { width: w, height: h, bbox, zoom: item.zoom, ratio });
    fillBg(layout.bg);
    ctx.drawImage(item.image, layout.drawX, layout.drawY, layout.scaledW, layout.scaledH);
  }

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png');
  });
  return { blob, notes };
}

// ────────────────────────────── 卡片 DOM ──────────────────────────────

function createCard(item) {
  const card = document.createElement('article');
  card.className = 'card analyzing';
  card.dataset.key = item.key;
  card.innerHTML =
    '<div class="thumb-wrap checker">' +
    '  <img class="thumb" alt="">' +
    '  <div class="thumb-meta">' +
    esc(item.dims || '') +
    '</div>' +
    '  <button class="remove-btn" type="button" title="移除" aria-label="移除这张卡片">×</button>' +
    '</div>' +
    '<div class="card-main">' +
    '  <div class="card-head"><span class="fname">' +
    esc(item.name) +
    '</span></div>' +
    '  <div class="row-detect">' +
    '    <label class="field f-category-wrap"><span>类型</span><select class="f-category"></select></label>' +
    '    <label class="field f-part-wrap" hidden><span>部位</span><select class="f-part"></select></label>' +
    '    <label class="field f-gender-wrap" hidden><span>性别</span><select class="f-gender"><option value="famale">女（nv.png）</option><option value="male">男（nan.png）</option></select></label>' +
    '    <label class="field f-role-wrap" hidden><span>发片</span><select class="f-role"><option value="front">前片</option><option value="back">后片</option></select></label>' +
    '    <label class="field f-tune-wrap" hidden><span class="f-tune-label">微调</span><input class="f-tune" type="number" step="0.01" placeholder="默认"></label>' +
    '  </div>' +
    '  <div class="reasons" hidden></div>' +
    '  <div class="notes"></div>' +
    '  <label class="out-row">' +
    '    <span class="out-tag">文件名</span>' +
    '    <input class="f-name" spellcheck="false" title="图标文件名（.png；默认 btn_ + 原名）">' +
    '  </label>' +
    '  <div class="pair-row" hidden>' +
    '    <button class="link-btn f-pair-pick" type="button">选择另一片发片（可选）</button>' +
    '    <span class="pair-sep">·</span>' +
    '    <button class="link-btn f-pair-folder-pick" type="button">从文件夹查找另一片</button>' +
    '    <span class="pair-sep f-pair-clear-sep" hidden>·</span>' +
    '    <button class="link-btn f-pair-clear" type="button" hidden>取消配对</button>' +
    '    <input class="f-pair-file" type="file" accept="image/png,image/jpeg,image/webp,image/bmp" hidden>' +
    '    <input class="f-pair-folder" type="file" webkitdirectory multiple hidden>' +
    '  </div>' +
    '</div>' +
    '<div class="card-side">' +
    '  <div class="icon-box checker"><div class="icon-empty">—</div><img class="icon-preview" alt="图标预览"></div>' +
    '  <button class="btn btn-primary f-download" type="button">下载图标</button>' +
    '</div>';

  const refs = {
    card,
    thumb: card.querySelector('.thumb'),
    thumbMeta: card.querySelector('.thumb-meta'),
    remove: card.querySelector('.remove-btn'),
    category: card.querySelector('.f-category'),
    partWrap: card.querySelector('.f-part-wrap'),
    part: card.querySelector('.f-part'),
    genderWrap: card.querySelector('.f-gender-wrap'),
    gender: card.querySelector('.f-gender'),
    roleWrap: card.querySelector('.f-role-wrap'),
    role: card.querySelector('.f-role'),
    tuneWrap: card.querySelector('.f-tune-wrap'),
    tuneLabel: card.querySelector('.f-tune-label'),
    tune: card.querySelector('.f-tune'),
    reasons: card.querySelector('.reasons'),
    notes: card.querySelector('.notes'),
    name: card.querySelector('.f-name'),
    pairRow: card.querySelector('.pair-row'),
    pairPick: card.querySelector('.f-pair-pick'),
    pairFile: card.querySelector('.f-pair-file'),
    pairFolderPick: card.querySelector('.f-pair-folder-pick'),
    pairFolder: card.querySelector('.f-pair-folder'),
    pairClear: card.querySelector('.f-pair-clear'),
    pairClearSep: card.querySelector('.f-pair-clear-sep'),
    iconEmpty: card.querySelector('.icon-empty'),
    preview: card.querySelector('.icon-preview'),
    download: card.querySelector('.f-download')
  };
  item.el = refs;
  refs.thumb.src = item.thumbUrl;

  refs.category.innerHTML =
    '<option value="">— 请选择类型 —</option>' +
    CATEGORY_ORDER.map((c) => `<option value="${c}">${esc(CATEGORY_LABELS[c])}</option>`).join('');

  // ── 事件 ──
  refs.category.addEventListener('change', () => {
    item.category = refs.category.value;
    item.part = defaultPartFor(item.category);
    if (item.category === 'hair') {
      if (!item.gender) item.gender = 'famale';
      if (!item.role) item.role = 'front';
    }
    item.zoom = '';
    item.ratio = '';
    item.customName = false;
    item.outName = suggestOutName(item.name, item.category);
    if (tryMergeDuplicate(item) || tryMergeHair(item)) return;
    syncCard(item);
    scheduleRender(item);
  });
  refs.part.addEventListener('change', () => {
    item.part = refs.part.value;
    item.ratio = '';
    syncCard(item);
    scheduleRender(item);
  });
  refs.gender.addEventListener('change', () => {
    item.gender = refs.gender.value;
    item.warnings = (item.warnings || []).filter((w) => !w.includes('未从文件名识别性别'));
    syncCard(item);
    scheduleRender(item);
  });
  refs.role.addEventListener('change', () => {
    item.role = refs.role.value;
    item.customName = false;
    item.outName = suggestOutName(item.name, item.category);
    if (tryMergeHair(item)) return;
    syncCard(item);
    scheduleRender(item);
  });
  refs.tune.addEventListener('change', () => {
    const v = refs.tune.value.trim();
    if (item.category === 'face' || item.category === 'small') item.ratio = v === '' ? '' : v;
    else item.zoom = v === '' ? '' : v;
    syncCard(item);
    scheduleRender(item);
  });
  refs.name.addEventListener('input', () => {
    item.outName = refs.name.value.trim();
    item.customName = true;
  });
  const attachPair = async (f, sourceLabel) => {
    try {
      if (String(f.name || '').toLowerCase() === String(item.name || '').toLowerCase()) {
        toast('选的是同一张图，未配对', true);
        return;
      }
      const chosenRole = parseName(f.name || '').role;
      if (chosenRole && item.role && chosenRole === item.role) {
        toast(`选的是同一片发片（${chosenRole === 'front' ? '前片' : '后片'}），请选另一片`, true);
        return;
      }
      const loaded = await loadFileImage(f);
      if (!state.items.includes(item)) {
        if (loaded.url) URL.revokeObjectURL(loaded.url);
        closeBitmap(loaded.image);
        return;
      }
      const s = imgSize(loaded.image);
      if (item.pair && item.pair.url) URL.revokeObjectURL(item.pair.url);
      if (item.pair) closeBitmap(item.pair.image);
      item.pair = { name: f.name || 'image.png', image: loaded.image, url: loaded.url, dims: `${s.w}×${s.h}` };
      syncCard(item);
      scheduleRender(item);
      toast(`${sourceLabel}：${item.pair.name}`);
    } catch (err) {
      toast('配对发片读取失败：' + (err && err.message ? err.message : err), true);
    }
  };
  refs.pairPick.addEventListener('click', () => refs.pairFile.click());
  refs.pairFile.addEventListener('change', async () => {
    const f = refs.pairFile.files && refs.pairFile.files[0];
    refs.pairFile.value = '';
    if (!f) return;
    await attachPair(f, '已附加另一片发片');
  });
  refs.pairFolderPick.addEventListener('click', () => refs.pairFolder.click());
  refs.pairFolder.addEventListener('change', async () => {
    const files = Array.from(refs.pairFolder.files || []);
    refs.pairFolder.value = '';
    if (!files.length) return;
    const images = files.filter((f) => (f.type && IMAGE_MIME_RE.test(f.type)) || IMAGE_NAME_RE.test(f.name || ''));
    const hit = findCounterpartEntry(
      item.name,
      images.map((f) => ({ name: f.name, relPath: f.webkitRelativePath || f.name, file: f }))
    );
    if (!hit) {
      toast(`所选文件夹里没找到「${item.name}」的另一片发片`, true);
      return;
    }
    await attachPair(hit.file, '已从文件夹找到另一片发片');
  });
  refs.pairClear.addEventListener('click', () => {
    if (!item.pair) return;
    if (item.pair.url) URL.revokeObjectURL(item.pair.url);
    closeBitmap(item.pair.image);
    item.pair = null;
    if (item.mergedFromPair) {
      item.mergedNames = [];
      item.mergedFromPair = false;
    }
    syncCard(item);
    scheduleRender(item);
    toast('已取消配对，按单层合成');
  });
  refs.download.addEventListener('click', () => downloadSingle(item));
  refs.remove.addEventListener('click', () => removeItem(item));

  return card;
}

function closeBitmap(img) {
  if (img && typeof img.close === 'function') {
    try {
      img.close();
    } catch (_e) {}
  }
}

/** 释放卡片名下资源。absorb=true 时保留图片对象与 imageUrl（已转交给 keeper.pair 复用）。 */
function releaseItemUrls(item, absorb) {
  if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  if (!absorb) {
    if (item.imageUrl) URL.revokeObjectURL(item.imageUrl);
    if (item.pair && item.pair.url) URL.revokeObjectURL(item.pair.url);
    closeBitmap(item.image);
    if (item.pair) closeBitmap(item.pair.image);
  }
  item.thumbUrl = '';
  item.previewUrl = '';
  if (!absorb) {
    item.imageUrl = '';
    if (item.pair) item.pair = null;
  }
}

function removeItem(item, absorb) {
  if (item.renderTimer) clearTimeout(item.renderTimer);
  item.renderSeq = (item.renderSeq || 0) + 1;
  if (item.el && item.el.card && item.el.card.parentNode) item.el.card.parentNode.removeChild(item.el.card);
  state.items = state.items.filter((it) => it !== item);
  releaseItemUrls(item, !!absorb);
  updateToolbar();
}

// ────────────────────────────── 分析 / 配对去重 ──────────────────────────────

async function analyzeItem(item) {
  try {
    const loaded = await loadFileImage(item.file);
    if (!state.items.includes(item)) {
      if (loaded.url) URL.revokeObjectURL(loaded.url);
      closeBitmap(loaded.image);
      return;
    }
    item.image = loaded.image;
    item.imageUrl = loaded.url;
    const s = imgSize(item.image);
    item.dims = `${s.w}×${s.h}`;
    const pix = readPixels(item.image);
    bboxCache.set(item.image, bboxFromPixels(pix.width, pix.height, pix.data));
    const det = analyzeAsset(item.name, { width: pix.width, height: pix.height, data: pix.data });
    item.sha = await fileSha(item.file);
    if (!state.items.includes(item)) return;
    item.detection = det;
    item.category = det.category || '';
    item.part = det.part || '';
    item.gender = det.gender || (item.category === 'hair' ? 'famale' : '');
    item.role = det.role || 'front';
    item.confidence = det.confidence;
    item.reasons = det.reasons || [];
    item.warnings = det.warnings || [];
    item.outName = suggestOutName(item.name, item.category);
    item.customName = false;
    item.status = 'ready';
    if (tryMergeDuplicate(item) || tryMergeHair(item)) return;
    syncCard(item);
    scheduleRender(item, 0);
  } catch (err) {
    if (!state.items.includes(item)) return;
    item.status = 'error';
    item.error = err && err.message ? err.message : String(err);
    syncCard(item);
  }
}

/** 同批拖入同一张图：去重（只留一张）。返回 true 表示本卡片已并入别的卡片。 */
function tryMergeDuplicate(item) {
  if (item.status !== 'ready' || !item.sha) return false;
  const keeper = state.items.find(
    (k) =>
      k !== item &&
      k.status === 'ready' &&
      k.sha === item.sha &&
      (k.category || '') === (item.category || '') &&
      (k.category !== 'hair' || (k.role || 'front') === (item.role || 'front'))
  );
  if (!keeper) return false;
  if (!keeper.mergedNames.length) keeper.mergedNames.push(keeper.name);
  if (!keeper.mergedNames.includes(item.name)) keeper.mergedNames.push(item.name);
  removeItem(item); // 重复图对象不再复用，正常释放
  syncCard(keeper);
  toast(`已忽略重复拖入的同一张图：${item.name}`);
  return true;
}

/** 同一头发的前/后片（配对键相同或角色词互换候选命中 + 发片不同）→ 合并为一张卡片、只生成一个图标。 */
function tryMergeHair(item) {
  if (item.status !== 'ready' || item.category !== 'hair') return false;
  const key = hairPairKey(item.name);
  const swapNames = swapRoleCandidates(item.name).map((s) => s.toLowerCase());
  const keeper = state.items.find(
    (k) =>
      k !== item &&
      k.status === 'ready' &&
      k.category === 'hair' &&
      (k.role || 'front') !== (item.role || 'front') &&
      ((key && hairPairKey(k.name) === key) || swapNames.includes(String(k.name || '').toLowerCase()))
  );
  if (!keeper) return false;
  if (!keeper.mergedNames.length) keeper.mergedNames.push(keeper.name);
  if (!keeper.mergedNames.includes(item.name)) keeper.mergedNames.push(item.name);
  if (keeper.pair && keeper.pair.url) URL.revokeObjectURL(keeper.pair.url);
  if (keeper.pair) closeBitmap(keeper.pair.image);
  keeper.pair = { name: item.name, image: item.image, url: item.imageUrl, dims: item.dims };
  keeper.mergedFromPair = true;
  // 图片对象已交给 keeper.pair 复用，这里不再 revoke imageUrl / 不清 image
  item.imageUrl = '';
  removeItem(item, true);
  syncCard(keeper);
  scheduleRender(keeper, 0);
  toast(`已合并同一头发的前/后片：${keeper.name} + ${item.name}（只生成一个图标）`, false);
  return true;
}

// ────────────────────────────── 渲染调度 ──────────────────────────────

function scheduleRender(item, delay) {
  clearTimeout(item.renderTimer);
  item.renderTimer = setTimeout(() => doRender(item), delay == null ? 160 : delay);
}

async function doRender(item) {
  if (!state.items.includes(item)) return;
  const seq = ++item.renderSeq;
  if (!item.category) {
    item.rendering = false;
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    item.previewUrl = '';
    item.notes = [];
    item.renderError = '';
    syncCard(item);
    return;
  }
  item.rendering = true;
  syncCard(item);
  try {
    const res = await renderIcon(item);
    if (seq !== item.renderSeq) return;
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    item.previewUrl = URL.createObjectURL(res.blob);
    item.notes = res.notes;
    item.renderError = '';
  } catch (err) {
    if (seq !== item.renderSeq) return;
    // 渲染出错时不再保留旧预览（避免「旧图 + 红字错误」自相矛盾）
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    item.previewUrl = '';
    item.notes = [];
    item.renderError = err && err.message ? err.message : String(err);
  }
  item.rendering = false;
  syncCard(item);
}

// ────────────────────────────── 卡片同步 ──────────────────────────────

function fillPartOptions(item) {
  const refs = item.el;
  const cat = item.category;
  let list = [];
  if (cat === 'face') list = FACE_PARTS;
  else if (cat === 'small') list = SMALL_PARTS;
  if (!list.length) {
    refs.partWrap.hidden = true;
    return;
  }
  refs.partWrap.hidden = false;
  const sig = cat;
  if (refs.part.dataset.cat !== sig) {
    refs.part.innerHTML = list.map((p) => `<option value="${p[0]}">${esc(p[1])}</option>`).join('');
    refs.part.dataset.cat = sig;
  }
  if (!list.some((p) => p[0] === item.part)) item.part = list[0][0];
  refs.part.value = item.part;
}

function syncCard(item) {
  const refs = item.el;
  if (!refs) return;
  const status = item.status;
  const card = refs.card;
  const locked = !!state.downloading;
  card.classList.remove('analyzing', 'ready', 'error');
  card.classList.add(status === 'error' ? 'error' : status === 'analyzing' ? 'analyzing' : 'ready');
  if (item.dims) refs.thumbMeta.textContent = item.dims;

  // 预览图（同 URL 不重赋值，避免闪动）
  if (item.previewUrl) {
    if (refs.preview.getAttribute('src') !== item.previewUrl) refs.preview.src = item.previewUrl;
    refs.preview.classList.add('show');
    refs.iconEmpty.style.display = 'none';
  } else {
    refs.preview.classList.remove('show');
    refs.iconEmpty.style.display = '';
    refs.iconEmpty.innerHTML = status === 'analyzing' ? '<span class="spinner"></span>' : '—';
  }

  const setDisabled = (flag) => {
    refs.category.disabled = flag;
    refs.part.disabled = flag;
    refs.gender.disabled = flag;
    refs.role.disabled = flag;
    refs.tune.disabled = flag;
    refs.name.disabled = flag;
    refs.remove.disabled = flag;
    refs.pairPick.disabled = flag;
    refs.pairFolderPick.disabled = flag;
    refs.pairClear.disabled = flag;
  };

  if (status === 'analyzing') {
    refs.reasons.hidden = true;
    refs.notes.innerHTML = '<div class="note note-info">正在识别类型并计算图标…</div>';
    setDisabled(true);
    refs.remove.disabled = locked;
    refs.download.disabled = true;
    refs.download.textContent = '识别中…';
    refs.partWrap.hidden = true;
    refs.genderWrap.hidden = true;
    refs.roleWrap.hidden = true;
    refs.tuneWrap.hidden = true;
    refs.pairRow.hidden = true;
    refs.name.value = '';
    updateToolbar();
    return;
  }

  if (status === 'error') {
    refs.reasons.hidden = true;
    refs.notes.innerHTML = `<div class="note note-err">处理失败：${esc(item.error || '未知错误')}</div>`;
    setDisabled(true);
    refs.remove.disabled = locked;
    refs.download.disabled = true;
    refs.download.textContent = '无法生成';
    refs.partWrap.hidden = true;
    refs.genderWrap.hidden = true;
    refs.roleWrap.hidden = true;
    refs.tuneWrap.hidden = true;
    refs.pairRow.hidden = true;
    updateToolbar();
    return;
  }

  // ── ready ──
  setDisabled(locked);
  refs.category.value = item.category || '';

  // 类别专属控件
  fillPartOptions(item);
  const isHair = item.category === 'hair';
  refs.genderWrap.hidden = !isHair;
  refs.gender.value = item.gender || 'famale';
  refs.roleWrap.hidden = !isHair;
  refs.role.value = item.role || 'front';
  refs.pairRow.hidden = !isHair;

  const isSmall = item.category === 'face' || item.category === 'small';
  const showTune = isSmall || item.category === 'clothes' || item.category === 'skin' || item.category === 'hair';
  refs.tuneWrap.hidden = !showTune;
  if (showTune) {
    refs.tuneLabel.textContent = isSmall ? '宽度占比' : '缩放倍数';
    if (isSmall) {
      refs.tune.placeholder = `默认 ${ratioForPart(item.part != null ? item.part : '')}`;
      refs.tune.min = '0.05';
      refs.tune.max = '1';
      if (document.activeElement !== refs.tune) {
        refs.tune.value = item.ratio === '' || item.ratio == null ? '' : item.ratio;
      }
    } else {
      const def = item.category === 'clothes' ? '自动适配' : item.category === 'skin' ? '默认 1.0' : '默认 1.2';
      refs.tune.placeholder = def;
      refs.tune.min = '0.2';
      refs.tune.max = '3';
      if (document.activeElement !== refs.tune) {
        refs.tune.value = item.zoom === '' || item.zoom == null ? '' : item.zoom;
      }
    }
  }
  if (isHair) {
    const pairLabel = item.pair ? `更换另一片发片（已配对：${item.pair.name}）` : '选择另一片发片（可选）';
    refs.pairPick.textContent = pairLabel;
    refs.pairClear.hidden = !item.pair;
    refs.pairClearSep.hidden = !item.pair;
  }

  // 识别说明（性别 / 发片展示当前选项，不展示过期的自动识别值）
  if (item.reasons && item.reasons.length) {
    refs.reasons.hidden = false;
    const conf = item.confidence || 'low';
    const genderTxt = isHair && item.gender ? ` · 性别 ${item.gender === 'famale' ? '女' : '男'}` : '';
    const roleTxt = isHair && item.role ? ` · 发片 ${item.role === 'front' ? '前片' : '后片'}` : '';
    refs.reasons.innerHTML =
      `<span class="conf-dot conf-${esc(conf)}"></span><b>识别（置信度${CONF_LABEL[conf] || '低'}）</b>：${esc(item.reasons.join('；'))}${esc(genderTxt + roleTxt)}`;
  } else {
    refs.reasons.hidden = true;
  }

  // 备注 / 警告
  let notesHtml = '';
  if (item.mergedNames && item.mergedNames.length > 1) {
    const onlyPair = item.mergedFromPair && item.category !== 'hair';
    notesHtml += onlyPair
      ? `<div class="note note-info">已合并 ${item.mergedNames.length} 张图片（${item.mergedNames.map(esc).join('、')}）：当前类型只使用其中 1 张（另一片发片仅在头发图标里合成）</div>`
      : `<div class="note note-info">已合并 ${item.mergedNames.length} 张图片（${item.mergedNames.map(esc).join('、')}）：只生成一个图标</div>`;
  }
  (item.warnings || []).forEach((w) => {
    notesHtml += `<div class="note note-warn">${esc(w)}</div>`;
  });
  (item.notes || []).forEach((n) => {
    notesHtml += `<div class="note note-info">${esc(n)}</div>`;
  });
  if (item.renderError) notesHtml += `<div class="note note-err">${esc(item.renderError)}</div>`;
  if (!item.category && !item.rendering) {
    notesHtml += '<div class="note note-info">请先选择图标类型（文件名没识别出类型时可手动选）</div>';
  }
  refs.notes.innerHTML = notesHtml;

  // 文件名（用户正在输入时不覆盖）
  if (document.activeElement !== refs.name) refs.name.value = item.outName || '';

  // 按钮
  const busy = !!item.rendering;
  refs.download.disabled = busy || locked || !item.category;
  refs.download.textContent = busy ? '生成中…' : '下载图标';
  updateToolbar();
}

function updateToolbar() {
  const total = state.items.length;
  el.toolbar.classList.toggle('show', total > 0);
  if (!total) return;
  const ready = state.items.filter((it) => it.status === 'ready' && it.category && !it.renderError).length;
  el.countText.innerHTML = `共 <b>${total}</b> 张 · 可生成 <b>${ready}</b> 张`;
  el.downloadAllBtn.disabled = state.downloading || !ready;
  el.downloadAllBtn.textContent = state.downloading
    ? '生成中…'
    : ready === 1
      ? '生成并下载图标'
      : '全部生成并打包下载';
  el.clearBtn.disabled = state.downloading;
}

// ────────────────────────────── 下载 ──────────────────────────────

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function itemOutName(item) {
  const custom = item.customName && item.outName ? normalizeOutName(item.outName) : '';
  return custom || suggestOutName(item.name, item.category);
}

async function downloadSingle(item) {
  if (state.downloading) return;
  if (!item.category) {
    toast('请先选择图标类型', true);
    return;
  }
  clearTimeout(item.renderTimer);
  item.renderSeq = (item.renderSeq || 0) + 1; // 作废在途的预览渲染，保证预览与本次生成一致
  item.rendering = true;
  syncCard(item);
  try {
    const res = await renderIcon(item);
    const name = itemOutName(item);
    downloadBlob(res.blob, name);
    if (!state.items.includes(item)) return;
    item.notes = res.notes;
    item.renderError = '';
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    item.previewUrl = URL.createObjectURL(res.blob);
    toast('已生成 ' + name);
  } catch (err) {
    if (!state.items.includes(item)) return;
    item.renderError = err && err.message ? err.message : String(err);
    toast('生成失败：' + item.renderError, true);
  } finally {
    if (state.items.includes(item)) {
      item.rendering = false;
      syncCard(item);
    }
  }
}

function uniqueName(used, name) {
  const key = String(name).toLowerCase();
  if (!used.has(key)) {
    used.add(key);
    return name;
  }
  const m = /^(.*)(\.png)$/i.exec(name);
  const base = m ? m[1] : name;
  const ext = m ? m[2] : '.png';
  let i = 2;
  let candidate = `${base}-${i}${ext}`;
  while (used.has(candidate.toLowerCase())) {
    i++;
    candidate = `${base}-${i}${ext}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

async function downloadAll() {
  if (state.downloading) return;
  const todo = state.items.filter((it) => it.status === 'ready' && it.category && !it.renderError);
  if (!todo.length) {
    toast('没有可生成的条目（确认已选类型）', true);
    return;
  }
  // 快照当前参数：批量生成期间锁住卡片，避免编辑/删除与打包结果不一致
  const snaps = todo.map((item) => ({
    item,
    snap: { ...item, pair: item.pair ? { ...item.pair } : null },
    name: itemOutName(item)
  }));
  state.downloading = true;
  state.items.forEach(syncCard);
  updateToolbar();
  try {
    const rendered = [];
    for (const { item, snap, name } of snaps) {
      if (!state.items.includes(item)) continue;
      try {
        const res = await renderIcon(snap);
        if (!state.items.includes(item)) continue;
        rendered.push({ item, blob: res.blob, name });
      } catch (err) {
        if (!state.items.includes(item)) continue;
        item.renderError = err && err.message ? err.message : String(err);
        syncCard(item);
        toast(`「${item.name}」生成失败：${item.renderError}`, true);
      }
    }
    if (!rendered.length) return;
    if (rendered.length === 1) {
      downloadBlob(rendered[0].blob, rendered[0].name);
      toast('已生成 ' + rendered[0].name);
      return;
    }
    if (typeof window.JSZip !== 'function') {
      // 兜底：没有 JSZip 就逐张下载
      rendered.forEach((r, i) => setTimeout(() => downloadBlob(r.blob, r.name), i * 250));
      toast(`已生成 ${rendered.length} 张图标`, false);
      return;
    }
    const zip = new window.JSZip();
    const used = new Set();
    rendered.forEach((r) => zip.file(uniqueName(used, r.name), r.blob));
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, 'avatar_icons.zip');
    toast(`已生成 ${rendered.length} 张图标，打包为 avatar_icons.zip`);
  } catch (err) {
    toast('打包失败：' + (err && err.message ? err.message : err), true);
  } finally {
    state.downloading = false;
    state.items.forEach(syncCard);
    updateToolbar();
  }
}

// ────────────────────────────── 添加文件 / 初始化 ──────────────────────────────

function addFiles(fileList) {
  const files = Array.from(fileList || []);
  const images = files.filter((f) => (f.type && IMAGE_MIME_RE.test(f.type)) || IMAGE_NAME_RE.test(f.name || ''));
  if (!images.length) {
    if (files.length) toast('没有可用的图片文件', true);
    return;
  }
  if (images.length < files.length) toast(`已忽略 ${files.length - images.length} 个非图片文件`, true);
  images.forEach((f) => {
    const item = {
      key: 'it-' + ++state.seq,
      file: f,
      name: f.name || 'image.png',
      thumbUrl: URL.createObjectURL(f),
      image: null,
      imageUrl: '',
      dims: '',
      sha: '',
      detection: null,
      category: '',
      part: '',
      gender: '',
      role: 'front',
      zoom: '',
      ratio: '',
      customName: false,
      outName: '',
      confidence: 'low',
      reasons: [],
      warnings: [],
      mergedNames: [],
      mergedFromPair: false,
      pair: null,
      notes: [],
      previewUrl: '',
      renderError: '',
      rendering: false,
      renderSeq: 0,
      renderTimer: null,
      status: 'analyzing',
      error: '',
      el: null
    };
    state.items.push(item);
    el.list.appendChild(createCard(item));
    syncCard(item);
    updateToolbar();
    // 串行分析（同 zaky 页 analyzeChain）：避免一次拖入几十张 3125×3125 原图时同时解码 + 全尺寸读像素把内存打爆
    analyzeChain = analyzeChain.then(() => analyzeItem(item)).catch(() => {});
  });
}

function renderSpecTable() {
  const body = $('specBody');
  if (!body) return;
  body.innerHTML = SPEC_ROWS.map((r) => {
    const bg = r.bg === '不填底色' ? '不填底色' : `<kbd>${esc(r.bg)}</kbd>`;
    return `<tr><td>${esc(r.group || '')}</td><td>${esc(r.part)}</td><td>${bg}</td><td>${esc(r.rule)}</td></tr>`;
  }).join('');
}

function clearAll() {
  if (state.downloading) return;
  [...state.items].forEach((item) => removeItem(item));
}

function init() {
  el = {
    dropzone: $('dropzone'),
    fileInput: $('fileInput'),
    pickBtn: $('pickBtn'),
    toolbar: $('toolbar'),
    countText: $('countText'),
    downloadAllBtn: $('downloadAllBtn'),
    clearBtn: $('clearBtn'),
    list: $('list'),
    toast: $('toast')
  };
  el.pickBtn.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', () => {
    if (el.fileInput.files && el.fileInput.files.length) addFiles(el.fileInput.files);
    el.fileInput.value = '';
  });
  el.downloadAllBtn.addEventListener('click', downloadAll);
  el.clearBtn.addEventListener('click', clearAll);

  // 拖入认领：capture 阶段先 preventDefault，阻止宿主页面/浏览器的默认文件打开行为
  const claim = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.dataTransfer) {
      try {
        ev.dataTransfer.dropEffect = 'copy';
      } catch (_e) {}
    }
  };
  let dragDepth = 0;
  window.addEventListener(
    'dragenter',
    (ev) => {
      claim(ev);
      dragDepth++;
      el.dropzone.classList.add('dragging');
    },
    true
  );
  window.addEventListener(
    'dragover',
    (ev) => {
      claim(ev);
      try {
        ev.dataTransfer.dropEffect = 'copy';
      } catch (_e) {}
    },
    true
  );
  window.addEventListener(
    'dragleave',
    (ev) => {
      if (ev && ev.relatedTarget) return;
      dragDepth = 0;
      el.dropzone.classList.remove('dragging');
    },
    true
  );
  window.addEventListener(
    'drop',
    (ev) => {
      claim(ev);
      dragDepth = 0;
      el.dropzone.classList.remove('dragging');
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
        addFiles(ev.dataTransfer.files);
      }
    },
    true
  );

  renderSpecTable();
  updateToolbar();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
