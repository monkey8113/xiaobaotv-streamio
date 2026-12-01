'use strict';

const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { load } = require('cheerio');

const site = 'https://www.xiaobaotv.tv';
const prefix = 'xiaobao:';
const catalogs = {
  movie: { id: 'xiaobao-movies', name: 'XiaobaoTV Movies', channel: 1 },
  series: { id: 'xiaobao-series', name: 'XiaobaoTV Series', channel: 2 },
};
const manifest = {
  id: 'local.xiaobaotv.stremio',
  version: '0.1.0',
  name: 'XiaobaoTV',
  description: 'Browse and search XiaobaoTV movies and series.',
  behaviorHints: { configurable: true },
  resources: [
    'catalog',
    ...['meta', 'stream'].map(name => ({ name, types: ['movie', 'series'], idPrefixes: [prefix] })),
  ],
  types: Object.keys(catalogs),
  idPrefixes: [prefix],
  catalogs: Object.entries(catalogs).map(([type, { id, name }]) => ({
    type, id, name, extra: [{ name: 'search' }, { name: 'skip' }],
  })),
};

const pages = new Map();
function fetchPage(path) {
  const now = Date.now();
  const cached = pages.get(path);
  if (cached && cached.expires > now) return cached.promise;
  if (pages.size >= 150) pages.delete(pages.keys().next().value);
  const entry = { expires: now + 120000, promise: null };
  entry.promise = fetch(new URL(path, site), {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8500),
    redirect: 'error',
  }).then(response => {
    if (!response.ok) throw new Error(`XiaobaoTV HTTP ${response.status}`);
    return response.text();
  }).catch(error => {
    if (pages.get(path) === entry) pages.delete(path);
    throw error;
  });
  pages.set(path, entry);
  return entry.promise;
}

function httpsUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const url = URL.parse(value.trim(), site);
  return url?.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
}

function mediaType(category) {
  return /剧$|電視劇|电视剧|动漫|動漫|综艺|綜藝|短剧|短劇/.test(category) ? 'series' : 'movie';
}

function catalogItems($, search, type) {
  const items = new Map();
  const selector = search
    ? '#searchList a.myui-vodlist__thumb[href^="/movie/detail/"]'
    : 'ul.myui-vodlist a.myui-vodlist__thumb[href^="/movie/detail/"]';
  $(selector).each((_, element) => {
    const link = $(element);
    const id = link.attr('href').match(/^\/movie\/detail\/(\d+)\.html$/)?.[1];
    const name = link.attr('title')?.trim();
    if (!id || !name) return;
    if (search) {
      const category = link.closest('li').find('.detail p').toArray()
        .map(p => $(p).text()).find(text => text.includes('分类：'))
        ?.split(/分类：|地区：/)[1]?.trim() || '';
      if (mediaType(category) !== type) return;
    }
    items.set(id, {
      id: prefix + id,
      type,
      name,
      poster: httpsUrl(link.attr('data-original')),
      releaseInfo: link.find('.pic-tag .tag').first().text().match(/\b\d{4}\b/)?.[0],
    });
  });
  return [...items.values()];
}

function nextListing($, path, search) {
  const next = $('a').filter((_, el) => /^(下一页|下一頁)$/.test($(el).text().trim())).first().attr('href');
  const url = next && URL.parse(next, site);
  if (!url || url.origin !== site) return undefined;
  if (search ? !/^\/search(?:[./-]|$)/.test(url.pathname) : !/^\/movie\/type\/[12](?:-\d+)?\.html$/.test(url.pathname)) {
    return undefined;
  }
  const fullPath = url.pathname + url.search;
  return fullPath !== path ? fullPath : undefined;
}

async function getCatalog(type, extra) {
  const search = (extra.get('search') || '').trim().slice(0, 150);
  const skip = Number(extra.get('skip') || 0);
  if (!Number.isSafeInteger(skip) || skip < 0 || skip > 300) return { metas: [] };
  let path = search ? '/search.html?' + new URLSearchParams({ wd: search }) : `/movie/type/${catalogs[type].channel}.html`;
  const seen = new Map();
  const visited = new Set();
  // Follow the site's links because page sizes and search result types can vary.
  while (path && !visited.has(path) && visited.size < 12 && seen.size < skip + 24) {
    visited.add(path);
    const $ = load(await fetchPage(path));
    for (const item of catalogItems($, search, type)) seen.set(item.id, item);
    path = nextListing($, path, search);
  }
  return { metas: [...seen.values()].slice(skip, skip + 24) };
}

