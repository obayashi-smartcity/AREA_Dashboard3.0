/**
 * Area Dashboard 3.0 ── 富山 3エリア スポット分析 API（Google Apps Script）
 *
 * 役割
 *   1. データ配信 : Drive 上の toyama_spots_app.json を読み、そのまま返す（JSON 1ファイルの一括読込が最速）
 *   2. 分類 API   : 指定したジャンルごとに、当てはまるカテゴリ（業種）を Azure OpenAI（AZURE_MODEL）で集める（適合度 2〜5 付き）
 *   3. 画面配信   : このプロジェクトの index.html を Web アプリとして表示する（推奨の使い方）
 *
 * スクリプトプロパティ（[プロジェクトの設定] → [スクリプト プロパティ]）
 *   AZURE_API_KEY_LUNA : 必須。Azure OpenAI の API キー（プロパティ名は AZURE_MODEL.secret）
 *   DAILY_LIMIT    : 任意。1日（日本時間）あたりの Azure OpenAI 呼び出し回数の上限。未設定なら上限なし
 *   REASONING_EFFORT : 任意。推論の深さ（none／low／medium など）。未設定なら none（最速）。default と書くと送らない
 *   DATA_FILE_ID   : 任意。toyama_spots_app.json の Drive ファイルID（未設定なら DEFAULT_DATA_FILE_ID）
 *   HTML_FILE_ID   : 任意。画面に使う HTML の Drive ファイルID（未設定なら HTML_FOLDER_ID 内の最新の index.html）
 *   HTML_FOLDER_ID : 任意。画面の index.html を置くフォルダ（未設定なら DEFAULT_HTML_FOLDER_ID ＝ 6_Deployment）
 *   API_TOKEN      : 任意。外部の HTML から fetch で呼ぶ場合の合言葉。設定すると token が一致しない要求を拒否する
 *
 * 呼び出し方
 *   - GAS の Web アプリとして index.html を開く場合 : google.script.run.getAppData() / classifyCategories(payload)
 *   - 外部の HTML（GitHub Pages など）から呼ぶ場合   : GET  ?action=data&token=...
 *                                                    POST {action:'classify', token, genres, categories}（Content-Type: text/plain）
 */

// 分類に使うモデル（Azure OpenAI）。API キーはスクリプトプロパティ secret に入れる
const AZURE_MODEL = {
  name: 'gpt-6-luna',
  deployment: 'gpt-6-luna',
  endpoint: 'https://uhr65-mkgfgxtk-eastus2.openai.azure.com',
  api_version: '2025-04-01-preview',
  secret: 'AZURE_API_KEY_LUNA'
};
const DEFAULT_DATA_FILE_ID = '1c88AayTFsCW_UFts9arM3eK9DxIdTZZk'; // 5_2_Datamart/toyama_spots_app.json（DATA_FILE_ID 未設定のとき使う）
const DEFAULT_HTML_FOLDER_ID = '1247Lm_I8MhEf-m98_TPkpzmxqHmJp88h'; // 6_Deployment。この中の最新の index.html を画面として使う
const BATCH_SIZE = 50;         // 1回の API 呼び出しで分類するカテゴリ数（小さいほど1回の応答が短く速い）
const PARALLEL = 20;           // 同時に投げる API 呼び出し数
const DEFAULT_REASONING_EFFORT = 'none'; // 推論なしで速く返す。スクリプトプロパティ REASONING_EFFORT で low などに変えられる（default と書くと送らない）
const MAX_CATEGORIES = 3000;
const MAX_GENRES = 40;
const CACHE_KEY = 'appdata_v1';
const CACHE_SECONDS = 6 * 60 * 60;
const CACHE_CHUNK = 90 * 1000; // CacheService の1値は 100KB まで

/* ---------- Web アプリの入口 ---------- */

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'data') {
    try {
      checkToken_(e.parameter.token);
      return ContentService.createTextOutput(getAppData()).setMimeType(ContentService.MimeType.JSON);
    } catch (err) {
      return json_({ error: String(err && err.message || err) });
    }
  }
  if (action === 'ping') {
    return json_({ ok: true, model: getModel_() });
  }
  return pageOutput_()
    .setTitle('Area Dashboard 3.0 | 富山 3エリア スポット分析')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken_(body.token);
    if (body.action === 'classify') return json_(classifyCategories(body));
    if (body.action === 'data') return ContentService.createTextOutput(getAppData()).setMimeType(ContentService.MimeType.JSON);
    return json_({ error: '不明な action です: ' + body.action });
  } catch (err) {
    return json_({ error: String(err && err.message || err) });
  }
}

