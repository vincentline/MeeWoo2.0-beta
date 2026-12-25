/**
 * Avatar 小图标生成 · 纯逻辑层（无 DOM 依赖，可在 Node / 浏览器共用）
 *
 * 口径真相源：zaky-avatar 项目 `.agents/skills/zaky-avatar-production/references/scripts/make_icon.py`
 * （图标口径 v4，2026-12-18 定稿：头发 120% 缩放顶边对齐、小件按部位宽度占比、衣服自动适配）。
 * 类型识别 / 命名 / 头发前后片角色词剥离与 zaky-avatar `tools/icon_server.py` 同口径；
 * 本页只保留「拼」的部分（浏览器内合成 198×198 图标），不带本地服务（磁盘反查 / 写盘 / 备份）。
 */

export const ICON = 198;
export const SKIN_BG = [255, 240, 229]; // #FFF0E5：仅五官（face）底
export const GREY_BG = [247, 247, 247]; // #F7F7F7：皮肤 / 头发 / 衣服 / 配饰底
export const W_MAX = 180;
export const H_MAX = 176;
export const HAIR_ZOOM = 1.2;
export const DEFAULT_RATIO = 0.5;

/** 小件默认「宽度占图标宽」比例：鼻子这种在脸上本来就要小，不能一刀切 */
export const RATIO_BY_PART = {
  eye: 0.58,
  brow: 0.52,
  nose: 0.15,
  mouth: 0.4,
  glass: 0.72,
  necklace: 0.46,
  hat: 0.66,
  earring: 0.45,
  mustache: 0.45
};

export const CATEGORY_ORDER = ['clothes', 'skin', 'hair', 'face', 'small', 'background'];
export const CATEGORY_LABELS = {
  clothes: '大件 · 衣服',
  skin: '大件 · 皮肤（脸型/身形）',
  hair: '大件 · 头发',
  face: '小件 · 五官（眼/眉/嘴/鼻）',
  small: '小件 · 配饰（眼镜/项链/帽子/耳环/胡子）',
  background: '背景'
};
export const FACE_PARTS = [
  ['eye', '眼睛'],
  ['brow', '眉毛'],
  ['mouth', '嘴巴'],
  ['nose', '鼻子']
];
export const SMALL_PARTS = [
  ['glass', '眼镜'],
  ['necklace', '项链'],
  ['hat', '帽子'],
  ['earring', '耳环'],
  ['mustache', '胡子']
];
export const PART_LABELS = {
  clothes: '衣服',
  skin: '皮肤（脸型/身形）',
  hair: '头发',
  eye: '眼睛',
  brow: '眉毛',
  mouth: '嘴巴',
  nose: '鼻子',
  glass: '眼镜',
  necklace: '项链',
  hat: '帽子',
  earring: '耳环',
  mustache: '胡子',
  background: '背景'
};
export const CATEGORY_BG = {
  clothes: GREY_BG,
  skin: GREY_BG,
  hair: GREY_BG,
  face: SKIN_BG,
  small: GREY_BG
};
export const ZOOM_DEFAULT = { clothes: 'auto', skin: 1.0, hair: HAIR_ZOOM };

export function hex(rgb) {
  return '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function ratiosText(pairs) {
  return pairs.map(([key, label]) => `${label} ${Math.round(RATIO_BY_PART[key] * 100)}%`).join('、');
}

