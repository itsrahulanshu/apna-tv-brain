// 5.4.74 (owner, Apna sources): Movy - films and episodes by TMDB id.
// api.wecollege.net gives a per-title seed; each city shard answers its sources sealed with a seed-keyed stream
// cipher ("mvm1" first). Links play with Movy's Origin / Referer. One master playlist per host is read: a host that
// does not answer is dropped, and its real top RESOLUTION becomes the quality (a "1080p" server may top out at 720p).
// Fits the app's TV limits: 2 fetches at once, 40 a run, 10 s.
var API = 'https://api.wecollege.net';
var SHARDS = ['miami', 'atlanta', 'boise', 'phoenix'];
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var SITE = { 'User-Agent': UA, Origin: 'https://www.movy.sx', Referer: 'https://www.movy.sx/' };
var TMDB_KEY = 'e6333b32409e02a4a6eba6fb7ff866bb';
var TMDB_HOSTS = ['https://api.themoviedb.org/3/', 'https://api.tmdb.org/3/'];

// ---- the mvm1 cipher ----
var SLOTS = 61;
var MS = 0x9e3779b9;
var ACC_XOR = 0xa5a5a5a5;

function mix(l) {
  l = (l ^ (l >>> 16)) >>> 0;
  l = Math.imul(l, 0x85ebca6b) >>> 0;
  l = (l ^ (l >>> 13)) >>> 0;
  l = Math.imul(l, 0xc2b2ae35) >>> 0;
  return (l ^ (l >>> 16)) >>> 0;
}
function fnvSeed(s) {
  var o = 0x811c9dc5;
  for (var i = 0; i < s.length; i++) o = Math.imul(o ^ s.charCodeAt(i), 16777619) >>> 0;
  return mix(o);
}
function rotl(v, sh) { sh &= 31; return ((v << sh) | (v >>> (32 - sh))) >>> 0; }

function Cipher(seed, id) {
  this.slots = new Uint32Array(SLOTS);
  this.present = new Uint8Array(SLOTS);
  var i = mix((fnvSeed(seed) ^ mix((id ^ MS) >>> 0)) >>> 0);
  for (var r = 0; r < 8; r++) {
    var n = i % SLOTS;
    i = rotl((i + MS) >>> 0, 7 + (r & 7));
    this.slots[n] = (i ^ mix(i)) >>> 0;
    this.present[n] = 1;
    i = mix((i + n) >>> 0);
  }
  this.acc = mix((i ^ ACC_XOR) >>> 0);
}
Cipher.prototype.next = function (off) {
  var r = this.acc % SLOTS;
  var neg = this.present[r] ? 0xffffffff : 0;
  var x = (this.slots[r] ^ (Math.imul(MS, off + 1) >>> 0)) >>> 0;
  var g = ((this.acc ^ x) | (this.acc & x & neg)) >>> 0;
  g = (rotl((g + this.acc) >>> 0, r & 31) ^ rotl(this.acc, (r * 7) & 31)) >>> 0;
  this.acc = mix((g + MS) >>> 0);
  this.slots[r] = this.acc;
  this.present[r] = 1;
  return this.acc;
};

function decrypt(text, seed, id) {
  var b64 = text.trim().replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  var bin = atob(b64);
  var raw = new Uint8Array(bin.length);
  for (var j = 0; j < bin.length; j++) raw[j] = bin.charCodeAt(j);
  var st = new Cipher(seed, id);
  for (var idx = 0, off = 0; idx < raw.length; off++) {
    var d = st.next(off);
    for (var k = 0; k < 4 && idx < raw.length; k++) raw[idx++] ^= (d >>> (8 * k)) & 0xff;
  }
  if (raw.length < 4 || String.fromCharCode(raw[0], raw[1], raw[2], raw[3]) !== 'mvm1') throw new Error('bad payload');
  var s = '';
  for (var m = 4; m < raw.length; m++) s += String.fromCharCode(raw[m]);
  try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
}

// ---- TMDB (title, year, IMDb id: the shards ask for them) ----
async function tmdbInfo(type, id) {
  for (var i = 0; i < TMDB_HOSTS.length; i++) {
    try {
      var r = await fetch(TMDB_HOSTS[i] + type + '/' + id + '?api_key=' + TMDB_KEY + '&append_to_response=external_ids');
      if (!r.ok) continue;
      var d = await r.json();
      return {
        title: d.title || d.name || '',
        year: String(d.release_date || d.first_air_date || '').slice(0, 4),
        imdb: (d.external_ids && d.external_ids.imdb_id) || d.imdb_id || ''
      };
    } catch (e) {}
  }
  return null;
}