/**
 * 画面の HTML。HTML_FILE_ID があればそのファイル、無ければ 6_Deployment の最新の index.html を使う。
 * HTML を直すときは、6_Deployment の index.html を差し替えるだけでよい（再デプロイ不要）。
 */
function pageOutput_() {
  const id = prop_('HTML_FILE_ID', false);
  let file = id ? DriveApp.getFileById(id) : null;
  if (!file) {
    const it = DriveApp.getFolderById(prop_('HTML_FOLDER_ID', false) || DEFAULT_HTML_FOLDER_ID).getFilesByName('index.html');
    while (it.hasNext()) {
      const f = it.next();
      if (!f.isTrashed() && (!file || f.getLastUpdated() > file.getLastUpdated())) file = f;
    }
  }
  if (!file) return HtmlService.createHtmlOutputFromFile('index');
  return HtmlService.createHtmlOutput(file.getBlob().getDataAsString('UTF-8'));
}

/* ---------- 1. データ配信 ---------- */

/** toyama_spots_app.json の中身を文字列で返す（6時間キャッシュ） */
function getAppData() {
  const cached = readCache_();
  if (cached) return cached;
  const id = prop_('DATA_FILE_ID', false) || DEFAULT_DATA_FILE_ID;
  const text = DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8');
  writeCache_(text);
  return text;
}

/** データファイルを差し替えたときに実行する */
function clearDataCache() {
  const cache = CacheService.getScriptCache();
  const meta = cache.get(CACHE_KEY + '_n');
  if (meta) {
    const keys = [CACHE_KEY + '_n'];
    for (let i = 0; i < Number(meta); i++) keys.push(CACHE_KEY + '_' + i);
    cache.removeAll(keys);
  }
}

function readCache_() {
  const cache = CacheService.getScriptCache();
  const n = cache.get(CACHE_KEY + '_n');
  if (!n) return null;
  const keys = [];
  for (let i = 0; i < Number(n); i++) keys.push(CACHE_KEY + '_' + i);
  const parts = cache.getAll(keys);
  if (Object.keys(parts).length !== keys.length) return null;
  return keys.map(k => parts[k]).join('');
}

function writeCache_(text) {
  try {
    const cache = CacheService.getScriptCache();
    const obj = {};
    let n = 0;
    for (let i = 0; i < text.length; i += CACHE_CHUNK) obj[CACHE_KEY + '_' + (n++)] = text.slice(i, i + CACHE_CHUNK);
    obj[CACHE_KEY + '_n'] = String(n);
    cache.putAll(obj, CACHE_SECONDS);
  } catch (err) {
    console.warn('キャッシュに保存できませんでした: ' + err);
  }
}

/* ---------- 2. 分類 API ---------- */

/**
 * ジャンルごとに、当てはまるカテゴリだけを集める（1つのカテゴリが複数のジャンルに入ってもよい）。
 * ChatGPT には適合度（2〜5）を付けさせ、どこまで採用するか（Recall / Precision）は画面側で決める。
 * @param {{genres: Array<string|{name:string, description?:string}>,
 *          categories: Array<{code:string, name:string, middle?:string}>}} payload
 * @return {{matches: Array<{code:string, genre:string, score:number}>, model: string, batches: number, errors: string[], usage: Object}}
 */