/** 页面规则表 / 口径文档元数据（文本里的数字由上面的常量生成，不手写） */
export const SPEC_ROWS = [
  {
    category: 'skin',
    group: '大件',
    part: '皮肤（脸型 / 身形）',
    bg: hex(CATEGORY_BG.skin),
    rule: '素材原比例整张缩到 198（系数 198/750），底边对齐'
  },
  {
    category: 'hair',
    group: '大件',
    part: '头发',
    bg: hex(CATEGORY_BG.hair),
    rule: `后发→白模→前发合成后按 ${Math.round(HAIR_ZOOM * 100)}% 缩放、顶边对齐（水平居中）`
  },
  {
    category: 'clothes',
    group: '大件',
    part: '衣服',
    bg: hex(CATEGORY_BG.clothes),
    rule: `自动适配：内容宽 ≤${W_MAX}、高 ≤${H_MAX}，取较小倍率；底边对齐、水平居中`
  },
  {
    category: 'face',
    group: '小件',
    part: '眼 / 眉 / 嘴 / 鼻',
    bg: hex(CATEGORY_BG.face),
    rule:
      '宽度占图标宽：' +
      ratiosText([
        ['eye', '眼'],
        ['brow', '眉'],
        ['mouth', '嘴'],
        ['nose', '鼻']
      ]) +
      '，居中'
  },
  {
    category: 'small',
    group: '小件',
    part: '眼镜 / 项链 / 帽子 / 耳环 / 胡子',
    bg: hex(CATEGORY_BG.small),
    rule:
      '宽度占比按部位：' +
      ratiosText([
        ['glass', '眼镜'],
        ['necklace', '项链'],
        ['hat', '帽子'],
        ['earring', '耳环'],
        ['mustache', '胡子']
      ]) +
      '，居中'
  },
  {
    category: 'background',
    group: '—',
    part: '背景',
    bg: '不填底色',
    rule: '完整背景直接缩 198'
  }
];

// ────────────────────────────── 类型识别（与 icon_server.py 同口径） ──────────────────────────────

const PART_PATTERNS = [
  ['hair_front', 'hair[_\\-\\s]?front|前发|头发前'],
  ['hair_back', 'hair[_\\-\\s]?back|后发|头发后'],
  ['clothes', 'clothes|clothing|jacket|gown|dress|coat|shirt|衣服|服装|礼服|外套|上衣'],
  ['background', 'background|(?<![a-z])bg(?![a-z])|背景'],
  ['eye', '(?<![a-z])eyes?(?![a-z])|眼睛'],
  ['brow', '(?<![a-z])brows?(?![a-z])|眉毛'],
  ['mouth', '(?<![a-z])mouth(?![a-z])|嘴巴|嘴'],
  ['nose', '(?<![a-z])nose(?![a-z])|鼻子|鼻'],
  ['glass', '(?<![a-z])glasses?(?![a-z])|眼镜'],
  ['necklace', '(?<![a-z])necklace(?![a-z])|项链'],
  ['hat', '(?<![a-z])hats?(?![a-z])|帽子|(?<!兜)(?<!耳)帽'],
  ['earring', '(?<![a-z])earrings?(?![a-z])|耳环'],
  ['mustache', '(?<![a-z])mustache(?![a-z])|beard(?![a-z])|胡子'],
  ['skin', '(?<![a-z])skin(?![a-z])|(?<![a-z])face(?![a-z])|脸型|身形|身体|素体'],
  ['hair', '(?<![a-z])hair(?![a-z])|头发|发型']
];

const PART_KIND_TO_DETECTION = {
  hair_front: ['hair', 'hair', 'front'],
  hair_back: ['hair', 'hair', 'back'],
  hair: ['hair', 'hair', null],
  clothes: ['clothes', 'clothes', null],
  background: ['background', 'background', null],
  skin: ['skin', 'skin', null],
  eye: ['face', 'eye', null],
  brow: ['face', 'brow', null],
  mouth: ['face', 'mouth', null],
  nose: ['face', 'nose', null],
  glass: ['small', 'glass', null],
  necklace: ['small', 'necklace', null],
  hat: ['small', 'hat', null],
  earring: ['small', 'earring', null],
  mustache: ['small', 'mustache', null]
};

export function fileStem(name) {
  return String(name || '').replace(/\.[^/.]+$/, '');
}

export function parseName(name) {
  const low = String(name || '').toLowerCase();
  const stem = fileStem(name);
  const out = { part_kind: null, gender: null, role: null };
  for (const [kind, pat] of PART_PATTERNS) {
    if (new RegExp(pat).test(low)) {
      out.part_kind = kind;
      break;
    }
  }
  if (low.includes('famale') || low.includes('female')) out.gender = 'famale';
  else if (/(?:^|[_\-\s])male(?:[_\-\s]|$)/.test(low)) out.gender = 'male';
  else if (stem.includes('女')) out.gender = 'famale';
  else if (stem.includes('男')) out.gender = 'male';
  if (out.part_kind) {
    const role = PART_KIND_TO_DETECTION[out.part_kind][2];
    if (role) out.role = role;
    else if (out.part_kind === 'hair') {
      const m = /(?:^|[_\-\s])(front|back)(?:[_\-\s]|$)/i.exec(stem);
      if (m) out.role = m[1].toLowerCase();
    }
  }
  return out;
}

