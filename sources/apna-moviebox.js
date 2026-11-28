// 5.4.74 (owner, Apna sources): MovieBox - films and episodes by TMDB id, original audio plus its dubs (Hindi first).
// TMDB gives the title and year; MovieBox's signed mobile API (HMAC-MD5 over the request) finds the title, its dubs,
// then per language the web play endpoint (MP4 / DASH), else the mobile play-info with host rotation. Each link says
// its language ("Hindi dub", or the title's original language).
// Fits the app's TV limits (2 fetches at once, 40 a run, 10 s): at most MAX_LANGS languages are asked, and the answer
// goes at DEADLINE_MS with what came by then.
var CryptoJS = require('crypto-js');

var HOSTS = [
  'https://api3.aoneroom.com', 'https://api6.aoneroom.com', 'https://api5.aoneroom.com', 'https://api4.aoneroom.com',
  'https://api7.aoneroom.com', 'https://api4sg.aoneroom.com', 'https://apig.inmoviebox.com', 'https://api.inmoviebox.com',
  'https://api-in.inmoviebox.com'
];
var KEY_DEFAULT = 'NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==';
var KEY_ALT = 'WHFuMm5uTzQxL0w5Mm8xaXVYaFNMSFRiWHZZNFo1Wlo2Mm04bVNMQQ==';
var APP_UA = 'com.community.mbox.in/50020130 (Linux; U; Android 14; en_IN; SM-S918B; Build/UD1A.230803.041; Cronet/145.0.7582.0)';
var REFERER = 'https://moviebox.ph/';
var H5_BASE = 'https://movie-box.co';
var H5_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36';
var TMDB_KEY = 'e6333b32409e02a4a6eba6fb7ff866bb';
var TMDB_HOSTS = ['https://api.themoviedb.org/3/', 'https://api.tmdb.org/3/'];
var MAX_LANGS = 3;
var DEADLINE_MS = 8500;
var LANG_NAMES = { en: 'English', hi: 'Hindi', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', bn: 'Bengali', mr: 'Marathi',
  pa: 'Punjabi', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', fa: 'Persian',
  he: 'Hebrew', ar: 'Arabic', tr: 'Turkish', ru: 'Russian', pt: 'Portuguese', th: 'Thai', id: 'Indonesian' };

function keyOf(b64) { return CryptoJS.enc.Base64.parse(CryptoJS.enc.Base64.parse(b64).toString(CryptoJS.enc.Utf8)); }
var SECRET_DEFAULT = keyOf(KEY_DEFAULT);
var SECRET_ALT = keyOf(KEY_ALT);
var DEVICE_ID = (function () { var s = ''; for (var i = 0; i < 32; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)]; return s; })();
var CLIENT_INFO = JSON.stringify({
  package_name: 'com.community.mbox.in', version_name: '4.0.03.0920.03', version_code: 50020130, os: 'android', os_version: '14',
  device_id: DEVICE_ID, install_store: 'official', gaid: '1b2212c1-dadf-43c3-a0c8-bd6ce48ae22d', brand: 'samsung', model: 'SM-S918B',
  system_language: 'en', net: 'NETWORK_WIFI', region: 'IN', timezone: 'Asia/Calcutta', sp_code: ''
});

function md5Hex(s) { return CryptoJS.MD5(s).toString(CryptoJS.enc.Hex); }
function dec(s) { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { return s; } }
function b64UrlDecode(s) {
  var b = s.replace(/-/g, '+').replace(/_/g, '/');
  while (b.length % 4) b += '=';
  return CryptoJS.enc.Base64.parse(b).toString(CryptoJS.enc.Utf8);
}