function playbackGroups($, titleId) {
  return $('.myui-content__list').toArray().map(list => {
    const sources = new Map();
    const label = $(list).closest('.myui-panel-box').find('h3.title').first().text().trim();
    $(list).find('a[href]').each((_, element) => {
      const link = $(element);
      const path = link.attr('href');
      const match = path.match(/^\/movie\/play\/(\d+)-(\d+)-(\d+)\.html$/);
      if (!match || match[1] !== titleId) return;
      const title = link.text().trim();
      const number = title.match(/^第\s*(\d+)\s*[集话話期]$/)?.[1];
      const key = number ? 'n' + Number(number) : 'p' + Number(match[3]);
      sources.set(key, { key, title, path, order: Number(number || match[3]) });
    });
    return { label, sources };
  }).filter(group => group.sources.size);
}

async function getTitle(id, type) {
  const $ = load(await fetchPage(`/movie/detail/${id}.html`));
  const name = $('h1.title').first().text().trim();
  if (!name) return undefined;
  let structured;
  for (const element of $('script[type="application/ld+json"]').toArray()) {
    try {
      const data = JSON.parse($(element).text());
      if (data['@type'] === 'VideoObject') { structured = data; break; }
    } catch {}
  }
  const poster = httpsUrl(structured?.thumbnailUrl || $('meta[property="og:image"]').attr('content'));
  const year = $('.myui-content__detail p.data a').toArray()
    .map(a => $(a).text().trim()).find(value => /^\d{4}$/.test(value));
  const meta = {
    id: prefix + id, type, name, poster, background: poster,
    description: structured?.description, releaseInfo: year,
  };
  const groups = playbackGroups($, id);
  if (type === 'series') {
    const episodes = new Map();
    for (const { sources } of groups) {
      for (const [key, item] of sources) if (!episodes.has(key)) episodes.set(key, item);
    }
    meta.videos = [...episodes.values()].sort((a, b) => a.order - b.order).map(item => ({
      id: `${prefix}${id}:${item.key}`, title: item.title,
      season: 1, episode: item.order, thumbnail: poster,
    }));
  }
  return { meta, groups };
}

function playerData(html) {
  const match = html.match(/\bplayer_[a-z]+\s*=\s*(\{[^\r\n<]*?\})(?=\s*(?:;|<))/i);
  if (!match) return undefined;
  try { return JSON.parse(match[1]); } catch { return undefined; }
}

async function getStreams(id, type, key) {
  if ((type === 'series') !== Boolean(key)) return { streams: [] };
  const title = await getTitle(id, type);
  if (!title) return { streams: [] };
  const direct = new Map();
  let browserPage;
  const results = await Promise.all(title.groups.map(async ({ label, sources }) => {
    const entry = key ? sources.get(key) : sources.values().next().value;
    if (!entry) return undefined;
    try {
      const data = playerData(await fetchPage(entry.path));
      const url = data && Number(data.encrypt) === 0 ? httpsUrl(data.url) : undefined;
      if (url && !new URL(url).pathname.endsWith('.m3u8')) return { entry };
      return { entry, label, url, provider: data?.from };
    } catch {
      return { entry };
    }
  }));
  // The tested CDN sources come first. Other lines stay available through the site.
  const supported = new Set(['dyttm3u8', 'ikm3u8']);
  for (const item of results) {
    if (!item) continue;
    browserPage ||= item.entry.path;
    if (!item.url || !supported.has(item.provider) || direct.has(item.url)) continue;
    direct.set(item.url, {
      name: 'XiaobaoTV HLS', description: item.label || item.provider,
      url: item.url, behaviorHints: { notWebReady: true },
    });
  }
  return { streams: [
    ...direct.values(),
    ...(browserPage ? [{ name: 'XiaobaoTV in browser', externalUrl: new URL(browserPage, site).href }] : []),
  ] };
}

const tmdbToken = process.env.TMDB_READ_TOKEN?.trim();
const tmdbCredit = ' This product uses the TMDB API but is not endorsed or certified by TMDB.';
if (tmdbToken) {
  manifest.description += tmdbCredit;
}