function classifyCategories(payload) {
  const genres = normalizeGenres_(payload && payload.genres);
  const categories = (payload && payload.categories || []).filter(c => c && c.code && c.name);
  if (!genres.length) throw new Error('ジャンルを1つ以上入力してください');
  if (genres.length > MAX_GENRES) throw new Error('ジャンルは ' + MAX_GENRES + ' 個までです');
  if (!categories.length) throw new Error('分類するカテゴリがありません');
  if (categories.length > MAX_CATEGORIES) throw new Error('カテゴリは ' + MAX_CATEGORIES + ' 件までです');

  const apiKey = prop_(AZURE_MODEL.secret, true);
  const model = getModel_();
  const genreNames = genres.map(g => g.name);
  const validCodes = {};
  categories.forEach(c => { validCodes[c.code] = true; });
  const batches = [];
  for (let i = 0; i < categories.length; i += BATCH_SIZE) batches.push(categories.slice(i, i + BATCH_SIZE));
  const quota = reserveDailyQuota_(batches.length); // 上限を超えるときはここで止める

  const seen = {};
  const matches = [];
  const errors = [];
  const usage = { prompt_tokens: 0, completion_tokens: 0 };

  const effort = reasoningEffort_();
  for (let i = 0; i < batches.length; i += PARALLEL) {
    const group = batches.slice(i, i + PARALLEL);
    const responses = fetchWithRetry_(group.map(b => buildRequest_(apiKey, genres, b, effort)));
    // モデルが reasoning_effort を受け付けない場合は、付けずに1回だけ送り直す
    const badIdx = [];
    responses.forEach((r, k) => { if (r.getResponseCode() === 400 && /reasoning/i.test(r.getContentText())) badIdx.push(k); });
    if (badIdx.length) {
      addDailyUsage_(badIdx.length);
      const again = fetchWithRetry_(badIdx.map(k => buildRequest_(apiKey, genres, group[k], '')));
      badIdx.forEach((k, n) => { responses[k] = again[n]; });
    }
    responses.forEach((res, j) => {
      const label = 'バッチ' + (i + j + 1);
      const batch = group[j];
      const code = res.getResponseCode();
      const text = res.getContentText();
      if (code !== 200) { errors.push(label + ': HTTP ' + code + ' ' + text.slice(0, 200)); return; }
      try {
        const body = JSON.parse(text);
        if (body.usage) {
          usage.prompt_tokens += body.usage.prompt_tokens || 0;
          usage.completion_tokens += body.usage.completion_tokens || 0;
        }
        const parsed = JSON.parse(body.choices[0].message.content);
        // 出力を短くするため、カテゴリとジャンルは番号で返させている：{"m":[[カテゴリ番号, ジャンル番号, 適合度], ...]}
        (parsed.m || []).forEach(row => {
          if (!Array.isArray(row) || row.length < 3) return;
          const cat = batch[Number(row[0]) - 1];
          const genre = genreNames[Number(row[1]) - 1];
          if (!cat || !genre || !validCodes[cat.code]) return;
          const score = Math.max(1, Math.min(5, Math.round(Number(row[2]) || 0)));
          const key = cat.code + '\t' + genre;
          if (score < 2 || seen[key]) return;
          seen[key] = true;
          matches.push({ code: cat.code, genre: genre, score: score });
        });
      } catch (err) {
        errors.push(label + ': 応答を読み取れませんでした ' + err);
      }
    });
  }
  return { matches: matches, model: model, batches: batches.length, errors: errors, usage: usage, genres: genreNames, quota: quota };
}

function normalizeGenres_(list) {
  const out = [];
  (list || []).forEach(g => {
    const name = String(typeof g === 'string' ? g : (g && g.name) || '').trim();
    const description = String((g && g.description) || '').trim();
    if (name && !out.some(o => o.name === name)) out.push({ name: name, description: description });
  });
  return out;
}

function buildRequest_(apiKey, genres, batch, effort) {
  const genreText = genres.map((g, i) => (i + 1) + '\t' + g.name + (g.description ? '（補足：' + g.description + '）' : '')).join('\n');
  const catText = batch.map((c, i) => [i + 1, c.name, c.middle || ''].join('\t')).join('\n');
  const system =
    'あなたは日本の業種・施設分類の専門家です。タウンページの業種カテゴリの一覧から、指定された各ジャンルに当てはまるカテゴリを集めます。' +
    '1つのカテゴリが複数のジャンルに当てはまってもかまいません。どのジャンルにも当てはまらないカテゴリは出力しません。' +
    '当てはまるものには適合度を付けます。5：ジャンルの典型で明確に該当、4：該当する、3：おおむね該当（業態の一部が該当）、2：関連はあるが周辺的。' +
    '関連のないもの（1 以下）は出力しません。後で利用者が採用の基準を選ぶので、2 も漏らさず出力してください。' +
    'カテゴリとジャンルは名前ではなく、一覧の先頭の番号で答えます。' +
    '出力は JSON のみで、形式は {"m":[[カテゴリ番号,ジャンル番号,適合度],...]} です（例：{"m":[[1,2,5],[4,1,3]]}）。説明は書きません。';
  const user =
    '## ジャンル（番号\tジャンル名）\n' + genreText +
    '\n\n## カテゴリ（番号\tカテゴリ名\tタウンページ中分類）\n' + catText;
  const body = {
    response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
  };
  if (effort) body.reasoning_effort = effort;
  // Azure OpenAI はデプロイ名でモデルが決まるため、model・temperature は送らない（モデルによっては temperature を受け付けない）
  return {
    url: AZURE_MODEL.endpoint + '/openai/deployments/' + encodeURIComponent(AZURE_MODEL.deployment) +
         '/chat/completions?api-version=' + encodeURIComponent(AZURE_MODEL.api_version),
    method: 'post',
    contentType: 'application/json',
    headers: { 'api-key': apiKey },
    muteHttpExceptions: true,
    payload: JSON.stringify(body)
  };
}