/**
 * 画面特征兜底识别（文件名无线索时用，低置信度）。
 * 与 icon_server.detect_from_pixels 同阈值；data 为 RGBA 字节数组（ImageData.data）。
 */
export function detectFromPixels(width, height, data) {
  const total = width * height;
  let maxA = 0;
  let transparent = 0;
  let opaque = 0;
  let opaqueRgb = 0;
  let skinLike = 0;
  let nearWhite = 0;
  let x0 = width;
  let x1 = 0;
  let y0 = height;
  let y1 = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = row + x * 4;
      const a = data[i + 3];
      if (a > maxA) maxA = a;
      if (a < 128) transparent++;
      if (a > 200) opaque++;
      if (a > 8) {
        if (x < x0) x0 = x;
        if (x + 1 > x1) x1 = x + 1;
        if (y < y0) y0 = y;
        if (y + 1 > y1) y1 = y + 1;
        if (a > 128) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          opaqueRgb++;
          if (Math.abs(r - 255) < 14 && Math.abs(g - 240) < 16 && Math.abs(b - 229) < 18) skinLike++;
          if (r > 235 && g > 235 && b > 235) nearWhite++;
        }
      }
    }
  }
  if (maxA < 8) return { category: null, part: null, confidence: 'low', reasons: ['整张图全透明'] };
  if (opaqueRgb === 0) return { category: null, part: null, confidence: 'low', reasons: ['没有不透明像素'] };
  const bw = x1 - x0;
  const bh = y1 - y0;
  const cx = (x0 + x1) / 2 / width;
  const cy = (y0 + y1) / 2 / height;
  const hasTrans = transparent / Math.max(1, total) > 0.02;
  const opaqueRatio = opaque / Math.max(1, total);
  const skinRatio = skinLike / opaqueRgb;
  const whiteRatio = nearWhite / opaqueRgb;

  if (!hasTrans) {
    if (whiteRatio > 0.55) {
      return {
        category: null,
        part: null,
        confidence: 'low',
        reasons: ['整图不透明且大面积白底'],
        warnings: ['整张图不透明且以白色为主：可能还没去底；请确认是否已去背景，或手动选类型']
      };
    }
    return {
      category: 'background',
      part: 'background',
      confidence: 'medium',
      reasons: ['整张不透明（满幅底图）→ 按背景处理']
    };
  }
  if (skinRatio > 0.5 && opaqueRatio > 0.15 && bh > 0.45 * height) {
    return { category: 'skin', part: 'skin', confidence: 'medium', reasons: ['肤色占比高、大件身形 → 按皮肤（脸型/身形）处理'] };
  }
  if (y1 >= 0.94 * height && y0 >= 0.28 * height && bw >= 0.42 * width) {
    return { category: 'clothes', part: 'clothes', confidence: 'medium', reasons: ['透明大件、贴底且占宽 → 按衣服处理'] };
  }
  if (y0 <= 0.12 * height && bh >= 0.45 * height && bw >= 0.5 * width) {
    return { category: 'hair', part: 'hair', confidence: 'low', reasons: ['透明大件、贴顶 → 按头发处理（可改）'] };
  }
  if (bw <= 0.5 * width && bh <= 0.35 * height) {
    if (cx > 0.25 && cx < 0.75 && cy > 0.28 && cy < 0.66) {
      return { category: 'face', part: 'eye', confidence: 'low', reasons: ['面部区域小件 → 暂按五官·眼睛处理（可改）'] };
    }
    return { category: 'small', part: null, confidence: 'low', reasons: ['透明小件 → 按配饰处理（请选部位）'] };
  }
  return { category: 'clothes', part: 'clothes', confidence: 'low', reasons: ['透明大件 → 暂按衣服处理（可改）'] };
}