// ---- signing: METHOD, accept, content type, body length, time, body md5, path?sorted query ----
function canonical(method, contentType, url, body, ts) {
  var m = url.match(/^https?:\/\/[^/?#]+([^?#]*)(?:\?([^#]*))?/i);
  var path = (m && m[1]) || '/';
  var pairs = ((m && m[2]) || '').split('&').filter(Boolean).map(function (p) {
    var i = p.indexOf('=');
    return i < 0 ? [dec(p), ''] : [dec(p.slice(0, i)), dec(p.slice(i + 1))];
  });
  var keys = [];
  pairs.forEach(function (p) { if (keys.indexOf(p[0]) < 0) keys.push(p[0]); });
  keys.sort();
  var query = keys.map(function (k) {
    return pairs.filter(function (p) { return p[0] === k; }).map(function (p) { return k + '=' + p[1]; }).join('&');
  }).join('&');
  var len = '', hash = '';
  if (body != null) { var w = CryptoJS.enc.Utf8.parse(body); len = String(w.sigBytes); hash = md5Hex(w); }
  return method + '\napplication/json\n' + contentType + '\n' + len + '\n' + ts + '\n' + hash + '\n' + (query ? path + '?' + query : path);
}

function headersFor(url, o) {
  var method = o.method || 'GET';
  var ts = Date.now();
  var ct = method === 'POST' ? 'application/json; charset=utf-8' : 'application/json';
  var sig = CryptoJS.HmacMD5(canonical(method, ct, url, o.body != null ? o.body : null, ts), o.alt ? SECRET_ALT : SECRET_DEFAULT).toString(CryptoJS.enc.Base64);
  var h = {
    'User-Agent': APP_UA, Accept: 'application/json', 'Content-Type': ct,
    'x-client-token': ts + ',' + md5Hex(String(ts).split('').reverse().join('')),
    'x-tr-signature': ts + '|2|' + sig, 'x-client-info': CLIENT_INFO, 'x-client-status': '0'
  };
  if (o.details) h['x-play-mode'] = '2';
  if (o.playback) h['x-play-mode'] = '1';
  if (o.token) h.authorization = 'Bearer ' + o.token;
  return h;
}

// ---- token (kept while the runtime lives) and calls with host rotation ----
var token = null;
var goodHost = null;
function tokenOk(t) {
  if (!t) return false;
  try { return Number(JSON.parse(b64UrlDecode(t.split('.')[1])).exp) * 1000 > Date.now() + 60000; } catch (e) { return false; }
}
function hosts() { return goodHost ? [goodHost].concat(HOSTS.filter(function (h) { return h !== goodHost; })) : HOSTS; }

async function getToken() {
  if (tokenOk(token)) return token;
  var hs = hosts().slice(0, 3);
  for (var i = 0; i < hs.length; i++) {
    var url = hs[i] + '/wefeed-mobile-bff/tab/ranking-list?tabId=0&categoryType=4516404531735022304&page=1&perPage=1';
    try {
      var r = await fetch(url, { headers: headersFor(url, {}) });
      var m = (r.headers.get('x-user') || '').match(/"token"\s*:\s*"([^"]+)"/);
      if (m && tokenOk(m[1])) { token = m[1]; goodHost = hs[i]; return token; }
    } catch (e) {}
  }
  return null;
}

// o.accept(json) → 'ok' | 'reject' (an answer other hosts would repeat) | 'fallback' (keep, but try one more host).
async function call(path, o) {
  o = o || {};
  var tok = await getToken();
  var fallback = null, rejects = 0, hs = hosts().slice(0, 4);
  for (var i = 0; i < hs.length && rejects < 2; i++) {
    var url = hs[i] + path;
    for (var alt = 0; alt < 2; alt++) {
      try {
        var r = await fetch(url, {
          method: o.method || 'GET',
          headers: headersFor(url, { method: o.method, body: o.method === 'POST' ? o.body || '' : null, alt: alt === 1, details: o.details, playback: o.playback, token: tok }),
          body: o.method === 'POST' ? o.body || '' : undefined
        });
        var text = (await r.text()).trim();
        if (text.charAt(0) !== '{') continue;
        var json = JSON.parse(text);
        if (!json || json.code !== 0) continue;
        var verdict = o.accept ? o.accept(json) : 'ok';
        if (verdict === 'reject') { rejects++; break; }
        if (verdict === 'fallback') { if (!fallback) fallback = json; rejects++; break; }
        goodHost = hs[i];
        return json;
      } catch (e) {}
    }
  }
  return fallback;
}

// ---- links ----
function broken(u) { return u.indexOf('b164fbfb43477929') >= 0 || u.indexOf('macdn.aoneroom.com/other/') >= 0; }
function formatOf(url, declared) {
  var d = String(declared || '').toUpperCase();
  if (d === 'DASH' || /\.mpd(\?|$)|\/dash\//.test(url)) return 'dash';
  if (d === 'HLS' || /\.m3u8(\?|$)/.test(url)) return 'hls';
  return 'mp4';
}
// "1080" / "1080P" / "720,1080" → the top height.
function qn(r) {
  return String(r || '').split(',').reduce(function (m, x) { return Math.max(m, parseInt(x.replace(/\D/g, ''), 10) || 0); }, 0);
}

// The play-info address behind a signed cookie (a DASH manifest), else the address given.
function realUrl(raw, signCookie) {
  var c = signCookie ? String(signCookie).trim().replace(/;$/, '') : '';
  try {
    if (c.indexOf('urlprefix=') >= 0) {
      var d = b64UrlDecode(c.split('urlprefix=')[1].split(';')[0].split(':sign=')[0]).trim();
      if (d.indexOf('http') === 0) return (d.slice(-1) === '/' ? d : d + '/') + 'index.mpd';
    }
    if (c.indexOf('CloudFront-Policy=') >= 0) {
      var b = c.split('CloudFront-Policy=')[1].split(';')[0].replace(/-/g, '+').replace(/_/g, '/').replace(/~/g, '=');
      var res = JSON.parse(CryptoJS.enc.Base64.parse(b).toString(CryptoJS.enc.Utf8)).Statement[0].Resource;
      if (res && res.indexOf('http') === 0) {
        var star = res.lastIndexOf('*');
        var base = res.slice(0, star < 0 ? res.length - 1 : star);
        return (base.slice(-1) === '/' ? base : base + '/') + 'index.mpd';
      }
    }
  } catch (e) {}
  return raw;
}

// "hindi dub" → "Hindi dub", "ptbr dub" → "Portuguese dub", "esla dub" → "Spanish dub"; an unknown label stays.
function dubLabel(raw) {
  var s = String(raw || '').trim().replace(/\bpt[-_ ]?br\b/i, 'Portuguese').replace(/\b(esla|latam|latino)\b/i, 'Spanish');
  for (var k in LANG_NAMES) if (new RegExp('\\b' + LANG_NAMES[k] + '\\b', 'i').test(s)) return LANG_NAMES[k] + (/dub/i.test(s) ? ' dub' : '');
  return s || 'Dub';
}

// ---- TMDB ----
async function tmdbOf(type, id) {
  for (var i = 0; i < TMDB_HOSTS.length; i++) {
    try {
      var r = await fetch(TMDB_HOSTS[i] + type + '/' + id + '?api_key=' + TMDB_KEY);
      if (r.ok) return await r.json();
    } catch (e) {}
  }
  return null;
}

// ---- the title on MovieBox ----
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function stripTags(t) { return norm(String(t).replace(/\[[^\]]*\]/g, ' ').replace(/\bS\d+(\s*-\s*S?\d+)?\b/gi, ' ')); }

async function findSubject(title, year, type, season, episode) {
  var j = await call('/wefeed-mobile-bff/subject-api/search/v2', { method: 'POST', body: JSON.stringify({ page: 1, perPage: 20, keyword: title, restrictKid: 1 }) });
  var subjects = [];
  ((j && j.data && j.data.results) || []).forEach(function (g) { (g.subjects || []).forEach(function (s) { subjects.push(s); }); });
  var want = type === 'movie' ? 1 : 2;
  if (type === 'tv') {
    // Seasons may be split ("Title S2" / "Title [Hindi]"): the plain-named one whose seasons hold the episode.
    var base = norm(title), seen = {}, cands = [];
    subjects.forEach(function (s) {
      if (s.subjectType !== 2 || stripTags(s.title) !== base || seen[s.subjectId]) return;
      seen[s.subjectId] = true;
      cands.push(s);
    });
    cands.sort(function (a, b) { return Number(/\[/.test(String(a.title))) - Number(/\[/.test(String(b.title))); });
    var hits = await Promise.all(cands.slice(0, 3).map(function (c) {
      return call('/wefeed-mobile-bff/subject-api/season-info?subjectId=' + c.subjectId, { details: true }).then(function (si) {
        return ((si && si.data && si.data.seasons) || []).some(function (x) { return Number(x.se) === season && Number(x.maxEp) >= episode; });
      });
    }));
    var at = hits.indexOf(true);
    if (at >= 0) return cands[at];
  }
  var best = null, bestScore = 0;
  subjects.forEach(function (s) {
    if (s.subjectType !== want) return;
    var t = norm(s.title), y = String(s.year || String(s.releaseDate || '').slice(0, 4) || ''), score = 0;
    if (t === norm(title)) score += 50;
    else if (t.indexOf(norm(title)) >= 0 || norm(title).indexOf(t) >= 0) score += 15;
    if (year && y && year === y) score += 35;
    if (score > bestScore) { bestScore = score; best = s; }
  });
  return bestScore >= 40 ? best : null;
}

function detailPathOf(d) {
  return (d && d.subject && d.subject.detailPath) || (d && d.detailPath) || (String((d && d.detailUrl) || '').split('/').pop().split('?')[0]) || '';
}

function h5Referer(path, id) { return H5_BASE + '/movies/' + path + '?id=' + id + '&type=/movie/detail&detailSe=&detailEp=&lang=en'; }

async function h5Play(id, se, ep, path) {
  var tok = await getToken();
  var url = H5_BASE + '/wefeed-h5api-bff/subject/play?subjectId=' + id + '&se=' + se + '&ep=' + ep + '&detailPath=' + encodeURIComponent(path) +
    '&streamSignType=1&supportCodecs%5Bhevc%5D=1&supportCodecs%5Bh264%5D=1';
  var h = { 'User-Agent': H5_UA, Origin: H5_BASE, Referer: h5Referer(path, id), Accept: 'application/json', 'x-client-info': '{"timezone":"Asia/Calcutta"}',
    'x-request-lang': 'en', 'x-vip-restrict': '0', 'x-no-high-risk-restrict': '0', 'x-source': '' };
  if (tok) h.Authorization = 'Bearer ' + tok;
  try {
    var text = (await (await fetch(url, { headers: h })).text()).trim();
    return text.charAt(0) === '{' ? JSON.parse(text).data || null : null;
  } catch (e) { return null; }
}

// The direct files the title's detail lists (an episode's own only); bcdn wants the app's agent and no Referer.
function detectorLinks(detectors, type, se, ep, lang, sid) {
  var out = [];
  (detectors || []).forEach(function (det) {
    ((det && det.resolutionList) || []).forEach(function (v) {
      var url = String((v && v.resourceLink) || '');
      if (!url || url.indexOf('magnet:') === 0 || broken(url)) return;
      if (type === 'tv' && v.se != null && v.ep != null && (Number(v.se) !== se || Number(v.ep) !== ep)) return;
      out.push({ url: url, format: formatOf(url), q: qn(v.resolution), lang: lang, sid: sid, headers: { 'User-Agent': APP_UA } });
    });
  });
  return out;
}

// One language's links into [out]; a language with no detail path (looked up once) goes to play-info.
async function scrapeOne(s, type, se, ep, out) {
  if (s.path === undefined) {
    var dd = await call('/wefeed-mobile-bff/subject-api/get?subjectId=' + s.id, { details: true });
    s.path = detailPathOf(dd && dd.data);
  }
  var got = 0;
  if (s.path) {
    var h5 = await h5Play(s.id, se, ep, s.path);
    ((h5 && h5.streams) || []).forEach(function (st) {
      var url = String(st.url || '');
      if (!url || broken(url)) return;
      out.push({ url: url, format: formatOf(url, st.format), q: qn(st.resolutions), lang: s.lang, sid: s.id,
        headers: { Referer: H5_BASE + '/', 'User-Agent': H5_UA } });
      got++;
    });
    ((h5 && h5.dash) || []).forEach(function (d) {
      var url = String(d.url || '');
      if (!url || broken(url)) return;
      var cookie = d.signCookie ? String(d.signCookie).trim().replace(/;$/, '') : '';
      var headers = { Origin: H5_BASE, Referer: h5Referer(s.path, s.id), 'User-Agent': H5_UA };
      if (cookie) { headers.Cookie = cookie; headers[String(d.signHeaderKey || 'X-MB-Token')] = cookie; }
      out.push({ url: url, format: 'dash', q: qn(d.resolutions), lang: s.lang, sid: s.id, headers: headers });
      got++;
    });
    if (got) return;
  }
  var j = await call('/wefeed-mobile-bff/subject-api/play-info?subjectId=' + s.id + '&se=' + se + '&ep=' + ep, {
    playback: true,
    accept: function (json) {
      var list = (json.data && json.data.streams) || [];
      if (!list.length || list.every(function (x) { return broken(realUrl(String(x.url || ''), x.signCookie)); })) return 'reject';
      return json.data.cdnThrottleLevel === 1 ? 'fallback' : 'ok';
    }
  });
  var data = j && j.data;
  ((data && data.streams) || []).forEach(function (st) {
    var url = realUrl(String(st.url || ''), st.signCookie);
    if (!url || broken(url)) return;
    var cookie = st.signCookie ? String(st.signCookie).trim().replace(/;$/, '') : '';
    var headers = { 'User-Agent': APP_UA, Referer: REFERER };
    if (cookie) headers.Cookie = cookie;
    out.push({ url: url, format: formatOf(url, st.format), q: qn(st.resolutions), lang: s.lang, sid: s.id, headers: headers });
  });
}

async function getStreams(tmdbId, mediaType, season, episode) {
  var t0 = Date.now();
  try {
    var type = mediaType === 'movie' ? 'movie' : 'tv';
    var se = type === 'tv' ? Number(season) || 1 : 0, ep = type === 'tv' ? Number(episode) || 1 : 0;
    var both = await Promise.all([tmdbOf(type, tmdbId), getToken()]);
    var tmdb = both[0];
    var title = tmdb && (tmdb.title || tmdb.name);
    if (!title) return [];
    var subject = await findSubject(title, String(tmdb.release_date || tmdb.first_air_date || '').slice(0, 4), type, se || 1, ep || 1);
    if (!subject) return [];
    var id = String(subject.subjectId);
    var detail = await call('/wefeed-mobile-bff/subject-api/get?subjectId=' + id, { details: true });
    var d = detail && detail.data;
    var original = LANG_NAMES[tmdb.original_language] || 'Original';
    // The original audio first, then the dubs: Hindi, English, the rest; MAX_LANGS in all.
    var dubs = ((d && d.dubs) || []).filter(function (x) { return String(x.subjectId) !== id; }).map(function (x) {
      return { id: String(x.subjectId), lang: dubLabel(x.lanName), path: x.detailPath || undefined };
    });
    var rank = function (l) { return /^Hindi/.test(l) ? 0 : /^English/.test(l) ? 1 : 2; };
    dubs.sort(function (a, b) { return rank(a.lang) - rank(b.lang); });
    var langs = [{ id: id, lang: original, path: detailPathOf(d) }].concat(dubs).slice(0, MAX_LANGS);
    var out = detectorLinks(d && d.resourceDetectors, type, se, ep, original, id);
    await new Promise(function (resolve) {
      var left = langs.length;
      setTimeout(resolve, Math.max(0, DEADLINE_MS - (Date.now() - t0)));
      langs.forEach(function (s) {
        scrapeOne(s, type, se, ep, out).catch(function () {}).then(function () { if (--left === 0) resolve(); });
      });
    });
    // A dub that gave the original's own file is not another language.
    var orig = {};
    out.forEach(function (x) { if (x.sid === id) orig[x.url.split('?')[0]] = true; });
    var seen = {};
    return out.filter(function (x) {
      var k = x.url.split('?')[0];
      if ((x.sid !== id && orig[k]) || seen[x.url]) return false;
      seen[x.url] = true;
      return true;
    }).sort(function (a, b) { return b.q - a.q; }).map(function (x) {
      var q = x.q ? x.q + 'p' : 'Auto';
      return {
        name: 'MovieBox ' + q,
        title: 'MovieBox · ' + q + ' · ' + x.lang,
        url: x.url,
        quality: q,
        language: x.lang,
        type: x.format,
        headers: x.headers
      };
    });
  } catch (e) {
    console.error('moviebox: ' + (e && e.message ? e.message : e));
    return [];
  }
}

module.exports = { getStreams: getStreams };
