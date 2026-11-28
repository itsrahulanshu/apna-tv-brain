// 5.4.74 (owner, Apna sources): Wing - direct MKV / MP4 files (up to 4K) by TMDB id from downloads2.wing.st.
// Each link's audio languages are read from its name and file name ("[Hindi DDP 5.1 + English ...]"). Only files that
// answer a Range request with video bytes are returned (a 403 / HTML host never reaches the player). a.111477.xyz /
// p.111477.xyz hand out an HTML page, never a file: left out.
// Fits the app's TV limits (2 fetches at once, 40 a run, 10 s): at most PROBES files are tried, Hindi first, and the
// answer goes at DEADLINE_MS with the files proven by then (a probe takes ~2 s).
var API = 'https://downloads2.wing.st';
var BAD_HOST = /^https?:\/\/(a|p)\.111477\.xyz\//i;
var PROBES = 8;
var WANT = 4;
var DEADLINE_MS = 7000;
var LANGS = ['Hindi', 'English', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Japanese', 'Korean', 'Spanish', 'French'];

function qualityOf(q) {
  var n = parseInt(q, 10) || 0;
  if (n >= 2160) return '2160p';
  if (n >= 1440) return '1440p';
  if (n >= 1080) return '1080p';
  if (n >= 720) return '720p';
  if (n >= 480) return '480p';
  return n ? n + 'p' : '';
}

function fileName(url) {
  var f = String(url).split('?')[0].split('/').pop() || '';
  try { return decodeURIComponent(f); } catch (e) { return f; }
}

function langsOf(text) {
  var t = text.replace(/[._]/g, ' ');
  var out = LANGS.filter(function (l) { return new RegExp('\\b' + l + '\\b', 'i').test(t); });
  if (!out.length && /\b(multi|dual)\b/i.test(t)) out.push('Multi');
  return out;
}

// Video bytes at the start, as a 206 (the server can seek).
async function playable(url) {
  try {
    var r = await fetch(url, { headers: { Range: 'bytes=0-63' } });
    var ct = r.headers.get('content-type') || '';
    if (r.status !== 206 || /text\/html|application\/json/i.test(ct)) return false;
    var b = new Uint8Array(await r.arrayBuffer());
    var mkv = b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    var mp4 = b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;
    return mkv || mp4 || /^video\//i.test(ct);
  } catch (e) { return false; }
}

async function getStreams(tmdbId, mediaType, season, episode) {
  var t0 = Date.now();
  try {
    var id = String(tmdbId || '').trim();
    if (!/^\d+$/.test(id)) return [];
    var path = mediaType === 'movie' ? 'movie/' + id : 'tv/' + id + '/' + (Number(season) || 1) + '/' + (Number(episode) || 1);
    var res = await fetch(API + '/' + path, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    var data = await res.json();
    var seen = {}, list = [];
    ((data && data.links) || []).forEach(function (l) {
      if (!l || typeof l.url !== 'string' || !/^https?:\/\//i.test(l.url) || BAD_HOST.test(l.url) || seen[l.url]) return;
      seen[l.url] = true;
      var file = fileName(l.url);
      var langs = langsOf(String(l.name || '') + ' ' + file);
      list.push({
        name: 'Wing ' + qualityOf(l.quality),
        title: file || String(l.name || ''),
        url: l.url,
        quality: qualityOf(l.quality),
        size: l.size || '',
        language: langs.join(' '),
        type: /\.mp4(\?|&|$)/i.test(l.url) ? 'mp4' : 'mkv',
        headers: {}
      });
    });
    // Hindi first, then the sharper picture.
    list.sort(function (a, b) {
      return (/Hindi|Multi/.test(b.language) ? 1 : 0) - (/Hindi|Multi/.test(a.language) ? 1 : 0) ||
        (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0);
    });
    var cands = list.slice(0, PROBES);
    return await new Promise(function (resolve) {
      var ok = [], done = 0, fin = false;
      function finish() {
        if (fin) return;
        fin = true;
        resolve(cands.filter(function (c) { return ok.indexOf(c) >= 0; }));
      }
      if (!cands.length) return finish();
      setTimeout(finish, DEADLINE_MS - (Date.now() - t0));
      cands.forEach(function (c) {
        playable(c.url).then(function (good) {
          done++;
          if (good) ok.push(c);
          if (ok.length >= WANT || done >= cands.length) finish();
        });
      });
    });
  } catch (e) {
    console.error('wing: ' + (e && e.message ? e.message : e));
    return [];
  }
}

module.exports = { getStreams: getStreams };
