/**
 * J.C.I.スクール予約：LINEログイン（スクールのGASに「新しいファイル」として足す）
 *
 *  入口ページ（GitHub Pages の school.html／LIFF）→ doPost でIDトークンを確かめる
 *   → 「会員」シートの「LINE ID」列にそのLINEの人がいれば、使い捨ての番号（5分）を返す
 *   → 入口ページが 予約ページ（…/exec?lt=番号）へ移動 → 予約ページが lineLogin で
 *      その番号を使い、この端末を「端末」列に足す（今までの会員コードのログインと同じ仕組み）
 *
 *  ・チャネルシークレットは使わない（LINEの検証APIは client_id＝チャネルIDだけで使える）
 *  ・「承認」の子だけログインできる（承認待ち・停止はログインさせない）
 *  ・きょうだいは1人ずつ：会員コードを入れた子にだけ LINE ID を付ける
 */

const LINE_CHANNEL_ID = '2013180813';
const LINE_HEAD = 'LINE ID';
const LINE_TICKET_SEC = 300;   // 使い捨ての番号の有効時間（秒）
const LINE_DEV_SEC = 21600;    // この端末＝このLINEの人、を覚えておく時間（秒）。新規登録・会員コードのログインでLINE IDを付けるため

/** GitHub Pages の予約ページ（school.html）から呼ばれる */
function doPost(e) {
  let res;
  let p = {};
  try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) {}
  if (p.fn) {
    // 予約ページの google.script.run と同じ関数だけ（管理用の関数は呼べない）
    const fns = { getBookingData: getBookingData, registerMember: registerMember, loginMember: loginMember, book: book, cancelBooking: cancelBooking };
    try {
      if (!Object.prototype.hasOwnProperty.call(fns, p.fn)) throw new Error('使えない操作です');
      res = { result: fns[p.fn].apply(null, Array.isArray(p.args) ? p.args.slice(0, 6) : []) };
    } catch (err) {
      res = { error: String((err && err.message) || err) };
    }
  } else {
    try {
      res = lineApi_(p);
    } catch (err) {
      console.warn(err);
      res = { status: 'error', message: 'うまくいきませんでした。もう一度開き直してください' };
    }
  }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

/** LINEの検証APIでIDトークンを確かめて、LINEの userId を返す（だめなら ''） */
function lineVerify_(idToken) {
  if (!idToken || idToken.length > 4000) return '';
  // 同じIDトークンは10分だけ覚えておく（毎回LINEに聞きに行かないで速くする）
  const cache = CacheService.getScriptCache();
  const ck = 'lv_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken)).slice(0, 43);
  const hit = cache.get(ck);
  if (hit) return hit;
  const r = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post', payload: { id_token: idToken, client_id: LINE_CHANNEL_ID }, muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) return '';
  const j = JSON.parse(r.getContentText());
  if (j.iss !== 'https://access.line.me' || String(j.aud) !== LINE_CHANNEL_ID || !j.sub) return '';
  const left = Number(j.exp) * 1000 - Date.now();
  if (left > 30000) cache.put(ck, String(j.sub), Math.min(600, Math.floor(left / 1000) - 10));
  return String(j.sub);
}

/** 「LINE ID」の列（なければL列に作る。L1のメモは右の空いている列へ移す）。1から数えた列番号 */
function lineCol_(sh) {
  let w = Math.max(sh.getLastColumn(), MEM_HEAD.length);
  let head = sh.getRange(1, 1, 1, w).getDisplayValues()[0];
  let i = head.indexOf(LINE_HEAD);
  if (i >= 0) return i + 1;
  const c = memTrialCol_(sh) + 1; // 「体験済み」のすぐ右（今のシートならL列）
  w = Math.max(sh.getLastColumn(), c);
  head = sh.getRange(1, 1, 1, w).getDisplayValues()[0];
  const old = String(head[c - 1] || '').trim();
  if (old) {
    let to = c + 1;
    while (to <= w && String(head[to - 1] || '').trim()) to++;
    sh.getRange(1, to).setValue(old);
  }
  sh.getRange(1, c).setValue(LINE_HEAD).setFontWeight('bold').setBackground('#212121').setFontColor('#ffeb3b');
  sh.getRange(2, c, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
  return c;
}

/** 行番号 → その行に付いているLINE IDの配列 */
function lineIdsByRow_(sh, lc) {
  const out = {};
  if (sh.getLastRow() < 2) return out;
  sh.getRange(2, lc, sh.getLastRow() - 1, 1).getDisplayValues().forEach((r, i) => {
    out[i + 2] = String(r[0] || '').split(',').map(x => x.trim()).filter(Boolean);
  });
  return out;
}

/** その行にLINE IDを足す（父母など、1人の子に3つまで） */
function lineAddId_(sh, lc, ids, row, uid) {
  const cur = ids[row] || [];
  if (cur.indexOf(uid) >= 0) return;
  ids[row] = cur.concat([uid]).slice(-3);
  sh.getRange(row, lc).setValue(ids[row].join(','));
}

function lineTicket_(uid) {
  const t = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  CacheService.getScriptCache().put('lt_' + t, uid, LINE_TICKET_SEC);
  return t;
}

/**
 * p.action：
 *  'line' … このLINEの人がひもづいているか確かめる
 *  'link' … 選手の名前＋会員コードが合っていれば、その子にLINE IDを付ける（初回だけ）
 */
function lineApi_(p) {
  const uid = lineVerify_(String(p.idToken || ''));
  if (!uid) return { status: 'token_error' };
  const cache = CacheService.getScriptCache();
  if (p.action === 'boot') return lineBoot_(uid, p);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = memSheet_();
    const lc = lineCol_(sh);
    const ids = lineIdsByRow_(sh, lc);
    const all = readMembers_();
    if (p.action === 'link') {
      const fk = 'lf_' + uid, fails = Number(cache.get(fk) || 0);
      if (fails >= 5) return { status: 'error', message: '何度か違っていたため、10分ほどしてからお試しください' };
      const name = String(p.name || '').replace(/\s/g, ''), code = String(p.code || '').trim();
      const m = all.find(x => x.code === code && x.name.replace(/\s/g, '') === name);
      if (!m) { cache.put(fk, String(fails + 1), 600); return { status: 'error', message: '名前か会員コードが違います' }; }
      if (m.status === '停止') return { status: 'error', message: 'この会員は現在ご利用いただけません' };
      lineAddId_(sh, lc, ids, m.row, uid);
      if (m.status !== '承認') return { status: 'pending' };
    }
    const mine = all.filter(x => (ids[x.row] || []).indexOf(uid) >= 0);
    if (mine.some(x => x.status === '承認')) return { status: 'ok', ticket: lineTicket_(uid) };
    if (mine.some(x => x.status === '承認待ち')) return { status: 'pending' };
    // まだひもづいていない：会員コードを入れてもらう。新規登録する人のために番号も渡す（登録した子にLINE IDが付く）
    return { status: 'need_link', ticket: lineTicket_(uid) };
  } finally {
    lock.releaseLock();
  }
}