function normalizedTitle(value) {
  return (value || '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}]/gu, '');
}

function tmdbImage(path, size) {
  if (typeof path !== 'string' || !/^\/[A-Za-z0-9_-]+\.(?:jpg|png|webp)$/i.test(path)) return undefined;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

async function tmdb(path, params, token) {
  const response = await fetch(`https://api.themoviedb.org/3/${path}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`TMDB HTTP ${response.status}`);
  return response.json();
}

async function enrichArtwork(meta, token) {
  if (!token || !/^\d{4}$/.test(meta.releaseInfo || '')) return;
  const movie = meta.type === 'movie';
  const type = movie ? 'movie' : 'tv';
  const locale = process.env.TMDB_LANGUAGE || 'zh-TW';
  const part = movie ? null : meta.name.match(/^(.+?)\s*第(\d+|[一二三四五六七八九十])部$/);
  const chineseNumbers = '一二三四五六七八九十';
  const seasonNumber = part ? Number(part[2]) || chineseNumbers.indexOf(part[2]) + 1 : 1;
  const searchName = part?.[1] || meta.name;
  const title = normalizedTitle(searchName);
  try {
    const { results } = await tmdb(`search/${type}`, {
      query: searchName, language: locale,
      ...(!part || seasonNumber === 1 ? { [movie ? 'year' : 'first_air_date_year']: meta.releaseInfo } : {}),
    }, token);
    const matches = (results || []).filter(item => {
      const names = movie ? [item.title, item.original_title] : [item.name, item.original_name];
      const date = movie ? item.release_date : item.first_air_date;
      return (part && seasonNumber > 1 || date?.slice(0, 4) === meta.releaseInfo) &&
        names.some(name => normalizedTitle(name) === title);
    });
    if (matches.length !== 1) return;
    const match = matches[0];
    const season = meta.videos?.length
      ? await tmdb(`tv/${match.id}/season/${seasonNumber}`, { language: locale }, token)
      : undefined;
    const episodes = season?.episodes;
    if (part && (!season || (seasonNumber > 1 && season.air_date?.slice(0, 4) !== meta.releaseInfo))) return;
    const sitePoster = meta.poster;
    const backdrop = tmdbImage(match.backdrop_path, 'w1280');
    meta.poster = tmdbImage(season?.poster_path || match.poster_path, 'w500') || meta.poster;
    meta.background = backdrop || meta.background;
    if (!meta.videos?.length) return;

    // Use the series backdrop where XiaobaoTV did not provide an episode image.
    for (const video of meta.videos) {
      if (video.thumbnail === sitePoster) video.thumbnail = tmdbImage(match.backdrop_path, 'w300') || video.thumbnail;
    }
    // Require a complete numbered match before attaching episode-specific stills.
    if (episodes?.length !== meta.videos.length || !meta.videos.every(video =>
      /^第\s*\d+\s*[集话話期]$/.test(video.title) && Number(video.title.match(/\d+/)[0]) === video.episode)) return;
    const byNumber = new Map(episodes.map(episode => [episode.episode_number, episode]));
    if (!meta.videos.every(video => byNumber.has(video.episode))) return;
    for (const video of meta.videos) {
      video.thumbnail = tmdbImage(byNumber.get(video.episode).still_path, 'w300') || video.thumbnail;
    }
  } catch (error) {
    console.warn('TMDB artwork unavailable:', error.message);
  }
}


async function handler(url) {
  let token = tmdbToken;
  let path = url.pathname;
  const configured = path.match(/^\/c\/([a-f0-9]{48})(\/.*)$/);
  if (configured) {
    try { token = await readFile(join(configDirectory, configured[1]), 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    path = configured[2];
  }
  if (path === '/health') return { ok: true };
  if (path === '/manifest.json') return token && !tmdbToken
    ? { ...manifest, description: manifest.description + tmdbCredit } : manifest;
  const catalog = path.match(/^\/catalog\/(movie|series)\/([^/]+)(?:\/([^/]*))?\.json$/);
  if (catalog && catalogs[catalog[1]].id === catalog[2]) {
    return getCatalog(catalog[1], catalog[3] ? new URLSearchParams(catalog[3]) : url.searchParams);
  }
  const media = decodeURIComponent(path).match(/^\/(meta|stream)\/(movie|series)\/xiaobao:(\d{1,12})(?::([np]\d{1,8}))?\.json$/);
  if (!media) return null;
  const [, resource, type, id, key] = media;
  if (resource === 'stream') return getStreams(id, type, key);
  if (key) return null;
  const title = await getTitle(id, type);
  if (!title) return null;
  await enrichArtwork(title.meta, token);
  return { meta: title.meta };
}

const configDirectory = process.env.XIAOBAO_CONFIG_DIR || '/app/config';
const configurationPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Configure XiaobaoTV for Stremio</title>
<style>
:root{color-scheme:dark;font:16px system-ui;background:#15131c;color:#f4f1fa}
main{max-width:34rem;margin:12vh auto;padding:1.5rem}
form{display:grid;gap:.8rem;margin-block:1.5rem}
input,button{font:inherit;padding:.65rem;border-radius:.45rem;border:1px solid #68617b}
button{background:#6248aa;color:white;cursor:pointer}
a{color:#c7b6ff} p{line-height:1.5} input{width:100%;box-sizing:border-box}
</style></head>
<body><main><h1>XiaobaoTV for Stremio</h1>
<p>Add your TMDB token for extra artwork, or install with the server defaults.</p>
<form id="setup">
<label for="token">TMDB API Read Access Token (optional)</label>
<input id="token" type="password" autocomplete="off" spellcheck="false" maxlength="2048">
<button type="submit">Check token and prepare install link</button>
</form>
<p id="status" role="status"></p>
<p><a id="install" href="manifest.json">Install in Stremio</a></p>
<label for="manifest">Manifest URL</label><input id="manifest" readonly>
<p><a href="https://www.themoviedb.org/settings/api" rel="noreferrer">Get a TMDB token</a></p>
<p><a href="https://www.themoviedb.org/" rel="noreferrer"><img src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-171f3e3fc3c2421bce99c9f007147f1ff27b06321ffd6652bbe0d501f0ba4f6e.svg" alt="TMDB" width="100"></a></p>
<p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
<script>
const field = document.querySelector('#token');
const manifest = document.querySelector('#manifest');
const install = document.querySelector('#install');
const status = document.querySelector('#status');
function setInstall(path) {
  const url = new URL(path, location.href);
  manifest.value = url.href;
  install.href = url.href.replace(/^https?:/, 'stremio:');
}
setInstall('manifest.json');
document.querySelector('#setup').addEventListener('submit', async event => {
  event.preventDefault();
  const token = field.value.trim();
  if (!token) { setInstall('manifest.json'); status.textContent = 'Using server defaults.'; return; }
  const button = event.submitter;
  button.disabled = true;
  status.textContent = 'Checking TMDB token…';
  try {
    const response = await fetch(new URL('configure', location.href), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not save these settings.');
    field.value = '';
    setInstall(data.manifest);
    status.textContent = 'TMDB connected. Your install link is ready.';
  } catch (error) {
    status.textContent = error.message;
  } finally { button.disabled = false; }
});
</script></main></body></html>`;

async function createConfiguration(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '') ||
      ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
    return [415, { error: 'Submit settings from the Configure page.' }];
  }
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 4096) return [413, { error: 'Token is too long.' }];
  }
  let token;
  try { token = JSON.parse(body)?.token?.trim(); } catch {}
  if (!token || !/^[A-Za-z0-9_.-]{20,2048}$/.test(token)) {
    return [400, { error: 'Enter the TMDB API Read Access Token.' }];
  }
  const check = await fetch('https://api.themoviedb.org/3/authentication', {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000),
  });
  if (check.status === 401 || check.status === 403) {
    return [400, { error: 'TMDB rejected this token.' }];
  }
  if (!check.ok) return [502, { error: 'TMDB is unavailable. Try again shortly.' }];
  const id = randomBytes(24).toString('hex');
  await mkdir(configDirectory, { recursive: true, mode: 0o700 });
  await writeFile(join(configDirectory, id), token, { flag: 'wx', mode: 0o600 });
  return [201, { manifest: `c/${id}/manifest.json` }];
}

http.createServer(async (request, response) => {
  let payload;
  let status = 200;
  try {
    const url = new URL(request.url, 'http://localhost');
    const configure = url.pathname === '/configure' || /^\/c\/[a-f0-9]{48}\/configure$/.test(url.pathname);
    if (request.method === 'GET' && (configure || url.pathname === '/')) {
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
      });
      response.end(configurationPage);
      return;
    }
    if (request.method === 'POST' && configure) {
      [status, payload] = await createConfiguration(request);
      if (payload.manifest && url.pathname !== '/configure') payload.manifest = '../../' + payload.manifest;
    } else {
      payload = request.method === 'GET' ? await handler(url) : null;
      if (!payload) status = 404;
    }
  } catch (error) {
    console.warn('Request failed:', error.name);
    status = 502;
  }
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload ?? {}));
}).listen(7000, '0.0.0.0');