async function seedOf(id) {
  for (var t = 0; t < 2; t++) {
    var r = await fetch(API + '/seed?mediaId=' + id, { headers: SITE });
    if (r.status === 429) continue;
    if (!r.ok) return null;
    var j = await r.json();
    return (j && j.seed) || null;
  }
  return null;
}

function qs(o) {
  return Object.keys(o).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); }).join('&');
}
function qualityOf(url, q) {
  var a = String(q || '').match(/(\d{3,4})/);
  var b = url.match(/[-_/]s?(2160|1440|1080|720|480|360)p/);
  var n = (a && a[1]) || (b && b[1]);
  return n ? n + 'p' : 'Auto';
}
function hostOf(u) { var m = String(u).match(/^https?:\/\/([^\/]+)/i); return m ? m[1] : ''; }

// The first [want] shards that answer with sources (or all, when fewer do).
function shards(params, seed, id, want) {
  return new Promise(function (resolve) {
    var got = [], done = 0, fin = false;
    function finish() { if (!fin) { fin = true; resolve(got.slice()); } }
    SHARDS.forEach(function (shard) {
      (async function () {
        try {
          var r = await fetch(API + '/' + shard + '/sources?' + params, { headers: Object.assign({ Accept: 'application/json, text/plain, */*' }, SITE) });
          if (!r.ok) return null;
          return { shard: shard, data: JSON.parse(decrypt(await r.text(), seed, id)) };
        } catch (e) { return null; }
      })().then(function (r) {
        done++;
        if (r && r.data && r.data.sources && r.data.sources.length) got.push(r);
        if (got.length >= want || done >= SHARDS.length) finish();
      });
    });
  });
}

// A master playlist that answers: its top RESOLUTION height (0 = not said); null = the host does not answer.
async function masterHeight(url) {
  try {
    var r = await fetch(url, { headers: SITE });
    if (!r.ok) return null;
    var t = await r.text();
    if (t.indexOf('#EXTM3U') < 0) return null;
    var best = 0, re = /RESOLUTION=\d+x(\d+)/gi, m;
    while ((m = re.exec(t))) best = Math.max(best, parseInt(m[1], 10) || 0);
    return best;
  } catch (e) { return null; }
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var id = Number(tmdbId);
    if (!id) return [];
    var type = mediaType === 'movie' ? 'movie' : 'tv';
    var both = await Promise.all([seedOf(id), tmdbInfo(type, id)]);
    var seed = both[0], info = both[1];
    if (!seed || !info) return [];
    var params = qs({
      title: info.title, mediaType: type, year: info.year, tmdbId: String(id), imdbId: info.imdb,
      seasonId: String(Number(season) || 1), episodeId: String(Number(episode) || 1), enc: '2', seed: seed
    });
    var results = await shards(params, seed, id, 2);
    var list = [], seen = {};
    results.forEach(function (r) {
      (r.data.sources || []).forEach(function (s) {
        var url = s.url || s.file;
        if (!url || seen[url]) return;
        seen[url] = true;
        list.push({ url: url, quality: qualityOf(url, s.quality), type: /\.mp4(\?|$)/.test(url) ? 'mp4' : 'hls', shard: r.shard });
      });
    });
    // One master read per host (the hosts go down while the shards still list them).
    var hosts = {};
    list.forEach(function (s) { if (s.type === 'hls' && !hosts[hostOf(s.url)]) hosts[hostOf(s.url)] = s; });
    var checked = {};
    await Promise.all(Object.keys(hosts).slice(0, 6).map(function (h) {
      return masterHeight(hosts[h].url).then(function (v) { checked[h] = v; });
    }));
    var out = [];
    list.forEach(function (s) {
      var h = hostOf(s.url);
      if (s.type === 'hls') {
        if (!(h in checked) || checked[h] === null) return;
        if (hosts[h] === s && checked[h] > 0) s.quality = checked[h] + 'p';
      }
      out.push({
        name: 'Movy ' + s.quality,
        title: 'Movy · ' + s.quality + ' · ' + s.shard,
        url: s.url,
        quality: s.quality,
        type: s.type,
        language: 'English',
        headers: SITE
      });
    });
    out.sort(function (a, b) { return (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0); });
    return out;
  } catch (e) {
    console.error('movy: ' + (e && e.message ? e.message : e));
    return [];
  }
}

module.exports = { getStreams: getStreams };