/**
 * 综合分析一张素材：类型 / 部位 / 性别 / 发片角色 + 置信度 / 原因 / 提醒。
 * pixelInfo：{ width, height, data }（RGBA）可空——无画面信息时只按文件名识别。
 */
export function analyzeAsset(name, pixelInfo) {
  const low = String(name || '').toLowerCase();
  const stem = fileStem(name);
  const parsed = parseName(name);
  const det = {
    category: null,
    part: null,
    gender: parsed.gender,
    role: parsed.role,
    is_icon: low.startsWith('btn_'),
    confidence: 'low',
    reasons: [],
    warnings: []
  };

  if (parsed.part_kind) {
    const [cat, part] = PART_KIND_TO_DETECTION[parsed.part_kind];
    det.category = cat;
    det.part = part;
    det.confidence = 'high';
    det.reasons.push(`文件名含「${parsed.part_kind}」→ ${CATEGORY_LABELS[cat]}`);
  } else if (pixelInfo && pixelInfo.data && pixelInfo.width && pixelInfo.height) {
    const px = detectFromPixels(pixelInfo.width, pixelInfo.height, pixelInfo.data);
    det.category = px.category || null;
    det.part = px.part || null;
    det.confidence = px.confidence || 'low';
    det.reasons.push(...(px.reasons || []));
    if (px.warnings) det.warnings.push(...px.warnings);
  } else {
    det.reasons.push('未从文件名识别类型：请手动选择类型');
  }

  if (low.startsWith('btn_')) {
    det.warnings.push('这已经是图标文件（btn_ 开头）：通常不需要再生成图标');
    det.category = null;
    det.part = null;
    if (parsed.part_kind) det.reasons = [`文件名含「${parsed.part_kind}」（这已是图标文件，不自动选类型）`];
  }
  if (stem.includes('待去背景')) det.warnings.push('文件名含「待去背景」：看起来还没去背景，图标会带入背景');
  if (low.startsWith('preview')) det.warnings.push('preview 开头：像是预览图/过程图');
  if (stem.startsWith('_')) det.warnings.push('下划线开头：像是过程图/QA 图');
  if (stem.includes('白底') || stem.includes('合成')) det.warnings.push('文件名含「白底/合成」：确认这是已去底的最终素材再生成图标');

  if (['clothes', 'skin', 'hair', 'face', 'small'].includes(det.category) && pixelInfo && pixelInfo.data) {
    // 透明像素占比 < 0.5% 视为「没有透明底」
    let transparent = 0;
    const data = pixelInfo.data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 128) transparent++;
    }
    const total = pixelInfo.width * pixelInfo.height;
    if (total > 0 && transparent / total < 0.005) {
      det.warnings.push('图片没有透明底：图标会带入背景，请确认是否已去背景');
    }
  }

  if (det.category === 'hair' && !det.gender) {
    det.warnings.push('未从文件名识别性别：头发图标默认按女白模 nv.png 合成，请确认/切换');
    det.gender = 'famale';
  }
  if (det.category === 'hair' && !det.role) det.role = 'front';
  return det;
}

// ────────────────────────────── 命名 / 角色词 / 配对 ──────────────────────────────

/** 去掉头发层的角色词（front/back、前发/后发）：头发只出一个 btn_ 图标。 */
export function stripHairRole(stem) {
  let s = String(stem || '').replace(/(hair)[_-]?(?:front|back)[_-]?/gi, (m, h) => h + '_');
  s = s.replace(/(?<=[_-])(front|back)(?=(?:[_-]|$))/gi, '');
  s = s.replace(/([_-])?(?:头发)?[前后]发(?:层)?(?:v\d+)?(?=[_.-]|$)/gi, (m, sep) => sep || '');
  s = s.replace(/[_-]{2,}/g, '_').replace(/^[_-]+|[_-]+$/g, '');
  return s;
}

/** 默认输出文件名：btn_ + 素材原名（头发去掉角色词、避免 btn_btn_ 套娃）。 */
export function suggestOutName(name, category) {
  let base = fileStem(name);
  if (category === 'hair') base = stripHairRole(base);
  if (base.toLowerCase().startsWith('btn_')) base = base.slice(4);
  return `btn_${base}.png`;
}