/** 推論の深さ。スクリプトプロパティ REASONING_EFFORT があればそれを使う（default と書くと送らない） */
function reasoningEffort_() {
  const v = String(prop_('REASONING_EFFORT', false) || DEFAULT_REASONING_EFFORT).trim();
  return v === 'default' ? '' : v;
}

/** 429 / 5xx のときだけ、少し待って1回やり直す */
function fetchWithRetry_(requests) {
  const responses = UrlFetchApp.fetchAll(requests);
  const retryIdx = [];
  responses.forEach((r, i) => { const c = r.getResponseCode(); if (c === 429 || c >= 500) retryIdx.push(i); });
  if (retryIdx.length) {
    addDailyUsage_(retryIdx.length); // やり直した分も使用回数に数える
    Utilities.sleep(3000);
    const again = UrlFetchApp.fetchAll(retryIdx.map(i => requests[i]));
    retryIdx.forEach((idx, k) => { responses[idx] = again[k]; });
  }
  return responses;
}

/* ---------- 共通 ---------- */

function getModel_() {
  return AZURE_MODEL.name;
}

/* ---------- 1日あたりの上限（DAILY_LIMIT） ---------- */

/**
 * これから行う呼び出し回数 n を、今日の使用回数に先に足す。上限を超える場合は何も足さずに止める。
 * 同時に実行されても数がずれないよう、スクリプトロックをかけて数える。
 * @return {{date: string, used: number, limit: number|null, remaining: number|null}}
 */
function reserveDailyQuota_(n) {
  const limitText = prop_('DAILY_LIMIT', false);
  const limit = limitText ? Number(limitText) : null;
  if (limitText && !(limit >= 0)) throw new Error('DAILY_LIMIT は 0 以上の数で設定してください（現在：' + limitText + '）');
  const date = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const key = 'USAGE_' + date;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getScriptProperties();
    const used = Number(props.getProperty(key) || 0);
    if (limit !== null && used + n > limit) {
      throw new Error('本日の利用上限（DAILY_LIMIT＝' + limit + ' 回）に達するため実行しません。本日の使用 ' + used +
                      ' 回、今回の必要 ' + n + ' 回。明日以降に実行するか、DAILY_LIMIT を見直してください。');
    }
    props.setProperty(key, String(used + n));
    // 前日以前の記録は消す
    Object.keys(props.getProperties()).forEach(k => { if (k.indexOf('USAGE_') === 0 && k !== key) props.deleteProperty(k); });
    return { date: date, used: used + n, limit: limit, remaining: limit === null ? null : limit - used - n };
  } finally {
    lock.releaseLock();
  }
}

/** 上限の確認をせずに使用回数だけ足す（やり直しの分） */
function addDailyUsage_(n) {
  const key = 'USAGE_' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getScriptProperties();
    props.setProperty(key, String(Number(props.getProperty(key) || 0) + n));
  } finally {
    lock.releaseLock();
  }
}

/** 今日の使用回数を確認する（エディタから実行） */
function showDailyUsage() {
  const date = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  console.log(date + ' の使用回数：' + (prop_('USAGE_' + date, false) || 0) + ' 回 / 上限：' + (prop_('DAILY_LIMIT', false) || 'なし'));
}

function prop_(key, required) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  if (required && !v) throw new Error('スクリプトプロパティ ' + key + ' が設定されていません');
  return v;
}

function checkToken_(token) {
  const expected = prop_('API_TOKEN', false);
  if (expected && token !== expected) throw new Error('API_TOKEN が一致しません');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 初回の動作確認用（エディタから実行して権限を承認する） */
function testSetup() {
  const data = JSON.parse(getAppData());
  console.log('データ読込OK: カテゴリ ' + data.categories.length + ' 種 / スポット ' + data.spots.length + ' 件');
  const r = classifyCategories({
    genres: ['飲食', '買い物', '行政'],
    categories: [{ code: 'T0105000', name: 'アイスクリーム', middle: '調味料・飲料・嗜好品・氷・氷菓子' },
                 { code: 'T8910100', name: '市区町村機関', middle: '官公庁' }]
  });
  console.log('分類APIテスト: ' + JSON.stringify(r));
}
