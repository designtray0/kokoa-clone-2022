'use strict';

/**
 * 12.17 와인 리스트 — 시음 기록 ↔ 노션 DB 동기화 API (Vercel Serverless Function)
 *
 *   GET  /api/reviews
 *     → { ok, reviews: { "1": { "승한": { buy, rating, note } }, ... }, count, updatedAt }
 *
 *   POST /api/reviews
 *     body: { wineNo: 1..9, name: "승한", buy: "yes"|"mid"|"no"|null,
 *             rating: 0..5, note: "…", delete?: true }
 *     → { ok, created?, deleted?, id?, wineNo, name, buy, rating, note }
 *
 * 환경변수
 *   NOTION_TOKEN   Notion Internal Integration Secret (wine-1217-sync)
 *   NOTION_DB_ID   와인모임 후기 데이터베이스 id (기본값: 4388382a-982f-81da-9108-f796a4ff9002)
 */

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';
const DEFAULT_DB_ID = '4388382a-982f-81da-9108-f796a4ff9002';

const NAMES = ['경열', '경윤', '남혁', '승한', '영선', '우성', '유영', '정민', '정환', '준용'];

/**
 * 웹페이지 카드 번호(1~9) → 노션 DB `와인` select 옵션명.
 * 노션 폼에서 만들어진 옵션 번호는 카드 번호와 다르다.
 *   카드 3 카스티요 데 아레산 = DB 옵션 5
 *   카드 4 브레드 앤 버터      = DB 옵션 3
 *   카드 5 베룰포              = DB 옵션 7
 *   카드 7 케이머스            = DB 옵션 8
 *   카드 8 오스틴 호프          = DB 옵션 4
 */
const WINE_TO_OPTION = {
  '1': '1. 루이 로드레 컬렉션 245',
  '2': '2. 아뚜알레 소비뇽 블랑',
  '3': '5. 카스티요 데 아레산',
  '4': '3. 브레드 앤 버터 리저브',
  '5': '7. 카스텔로 델 테라치오 베룰포',
  '6': '6. 투 핸즈 벨라스 가든',
  '7': '8. 케이머스 나파밸리',
  '8': '4. 비냐 데 오스틴',
  '9': '9. 프레시넷 코르동 네그로',
};
const OPTION_TO_WINE = Object.keys(WINE_TO_OPTION).reduce(function (acc, k) {
  acc[WINE_TO_OPTION[k]] = k;
  return acc;
}, {});

const BUY_TO_OPTION = { yes: '재구매 O', mid: '보통', no: '재구매 X' };
const OPTION_TO_BUY = { '재구매 O': 'yes', '보통': 'mid', '재구매 X': 'no' };

const STAR_OPTIONS = {
  '5': '★★★★★ (5점)',
  '4': '★★★★☆ (4점)',
  '3': '★★★☆☆ (3점)',
  '2': '★★☆☆☆ (2점)',
  '1': '★☆☆☆☆ (1점)',
};