/** 规范化用户填写的输出文件名（补 .png；剔除路径分隔符与 Windows 文件名非法字符）。 */
export function normalizeOutName(value) {
  let s = String(value || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!s) return '';
  if (!/\.png$/i.test(s)) s += '.png';
  return s;
}

/** 头发配对键：去掉角色词后的文件名（不含扩展名），大小写不敏感。 */
export function hairPairKey(name) {
  return stripHairRole(fileStem(name)).toLowerCase();
}

/**
 * 与 icon_server.swap_role_candidates 同口径：把文件名里的发片角色词互换
 * （front ↔ back、前发 ↔ 后发），生成可能的另一片文件名候选。
 */
export function swapRoleCandidates(name) {
  const src = String(name || '');
  const out = [];
  const push = (v) => {
    if (v !== src && !out.includes(v)) out.push(v);
  };
  for (const [a, b] of [
    ['front', 'back'],
    ['back', 'front'],
    ['前发', '后发'],
    ['后发', '前发']
  ]) {
    const patterns = [
      [new RegExp(`([_-])${a}(?=[_.-])`, 'gi'), `$1${b}`],
      [new RegExp(`([_-])${a}(\\.\\w+)$`, 'gi'), `$1${b}$2`]
    ];
    for (const [re, rep] of patterns) {
      const v = src.replace(re, rep);
      push(v);
    }
    const idx = src.indexOf(a);
    if (idx >= 0) push(src.slice(0, idx) + b + src.slice(idx + a.length));
  }
  return out;
}

function relDir(p) {
  const parts = String(p || '').replace(/\\/g, '/').split('/');
  parts.pop();
  return parts.join('/');
}

/** 文件名里的版本号签名（v3 / v4 …）：兜底配对要求版本一致，避免把 v3 前发配到 v4 后发。 */
function versionSig(name) {
  const m = fileStem(name).match(/v\d+/gi);
  return m ? m.map((x) => x.toLowerCase()).sort().join(',') : '';
}

/**
 * 在一批文件里给一张发片找「另一片」（复刻 icon_server.find_counterpart，外加同配对键兜底）。
 * entries：[{ name, relPath? }]（选文件夹时 relPath 可取 webkitRelativePath 识别同目录）。
 * 排序：同目录优先 → 路径浅优先 → 名字短优先 → 字典序；找不到返回 null。
 */
export function findCounterpartEntry(originalName, entries, originalRelPath) {
  const src = String(originalName || '').toLowerCase();
  const list = (entries || []).filter((e) => e && e.name && String(e.name).toLowerCase() !== src);
  if (!list.length) return null;
  const cands = swapRoleCandidates(originalName).map((s) => s.toLowerCase());
  let hits = list.filter((e) => cands.includes(String(e.name).toLowerCase()));
  if (!hits.length) {
    // 配对键兜底：角色必须不同、版本号一致（避免 v3 前发配 v4 后发、或同款另一版前片）
    const key = hairPairKey(originalName);
    const origRole = parseName(originalName).role;
    const origVer = versionSig(originalName);
    hits = key
      ? list.filter((e) => {
          if (hairPairKey(e.name) !== key) return false;
          const r = parseName(e.name).role;
          if (origRole && r && r === origRole) return false;
          return versionSig(e.name) === origVer;
        })
      : [];
  }
  if (!hits.length) return null;
  const srcDir = originalRelPath ? relDir(originalRelPath) : null;
  const rank = (e) => [
    srcDir !== null && e.relPath ? (relDir(e.relPath) === srcDir ? 0 : 1) : 0,
    String(e.relPath || e.name).split('/').length,
    String(e.name).length
  ];
  hits.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) {
      if (ra[i] !== rb[i]) return ra[i] - rb[i];
    }
    return String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
  });
  return hits[0];
}

export function defaultPartFor(category) {
  if (category === 'face') return FACE_PARTS[0][0];
  if (category === 'small') return SMALL_PARTS[0][0];
  if (['hair', 'clothes', 'skin', 'background'].includes(category)) return category;
  return '';
}

