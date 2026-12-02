'use strict';
// Once-a-day check against the GitHub repository for a newer version.
// Source of truth: the latest published release (releases/latest); if the
// repo has no releases yet, the highest v* tag. Nothing is downloaded or
// installed here: main.js asks the user and opens the download page.

const DEFAULT_REPO = 'Maurog-castros/meeting-AIsist';
const DAY_MS = 24 * 60 * 60 * 1000;

// "v0.2.0" / "0.2.0-beta.1" -> [0, 2, 0] (pre-release suffix ignored).
function parseVersion(v) {
  const m = String(v || '').trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

// <0 if a<b, 0 if equal, >0 if a>b. Unparseable versions sort lowest.
function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa || !pb) return (pa ? 1 : 0) - (pb ? 1 : 0);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

function isDue(lastCheck, now = Date.now(), interval = DAY_MS) {
  const t = Number(lastCheck);
  return !Number.isFinite(t) || t <= 0 || t > now || now - t >= interval;
}

// Picks the download that fits this machine; falls back to the release page.
function pickAsset(assets, platform, arch) {
  const list = Array.isArray(assets) ? assets : [];
  const byExt = (ext) => list.filter((a) => a && /\.\w+$/.test(a.name || '') && a.name.toLowerCase().endsWith(ext));
  if (platform === 'darwin') {
    const dmgs = byExt('.dmg');
    return dmgs.find((a) => a.name.toLowerCase().includes(arch)) || dmgs[0] || null;
  }
  if (platform === 'win32') {
    return byExt('.exe').find((a) => /setup|install/i.test(a.name)) || byExt('.zip').find((a) => /win/i.test(a.name)) || byExt('.zip')[0] || null;
  }
  return null;
}

// Lightweight in-place update packages (package.json + src/ only), attached
// to every release by CI. Windows swaps resources/app (selfUpdate.js); Mac
// keeps them outside the signed .app bundle (overlayUpdate.js).
const APP_ZIP_NAME = 'meeting-AIsist-win-app.zip';
const MAC_APP_ZIP_NAME = 'meeting-AIsist-mac-app.zip';
function pickAppZip(assets, platform) {
  const name = platform === 'win32' ? APP_ZIP_NAME : platform === 'darwin' ? MAC_APP_ZIP_NAME : null;
  if (!name) return null;
  return (Array.isArray(assets) ? assets : []).find((a) => a && a.name === name) || null;
}

// Release body -> short plain-text list for a dialog (drops markdown noise
// and the "Full Changelog" link GitHub appends).
function cleanNotes(body) {
  const lines = String(body || '').replace(/\r/g, '').split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/^\s*[*-]\s+/, '• ').replace(/\*\*/g, '').trimEnd())
    .filter((l) => l.trim() && !/^Full Changelog/i.test(l.trim()) && !/^<!--/.test(l.trim()));
  const out = lines.join('\n').trim();
  return out.length > 900 ? out.slice(0, 900).replace(/\n[^\n]*$/, '') + '\n…' : out;
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'meeting-AIsist-update-check' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('GitHub HTTP ' + res.status);
  return res.json();
}

// -> { version, tag, url, notes } of the newest version on GitHub, or null.
async function fetchLatest({ repo = DEFAULT_REPO, fetchImpl = fetch, platform = process.platform, arch = process.arch } = {}) {
  const api = 'https://api.github.com/repos/' + repo;
  const rel = await getJson(fetchImpl, api + '/releases/latest');
  if (rel && rel.tag_name && parseVersion(rel.tag_name)) {
    const asset = pickAsset(rel.assets, platform, arch);
    const zip = pickAppZip(rel.assets, platform);
    const out = {
      version: parseVersion(rel.tag_name).join('.'),
      tag: rel.tag_name,
      url: (asset && asset.browser_download_url) || rel.html_url || `https://github.com/${repo}/releases/latest`,
      notes: cleanNotes(rel.body),
    };
    if (zip && zip.browser_download_url) out.appZip = zip.browser_download_url;
    return out;
  }
  const tags = await getJson(fetchImpl, api + '/tags?per_page=100');
  const best = (Array.isArray(tags) ? tags : [])
    .map((t) => t && t.name)
    .filter((n) => n && /^v\d/i.test(n) && parseVersion(n))
    .sort((a, b) => compareVersions(b, a))[0];
  if (!best) return null;
  return {
    version: parseVersion(best).join('.'),
    tag: best,
    url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(best)}`,
    notes: '',
  };
}

// Full check. state = { lastCheck, skipped } persisted by the caller.
// -> { checked, update, state } where update is the newer release or null.
async function check({ current, state = {}, force = false, now = Date.now(), ...opts }) {
  if (!force && !isDue(state.lastCheck, now)) return { checked: false, update: null, state };
  const latest = await fetchLatest(opts);
  const next = { ...state, lastCheck: now };
  let update = latest && compareVersions(latest.version, current) > 0 ? latest : null;
  // "Omitir esta versión" only silences the automatic check, never a manual one.
  if (update && !force && state.skipped === update.version) update = null;
  return { checked: true, update, state: next };
}

module.exports = { DEFAULT_REPO, DAY_MS, APP_ZIP_NAME, MAC_APP_ZIP_NAME, cleanNotes, parseVersion, compareVersions, isDue, pickAsset, pickAppZip, fetchLatest, check };