function ratingFromStarOption(name) {
  if (typeof name !== 'string') return 0;
  var m = name.match(/★+/);
  var n = m ? m[0].length : 0;
  return n >= 1 && n <= 5 ? n : 0;
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function json(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function notionFetch(path, options) {
  var token = process.env.NOTION_TOKEN;
  if (!token) throw new Error('NOTION_TOKEN is not configured');
  var opts = options || {};
  var headers = Object.assign(
    {
      Authorization: 'Bearer ' + token,
      'Notion-Version': NOTION_VERSION,
    },
    opts.body ? { 'Content-Type': 'application/json' } : {},
    opts.headers || {}
  );
  var r = await fetch(NOTION_API + path, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  var text = await r.text();
  var data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (e) {
    data = { raw: text };
  }
  if (!r.ok) {
    var message = (data && (data.message || data.code)) || 'Notion API error';
    var err = new Error('Notion ' + r.status + ': ' + message);
    err.status = r.status;
    err.code = data && data.code;
    throw err;
  }
  return data;
}

function dbId() {
  return process.env.NOTION_DB_ID || DEFAULT_DB_ID;
}

async function listAllRows() {
  var results = [];
  var cursor = undefined;
  for (var i = 0; i < 20; i++) {
    var body = { page_size: 100 };
    if (cursor) body.start_cursor = cursor;
    var data = await notionFetch('/databases/' + dbId() + '/query', { method: 'POST', body: body });
    results = results.concat(data.results || []);
    if (!data.has_more || !data.next_cursor) break;
    cursor = data.next_cursor;
  }
  return results.filter(function (p) {
    return p && !p.archived && !p.in_trash;
  });
}

function plain(richArr) {
  if (!Array.isArray(richArr)) return '';
  return richArr
    .map(function (t) {
      return (t && (t.plain_text || (t.text && t.text.content))) || '';
    })
    .join('');
}

function parseRow(page) {
  var props = page.properties || {};
  var name = plain(props['닉네임'] && props['닉네임'].title).trim();
  if (NAMES.indexOf(name) < 0) return null;
  var wineOpt = (props['와인'] && props['와인'].select && props['와인'].select.name) || '';
  var wineNo = OPTION_TO_WINE[wineOpt];
  if (!wineNo) return null;
  var buyOpt = (props['재구매 의향'] && props['재구매 의향'].select && props['재구매 의향'].select.name) || '';
  var starOpt = (props['별점'] && props['별점'].select && props['별점'].select.name) || '';
  var note = plain(props['후기'] && props['후기'].rich_text);
  return {
    pageId: page.id,
    lastEdited: page.last_edited_time || '',
    wineNo: wineNo,
    name: name,
    buy: OPTION_TO_BUY[buyOpt] || null,
    rating: ratingFromStarOption(starOpt),
    note: note || '',
  };
}

function buildReviews(rows) {
  var parsed = rows.map(parseRow).filter(Boolean);
  parsed.sort(function (a, b) {
    return String(a.lastEdited).localeCompare(String(b.lastEdited));
  });
  var reviews = {};
  var byKey = {};
  parsed.forEach(function (r) {
    if (!reviews[r.wineNo]) reviews[r.wineNo] = {};
    reviews[r.wineNo][r.name] = { buy: r.buy, rating: r.rating, note: r.note };
    byKey[r.wineNo + '\u0000' + r.name] = r;
  });
  return { reviews: reviews, byKey: byKey, count: parsed.length, rows: parsed };
}

function normalizeRating(v) {
  var n = Number(v);
  if (!isFinite(n)) return 0;
  n = Math.round(n);
  if (n < 0) n = 0;
  if (n > 5) n = 5;
  return n;
}

function buildProperties(input) {
  var buy = input.buy;
  if (buy !== 'yes' && buy !== 'mid' && buy !== 'no') buy = null;
  var rating = normalizeRating(input.rating);
  var note = typeof input.note === 'string' ? input.note : '';
  if (note.length > 1900) note = note.slice(0, 1900);
  var props = {
    '와인': { select: { name: WINE_TO_OPTION[input.wineNo] } },
    '닉네임': { title: [{ text: { content: input.name } }] },
    '재구매 의향': { select: buy ? { name: BUY_TO_OPTION[buy] } : null },
    '별점': { select: rating > 0 ? { name: STAR_OPTIONS[String(rating)] } : null },
    '후기': { rich_text: note ? [{ text: { content: note } }] : [] },
    '마셨어요': { checkbox: true },
  };
  return { props: props, buy: buy, rating: rating, note: note };
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      resolve(req.body);
      return;
    }
    if (typeof req.body === 'string') {
      try {
        resolve(JSON.parse(req.body));
      } catch (e) {
        resolve({});
      }
      return;
    }
    var chunks = [];
    req.on('data', function (c) {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    });
    req.on('end', function () {
      var raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function handleGet(res) {
  var rows = await listAllRows();
  var built = buildReviews(rows);
  json(res, 200, {
    ok: true,
    reviews: built.reviews,
    count: built.count,
    updatedAt: new Date().toISOString(),
  });
}

async function handlePost(req, res) {
  var body;
  try {
    body = await readBody(req);
  } catch (e) {
    json(res, 400, { ok: false, error: 'invalid JSON body' });
    return;
  }
  var wineNo = String(body.wineNo === undefined || body.wineNo === null ? '' : body.wineNo);
  var name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!WINE_TO_OPTION[wineNo]) {
    json(res, 400, { ok: false, error: 'wineNo must be 1..9' });
    return;
  }
  if (NAMES.indexOf(name) < 0) {
    json(res, 400, { ok: false, error: 'unknown name' });
    return;
  }

  var rows = await listAllRows();
  var built = buildReviews(rows);
  var key = wineNo + '\u0000' + name;
  var existing = built.byKey[key] || null;

  if (body.delete === true || body.delete === 'true') {
    var archived = 0;
    var targets = built.rows.filter(function (r) {
      return r.wineNo === wineNo && r.name === name;
    });
    for (var i = 0; i < targets.length; i++) {
      await notionFetch('/pages/' + targets[i].pageId, { method: 'PATCH', body: { archived: true } });
      archived++;
    }
    json(res, 200, { ok: true, deleted: true, archived: archived, wineNo: wineNo, name: name });
    return;
  }

  var out = buildProperties({ wineNo: wineNo, name: name, buy: body.buy, rating: body.rating, note: body.note });
  var page;
  var created = false;
  if (existing) {
    page = await notionFetch('/pages/' + existing.pageId, { method: 'PATCH', body: { properties: out.props } });
  } else {
    page = await notionFetch('/pages', {
      method: 'POST',
      body: { parent: { database_id: dbId() }, properties: out.props },
    });
    created = true;
  }
  json(res, 200, {
    ok: true,
    created: created,
    id: page && page.id,
    wineNo: wineNo,
    name: name,
    buy: out.buy,
    rating: out.rating,
    note: out.note,
  });
}

module.exports = async function handler(req, res) {
  setCors(res);
  var method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Content-Length', '0');
    res.end();
    return;
  }
  try {
    if (method === 'GET') {
      await handleGet(res);
      return;
    }
    if (method === 'POST') {
      await handlePost(req, res);
      return;
    }
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    json(res, 405, { ok: false, error: 'method not allowed' });
  } catch (e) {
    var status = e && e.status && e.status >= 400 && e.status < 600 ? 502 : 500;
    json(res, status, { ok: false, error: (e && e.message) || 'server error' });
  }
};