/**
 * GitHub Pages の予約ページをLINEから開いたとき：1回の通信で
 *  LINEの確認 → この端末を「承認」の子に結びつける → 日程を返す
 */
function lineBoot_(uid, p) {
  const dev = String(p.device || ''), cur = String(p.cur || '');
  if (!/^[A-Za-z0-9]{4,60}$/.test(dev)) return { status: 'error', message: 'このブラウザでは使えません' };
  CacheService.getScriptCache().put('ld_' + dev, uid, LINE_DEV_SEC); // 新規登録・会員コードのログインでLINE IDを付けるため
  let ok = [], pending = false;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = memSheet_();
    const ids = lineIdsByRow_(sh, lineCol_(sh));
    const mine = readMembers_().filter(x => (ids[x.row] || []).indexOf(uid) >= 0);
    ok = mine.filter(x => x.status === '承認');
    pending = mine.some(x => x.status === '承認待ち');
    ok.forEach(x => {
      if (x.devices.indexOf(dev) < 0) sh.getRange(x.row, 10).setValue(x.devices.concat([dev]).slice(-8).join(','));
    });
  } finally {
    lock.releaseLock();
  }
  if (ok.length) return { status: 'ok', data: getBookingData(dev, ok.some(x => x.code === cur) ? cur : ok[0].code) };
  if (pending) return { status: 'pending' };
  return { status: 'need_link', data: getBookingData(dev, cur) };
}

/** 予約ページ（…/exec?lt=番号）から呼ばれる：この端末を、そのLINEの人の「承認」の子に結びつける */
function lineLogin(ticket, device) {
  const t = String(ticket || ''), dev = String(device || '');
  if (!/^[A-Za-z0-9]{20,80}$/.test(t) || !/^[A-Za-z0-9]{4,60}$/.test(dev)) return { codes: [] };
  const cache = CacheService.getScriptCache();
  const uid = cache.get('lt_' + t);
  if (!uid) return { codes: [] };
  cache.remove('lt_' + t);
  cache.put('ld_' + dev, uid, LINE_DEV_SEC);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = memSheet_();
    const ids = lineIdsByRow_(sh, lineCol_(sh));
    const ok = readMembers_().filter(x => x.status === '承認' && (ids[x.row] || []).indexOf(uid) >= 0);
    ok.forEach(x => {
      if (x.devices.indexOf(dev) < 0) sh.getRange(x.row, 10).setValue(x.devices.concat([dev]).slice(-8).join(','));
    });
    return { codes: ok.map(x => x.code) };
  } finally {
    lock.releaseLock();
  }
}

/** LINEから開いた端末で、新規登録・会員コードのログインをしたら、その子にもLINE IDを付ける（ロックの中から呼ぶ） */
function lineLinkRowByDevice_(device, row) {
  try {
    const uid = CacheService.getScriptCache().get('ld_' + String(device || ''));
    if (!uid || !row) return;
    const sh = memSheet_();
    const lc = lineCol_(sh);
    lineAddId_(sh, lc, lineIdsByRow_(sh, lc), row, uid);
  } catch (e) { console.warn(e); }
}

/**
 * 取り消し：LINEで本人と確かめられた端末なら、自分の子（会員行にこのLINE IDがある子）の予約を取り消せる
 *  （ほかの家族の予約はだめ）。LINEから開くたびに「この端末＝このLINEの人」を6時間覚えている
 */
function lineNamesForDevice_(device) {
  try {
    const uid = CacheService.getScriptCache().get('ld_' + String(device || ''));
    if (!uid) return [];
    const sh = memSheet_();
    const ids = lineIdsByRow_(sh, lineCol_(sh));
    return readMembers_().filter(x => x.status !== '停止' && (ids[x.row] || []).indexOf(uid) >= 0).map(x => x.name);
  } catch (e) { console.warn(e); return []; }
}