export function ratioForPart(part) {
  return RATIO_BY_PART[part] != null ? RATIO_BY_PART[part] : DEFAULT_RATIO;
}

// ────────────────────────────── 布局计算（对照 make_icon.py 的 window / compose） ──────────────────────────────

/** Python round（四舍六入五成双）；只是为了让裁切起点与 make_icon.py 逐像素对齐。 */
export function pyRound(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** make_icon.py window() 的裁切起点：取整并消掉 -0。 */
function cropOffset(cx, cy) {
  const dx = -pyRound(cx - ICON / 2);
  const dy = -pyRound(cy - ICON / 2);
  return { drawX: dx || 0, drawY: dy || 0 };
}

export function cleanNum(v, lo, hi) {
  if (v === null || v === undefined || v === '') return null;
  const f = Number(v);
  if (!Number.isFinite(f) || f < lo || f > hi) return null;
  return f;
}

/**
 * 算「缩放到多大、画在 198×198 图标的哪个位置、底色用哪个」。
 * 与 make_icon.py 的 window(scaled, cx, cy) 等价：把缩放后的图按 (cx, cy) 对准图标中心，
 * 裁切起点取整（round），所以 drawX = -pyRound(cx - ICON/2)。
 *
 * @param {string} category
 * @param {{width?:number,height?:number,bbox?:{x0:number,y0:number,x1:number,y1:number},zoom?:number|string|null,ratio?:number|string|null}} opts
 */
export function computeLayout(category, opts = {}) {
  if (category === 'background') {
    return { bg: null, scaledW: ICON, scaledH: ICON, drawX: 0, drawY: 0 };
  }
  if (category === 'hair') {
    const base = 750;
    const zoom = cleanNum(opts.zoom, 0.2, 3.0) || HAIR_ZOOM;
    const s = (ICON / base) * zoom;
    const scaled = pyRound(base * s);
    const cx = scaled / 2;
    const cy = ICON / 2;
    return {
      bg: CATEGORY_BG.hair,
      scaledW: scaled,
      scaledH: scaled,
      ...cropOffset(cx, cy)
    };
  }
  const width = opts.width || 0;
  const height = opts.height || 0;
  const bbox = opts.bbox;
  const zoom = cleanNum(opts.zoom, 0.2, 3.0);
  if (category === 'clothes') {
    if (!bbox) throw new Error('缺少内容边界');
    const w = bbox.x1 - bbox.x0;
    const h = bbox.y1 - bbox.y0;
    const s = zoom ? (ICON / width) * zoom : Math.min(W_MAX / w, H_MAX / h);
    const scaledW = pyRound(width * s);
    const scaledH = pyRound(height * s);
    const bx = ((bbox.x0 + bbox.x1) / 2) * s;
    const by = bbox.y1 * s - ICON / 2;
    return {
      bg: CATEGORY_BG.clothes,
      scaledW,
      scaledH,
      ...cropOffset(bx, by)
    };
  }
  if (category === 'skin') {
    const z = zoom || ZOOM_DEFAULT.skin;
    const s = (ICON / width) * z;
    const scaledW = pyRound(width * s);
    const scaledH = pyRound(height * s);
    const cx = scaledW / 2;
    const cy = scaledH - ICON / 2;
    return {
      bg: CATEGORY_BG.skin,
      scaledW,
      scaledH,
      ...cropOffset(cx, cy)
    };
  }
  if (category === 'face' || category === 'small') {
    if (!bbox) throw new Error('缺少内容边界');
    const ratio = cleanNum(opts.ratio, 0.05, 1.0) || DEFAULT_RATIO;
    const s = (ICON * ratio) / (bbox.x1 - bbox.x0);
    const scaledW = pyRound(width * s);
    const scaledH = pyRound(height * s);
    const cx = ((bbox.x0 + bbox.x1) / 2) * s;
    const cy = ((bbox.y0 + bbox.y1) / 2) * s;
    return {
      bg: CATEGORY_BG[category],
      scaledW,
      scaledH,
      ...cropOffset(cx, cy)
    };
  }
  throw new Error(`未知图标类别: ${category}`);
}
