/* ==========================================================================
   TK Music — Application logic
   ========================================================================== */

'use strict';

/* ----- Invidious API instances (primary, no key required, open CORS) -----
   Listed in roughly preferred order — the search code rotates through them
   and remembers whichever responded last, so the next call starts there.
   Multiple endpoints = resilience: if one is down or rate-limiting (common
   during bulk imports like Spotify CSV → 50+ searches), the others kick in. */
const INVIDIOUS_INSTANCES = [
  'https://invidious.darkness.services',
  'https://invidious.f5.si',
  'https://yewtu.be',
  'https://invidious.privacyredirect.com',
  'https://inv.tux.pizza',
  'https://invidious.fdn.fr',
  'https://invidious.protokolla.fi',
  'https://invidious.nerdvpn.de',
];

/* ----- YouTube Data API v3 (optional power-user path) ----- */
const YT_API_BASE = 'https://www.googleapis.com/youtube/v3';

/* ----- Featured / curated home content -----
   `img` is the artist's official Spotify CDN photo (i.scdn.co), scraped from
   Spotify's public artist pages (og:image meta tag). These are the same images
   Spotify uses on their own homepage — clean, square, face-centered. */
const FEATURED_ARTISTS = [
  { name: 'עומר אדם', q: 'עומר אדם', initials: 'עא', cls: 'gradient',
    img: 'https://i.scdn.co/image/ab6761610000e5ebb9dc71ce711a1a831623b92f' },
  { name: 'אייל גולן', q: 'אייל גולן', initials: 'אג', cls: 'gradient-3',
    img: 'https://i.scdn.co/image/ab6761610000e5eb90de415ad341dbc3cfdff445' },
  { name: 'סטטיק ובן אל', q: 'סטטיק ובן אל תבורי', initials: 'ס+ב', cls: 'gradient-5',
    img: 'https://i.scdn.co/image/ab6761610000e5eb9b2f6666f0dbb3234080ce43' },
  { name: 'נועה קירל', q: 'נועה קירל', initials: 'נק', cls: 'gradient-6',
    img: 'https://i.scdn.co/image/ab6761610000e5ebadf0f4c72aa4a6b9a9e47db2' },
  { name: 'אושר כהן', q: 'אושר כהן', initials: 'אכ', cls: 'gradient-2',
    img: 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/0e/%D7%90%D7%95%D7%A9%D7%A8_%D7%9B%D7%94%D7%9F.jpg/330px-%D7%90%D7%95%D7%A9%D7%A8_%D7%9B%D7%94%D7%9F.jpg' },
  { name: 'משה פרץ', q: 'משה פרץ', initials: 'מפ', cls: 'gradient-4',
    img: 'https://i.scdn.co/image/ab6761610000e5eb0fdf0d4560b6bbe9ded1a696' },
  { name: 'הראל סקעת', q: 'הראל סקעת', initials: 'הס', cls: 'gradient',
    img: 'https://i.scdn.co/image/ab6761610000e5ebfc544fa557cac8d5c7bbb0ba' },
  { name: 'Drake', q: 'Drake official', initials: 'D', cls: 'gradient-2',
    img: 'https://i.scdn.co/image/ab6761610000e5eb4293385d324db8558179afd9' },
  { name: 'The Weeknd', q: 'The Weeknd', initials: 'W', cls: 'gradient-5',
    img: 'https://i.scdn.co/image/ab6761610000e5ebc1719ac9e6a75c1c25835018' },
  { name: 'Dua Lipa', q: 'Dua Lipa', initials: 'DL', cls: 'gradient-6',
    img: 'https://i.scdn.co/image/ab6761610000e5eb0c68f6c95232e716f0abee8d' },
  { name: 'Taylor Swift', q: 'Taylor Swift', initials: 'TS', cls: 'gradient-3',
    img: 'https://i.scdn.co/image/ab6761610000e5ebe2e8e7ff002a4afda1c7147e' },
  { name: 'Eminem', q: 'Eminem', initials: 'EM', cls: 'gradient-4',
    img: 'https://i.scdn.co/image/ab6761610000e5eba00b11c129b27a88fc72f36b' },
  { name: 'Ed Sheeran', q: 'Ed Sheeran', initials: 'ES', cls: 'gradient',
    img: 'https://i.scdn.co/image/ab6761610000e5ebd55c95ad400aed87da52daec' },
  { name: 'Billie Eilish', q: 'Billie Eilish', initials: 'BE', cls: 'gradient-5',
    img: 'https://i.scdn.co/image/ab6761610000e5eb4a21b4760d2ecb7b0dcdc8da' },
  { name: 'Bruno Mars', q: 'Bruno Mars', initials: 'BM', cls: 'gradient-2',
    img: 'https://i.scdn.co/image/ab6761610000e5ebc7688aad1bf03986934d7e26' },
  { name: 'Rihanna', q: 'Rihanna', initials: 'RI', cls: 'gradient-3',
    img: 'https://i.scdn.co/image/ab6761610000e5ebcb565a8e684e3be458d329ac' },
];

/* Hot Albums are pulled live from Apple Music's "Most Played" RSS feed.
   Mixes Israel (il) + Global (us) charts. Updates daily on Apple's side.
   Cached in localStorage for 12h so we don't refetch every page load. */
// Apple's modern "most-played" feed (real streaming charts) doesn't ship a
// CORS header, so we proxy through a Netlify Function we host alongside the
// site. Locally (file://, localhost) we fall back to the older itunes.apple.com
// endpoint that does expose CORS.
// True on hosts that serve our serverless iTunes proxy: Netlify or Vercel.
// (Vercel uses a rewrite in vercel.json so the same /.netlify/functions/itunes
// path also resolves there, keeping client code identical across both hosts.)
const ON_NETLIFY = (typeof location !== 'undefined') && (
  /\.netlify\.app$/i.test(location.hostname) ||
  /\.vercel\.app$/i.test(location.hostname)
);

// Lightweight JSONP helper for APIs that don't support CORS (Deezer).
// Loads the response via a <script> tag, which bypasses the same-origin policy.
function jsonp(url, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const cbName = '__tk_jsonp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const script = document.createElement('script');
    let timer = null;
    const cleanup = () => {
      try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
      if (script.parentNode) script.parentNode.removeChild(script);
      if (timer) clearTimeout(timer);
    };
    window[cbName] = (data) => { cleanup(); resolve(data); };
    timer = setTimeout(() => { cleanup(); reject(new Error('JSONP timeout')); }, timeoutMs);
    const sep = url.includes('?') ? '&' : '?';
    script.src = `${url}${sep}output=jsonp&callback=${cbName}`;
    script.onerror = () => { cleanup(); reject(new Error('JSONP load error')); };
    document.head.appendChild(script);
  });
}
const ITUNES_FEED = (country, count) =>
  ON_NETLIFY
    ? `/.netlify/functions/itunes?country=${country}&type=albums&count=${count}`
    : `https://itunes.apple.com/${country}/rss/topalbums/limit=${count}/json`;
const ITUNES_SONGS_FEED = (country, count) =>
  ON_NETLIFY
    ? `/.netlify/functions/itunes?country=${country}&type=songs&count=${count}`
    : `https://itunes.apple.com/${country}/rss/topsongs/limit=${count}/json`;

// Normalize an entry from either Apple feed shape (modern { name, artistName, artworkUrl100 }
// or legacy { 'im:name': { label }, ... }) into a single { title, artist, art } object.
function parseITunesEntry(e) {
  if (!e) return null;
  // Modern Apple Music "most-played" shape (via Netlify proxy)
  if (typeof e.name === 'string' || typeof e.artistName === 'string') {
    return {
      title: e.name || '',
      artist: e.artistName || '',
      art: e.artworkUrl100 ? e.artworkUrl100.replace('100x100bb', '300x300bb') : '',
    };
  }
  // Legacy itunes.apple.com/rss shape
  const imgs = Array.isArray(e['im:image']) ? e['im:image'] : [];
  return {
    title: e['im:name']?.label || '',
    artist: e['im:artist']?.label || '',
    art: imgs[imgs.length - 1]?.label || imgs[0]?.label || '',
  };
}

const FEATURED_GENRES = [
  { name: 'מוזיקה ישראלית', q: 'מוזיקה ישראלית 2025', emoji: '🇮🇱', cls: 'gradient' },
  { name: 'טופ עולמי', q: 'top hits 2025', emoji: '🌍', cls: 'gradient-2' },
  { name: 'מזרחית', q: 'שירים מזרחים חדשים', emoji: '🎵', cls: 'gradient-3' },
  { name: 'היפ הופ', q: 'top hip hop 2025', emoji: '🎤', cls: 'gradient-5' },
  { name: 'אימון', q: 'workout music 2025', emoji: '💪', cls: 'gradient-6' },
  { name: 'צ\'יל', q: 'chill lofi music', emoji: '😌', cls: 'gradient-4' },
  { name: 'רוק', q: 'rock hits classic', emoji: '🎸', cls: 'gradient-2' },
  { name: 'שירי אהבה', q: 'love songs 2025', emoji: '❤️', cls: 'gradient' },
];

const QUICK_PICKS_QUERY = 'top music hits 2025';

/* ==========================================================================
   State
   ========================================================================== */

const State = {
  view: 'home',
  history: [],
  historyIndex: -1,

  currentTrack: null,
  queue: [],
  queueIndex: 0,
  isPlaying: false,
  isShuffle: false,
  repeatMode: 0, /* 0 off, 1 all, 2 one */
  volume: 0.8,
  duration: 0,
  position: 0,

  liked: [],
  playlists: [],
  recentPlays: [],

  ytPlayer: null,
  ytReady: false,
  invidiousInstance: null,
  searchTimer: null,
  progressTimer: null,
  apiKey: '',
  isAdmin: false,

  followedArtists: [],
  blockedArtists: [],
};

/* ==========================================================================
   Admin mode
   Regular users see a simple settings page — only admins see the YouTube API
   key controls and other advanced options. To enter admin mode: click the
   "TK Music v1.0" version text in the sidebar 5 times in a row, then enter the
   password below. Change ADMIN_PASSWORD to whatever you want.
   ========================================================================== */

const ADMIN_PASSWORD = 'tzviki2026';

const Admin = {
  isAdmin() { return State.isAdmin === true; },
  enable() {
    State.isAdmin = true;
    try { localStorage.setItem('tk_admin', '1'); } catch (e) {}
    document.body.classList.add('admin-mode');
    showToast('מצב מנהל מופעל ✓');
    if (State.view === 'settings') Views.render();
  },
  disable() {
    State.isAdmin = false;
    try { localStorage.removeItem('tk_admin'); } catch (e) {}
    document.body.classList.remove('admin-mode');
    showToast('יצאת ממצב מנהל');
    if (State.view === 'settings') Views.go('home');
    else if (State.view === 'settings') Views.render();
  },
  promptLogin() {
    Modal.show(`
      <h3>כניסת מנהל</h3>
      <p>הכנס את סיסמת המנהל כדי לפתוח הגדרות מתקדמות.</p>
      <input type="password" id="admin-pw" placeholder="סיסמה" autofocus />
      <div class="modal-actions">
        <button class="btn btn-ghost" id="admin-cancel">ביטול</button>
        <button class="btn btn-primary" id="admin-ok">כניסה</button>
      </div>
    `);
    const submit = () => {
      const v = $('#admin-pw').value;
      if (v === ADMIN_PASSWORD) {
        Modal.hide();
        Admin.enable();
      } else {
        showToast('סיסמה שגויה');
        $('#admin-pw').value = '';
        $('#admin-pw').focus();
      }
    };
    $('#admin-ok').addEventListener('click', submit);
    $('#admin-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    $('#admin-cancel').addEventListener('click', () => Modal.hide());
  },
};

/* ==========================================================================
   Storage
   ========================================================================== */

const Storage = {
  // Active user UID. Set by Auth on login; null when signed out.
  // All user-specific keys are namespaced as `<base>_<uid>` so multiple
  // accounts on the same browser stay completely isolated.
  _uid: null,

  setUid(uid) { this._uid = uid || null; },

  _key(base) { return this._uid ? `${base}_${this._uid}` : null; },

  // Reset all user-specific in-memory state to defaults. Called when
  // switching users (sign in/out) so we never leak data across accounts.
  _resetState() {
    State.liked = [];
    State.playlists = [];
    State.recentPlays = [];
    State.followedArtists = [];
    State.blockedArtists = [];
    State.currentTrack = null;
    State.queue = [];
    State.queueIndex = 0;
    State.position = 0;
    State.duration = 0;
    State.volume = 0.8;
    State.isShuffle = false;
    State.repeatMode = 0;
  },

  load() {
    this._resetState();

    // System-wide keys (admin mode, optional API key) — not per-user
    State.apiKey = localStorage.getItem('tk_api_key') || '';
    State.isAdmin = localStorage.getItem('tk_admin') === '1';

    // Without a logged-in user we don't load any account data.
    if (!this._uid) return;

    try {
      State.liked = JSON.parse(localStorage.getItem(this._key('tk_liked')) || '[]');
      State.playlists = JSON.parse(localStorage.getItem(this._key('tk_playlists')) || '[]');
      State.recentPlays = JSON.parse(localStorage.getItem(this._key('tk_recent')) || '[]');
      State.volume = parseFloat(localStorage.getItem(this._key('tk_volume')) || '0.8');
      State.isShuffle = localStorage.getItem(this._key('tk_shuffle')) === '1';
      State.repeatMode = parseInt(localStorage.getItem(this._key('tk_repeat')) || '0');
      State.followedArtists = JSON.parse(localStorage.getItem(this._key('tk_followed')) || '[]');
      State.blockedArtists = JSON.parse(localStorage.getItem(this._key('tk_blocked')) || '[]');

      // Restore the last-played track + queue + position so the player picks
      // up where the user left off (Spotify-style continuity across refreshes).
      try {
        const raw = localStorage.getItem(this._key('tk_current'));
        if (raw) {
          const saved = JSON.parse(raw);
          if (saved && saved.track && saved.track.id) {
            State.currentTrack = saved.track;
            State.queue = Array.isArray(saved.queue) && saved.queue.length ? saved.queue : [saved.track];
            State.queueIndex = saved.queueIndex || 0;
            State.position = saved.position || 0;
            State.duration = saved.duration || 0;
            State._resumeAt = saved.position || 0;
          }
        }
      } catch (e) { /* ignore */ }
    } catch (e) { console.warn('Storage load failed', e); }
  },

  // One-time migration: hand the original (pre-auth) data to the FIRST user
  // who signs in. Subsequent users get a clean slate because the legacy
  // shared keys are removed once moved into the first user's namespace.
  migrateLegacyData() {
    if (!this._uid) return;
    // If the user already has data under their UID, skip — they're not new.
    if (localStorage.getItem(this._key('tk_playlists')) !== null) return;

    const legacy = [
      'tk_liked', 'tk_playlists', 'tk_recent',
      'tk_followed', 'tk_blocked', 'tk_current',
      'tk_volume', 'tk_shuffle', 'tk_repeat',
    ];
    let migrated = 0;
    for (const k of legacy) {
      const val = localStorage.getItem(k);
      if (val !== null) {
        try {
          localStorage.setItem(`${k}_${this._uid}`, val);
          localStorage.removeItem(k);
          migrated++;
        } catch (e) { /* quota */ }
      }
    }
    if (migrated) console.log('[TK] Migrated', migrated, 'legacy keys to user', this._uid);
  },

  saveApiKey(key) { State.apiKey = key; localStorage.setItem('tk_api_key', key); },

  saveLiked() {
    const k = this._key('tk_liked');
    if (k) localStorage.setItem(k, JSON.stringify(State.liked));
    if (window.CloudStorage) CloudStorage.save('liked', State.liked);
  },
  savePlaylists() {
    const k = this._key('tk_playlists');
    if (k) localStorage.setItem(k, JSON.stringify(State.playlists));
    if (window.CloudStorage) CloudStorage.save('playlists', State.playlists);
  },
  saveRecent() {
    const k = this._key('tk_recent');
    const trimmed = State.recentPlays.slice(0, 30);
    if (k) localStorage.setItem(k, JSON.stringify(trimmed));
    if (window.CloudStorage) CloudStorage.save('recentPlays', trimmed);
  },
  saveFollowed() {
    const k = this._key('tk_followed');
    if (k) localStorage.setItem(k, JSON.stringify(State.followedArtists));
    if (window.CloudStorage) CloudStorage.save('followedArtists', State.followedArtists);
  },
  saveBlocked() {
    const k = this._key('tk_blocked');
    if (k) localStorage.setItem(k, JSON.stringify(State.blockedArtists));
    if (window.CloudStorage) CloudStorage.save('blockedArtists', State.blockedArtists);
  },
  saveCurrent() {
    // Player state stays local only — too chatty for the cloud
    const k = this._key('tk_current');
    if (!k) return;
    try {
      if (!State.currentTrack) {
        localStorage.removeItem(k);
        return;
      }
      localStorage.setItem(k, JSON.stringify({
        track: State.currentTrack,
        queue: State.queue || [],
        queueIndex: State.queueIndex || 0,
        position: State.position || 0,
        duration: State.duration || 0,
      }));
    } catch (e) { /* quota or other */ }
  },
  saveSettings() {
    if (!this._uid) return;
    localStorage.setItem(this._key('tk_volume'), String(State.volume));
    localStorage.setItem(this._key('tk_shuffle'), State.isShuffle ? '1' : '0');
    localStorage.setItem(this._key('tk_repeat'), String(State.repeatMode));
    if (window.CloudStorage) {
      CloudStorage.save('settings', {
        volume: State.volume,
        isShuffle: !!State.isShuffle,
        repeatMode: State.repeatMode || 0,
      });
    }
  },
};

/* ==========================================================================
   DOM helpers
   ========================================================================== */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escapeHtml(str) {
  if (str == null) return '';
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2400);
}

/* ==========================================================================
   Search (Piped API with fallback)
   ========================================================================== */

// Aggressive heuristic that decides whether a YouTube/Invidious result is
// actually a music track (vs. a TV episode, movie, podcast, news clip, etc).
// We keep the filter CONSERVATIVE: better to keep a borderline music video
// than to drop a real song. So we only reject when there's a clear signal
// it's not music.
const NON_MUSIC_TITLE_KEYWORDS = [
  // Hebrew TV / movies / podcasts / news / vlogs
  'פרק ', 'עונה ', 'סדרה', 'הסדרה', 'סרט מלא', 'הסרט המלא', 'טריילר',
  'פודקאסט', 'הפודקאסט', 'ראיון', 'תוכנית', 'התוכנית', 'חדשות', 'דוקומנטרי',
  'הרצאה', 'מערכון', 'סטנדאפ', 'ולוג', 'הליקופטר', 'מחזמר', 'הצגה',
  // English equivalents
  'episode ', ' s0', ' season ', 'season ', 'trailer', 'official trailer',
  'podcast', 'interview', 'vlog ', 'documentary', 'reaction', 'reacts',
  'tutorial', 'gameplay', 'walkthrough', 'review', 'unboxing', 'news ',
  'breaking news', 'highlights', 'recap',
];
function looksLikeMusic(item) {
  if (!item) return false;
  const title = String(item.title || '').toLowerCase();
  const artist = String(item.artist || '').toLowerCase();
  const dur = Number(item.duration || 0);

  // Duration heuristic — songs are typically 30s..12m. Episodes/movies are longer.
  // (We don't reject 0 because some sources don't return a duration.)
  if (dur > 0) {
    if (dur > 12 * 60) return false; // > 12 min → likely TV/movie/podcast
    if (dur < 25)      return false; // < 25 sec → likely a Short / clip / ad
  }

  // Title-keyword block — if the title contains a TV/movie marker, reject.
  for (const kw of NON_MUSIC_TITLE_KEYWORDS) {
    if (title.includes(kw)) return false;
  }
  // Block ranges like "פרק 8" / "Ep. 12" with numbers attached
  if (/\bפרק\s*\d/i.test(item.title || '')) return false;
  if (/\bep\.?\s*\d/i.test(item.title || '')) return false;
  if (/\bs\d+e\d+\b/i.test(item.title || '')) return false;

  // Channel-name signal — block obvious TV / news / sports channels
  const tvChannelHints = [
    'ערוץ הילדים', 'ערוץ ילדים', 'ערוץ התכניות', 'ערוץ התוכניות',
    'התכניות של ילדים', 'דרמה', 'reshet', 'keshet', 'kan11', 'channel 13',
    'news', 'חדשות', 'ynet', 'mako', 'sports', 'ספורט', 'i24',
  ];
  for (const hint of tvChannelHints) {
    if (artist.includes(hint)) return false;
  }

  return true;
}

const Search = {
  cache: new Map(),

  parseISO8601Duration(iso) {
    if (!iso) return 0;
    const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso);
    if (!m) return 0;
    return (parseInt(m[1] || 0) * 3600) + (parseInt(m[2] || 0) * 60) + parseInt(m[3] || 0);
  },

  async queryViaYouTubeApi(q) {
    if (!State.apiKey) throw { code: 'NO_KEY' };
    const sUrl = `${YT_API_BASE}/search?part=snippet&type=video&maxResults=24&videoEmbeddable=true&q=${encodeURIComponent(q)}&key=${State.apiKey}`;
    const sRes = await fetch(sUrl);
    if (!sRes.ok) {
      const err = await sRes.json().catch(() => ({}));
      const reason = err.error?.errors?.[0]?.reason;
      if (sRes.status === 400 || reason === 'badRequest' || reason === 'keyInvalid') throw { code: 'BAD_KEY' };
      if (sRes.status === 403) throw { code: 'QUOTA_OR_FORBIDDEN', message: err.error?.message || '' };
      throw { code: 'HTTP', message: 'שגיאת רשת ' + sRes.status };
    }
    const sData = await sRes.json();
    const ids = (sData.items || []).map((it) => it.id?.videoId).filter(Boolean);
    if (!ids.length) return [];

    // Fetch durations in one batch (cheap: 1 unit per call)
    const dUrl = `${YT_API_BASE}/videos?part=contentDetails&id=${ids.join(',')}&key=${State.apiKey}`;
    let durations = {};
    try {
      const dRes = await fetch(dUrl);
      if (dRes.ok) {
        const dData = await dRes.json();
        for (const v of dData.items || []) {
          durations[v.id] = Search.parseISO8601Duration(v.contentDetails?.duration);
        }
      }
    } catch (e) { /* non-fatal */ }

    return (sData.items || []).map((it) => {
      const id = it.id?.videoId;
      const sn = it.snippet || {};
      return {
        id,
        title: decodeHtmlEntities(sn.title || 'ללא שם'),
        artist: decodeHtmlEntities(sn.channelTitle || 'אמן לא ידוע'),
        duration: durations[id] || 0,
        thumbnail: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      };
    }).filter((t) => t.id);
    // NOTE: Music filtering happens in Search.query so callers (e.g. Spotify
    // import) can opt out via { unfiltered: true } and get raw results.
  },

  async queryViaInvidious(q) {
    const tryInstance = async (base) => {
      const url = `${base}/api/v1/search?q=${encodeURIComponent(q)}&type=video&sort_by=relevance`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } finally {
        clearTimeout(timer);
      }
    };

    const instances = State.invidiousInstance
      ? [State.invidiousInstance, ...INVIDIOUS_INSTANCES.filter((i) => i !== State.invidiousInstance)]
      : INVIDIOUS_INSTANCES;

    let lastErr = null;
    for (const inst of instances) {
      try {
        const data = await tryInstance(inst);
        if (!Array.isArray(data)) throw new Error('Bad response');
        State.invidiousInstance = inst;
        return data
          .filter((it) => it.type === 'video' && it.videoId && !it.liveNow)
          .map((it) => {
            const thumbs = it.authorThumbnails ? [...it.authorThumbnails].sort((a, b) => (b.width || 0) - (a.width || 0)) : [];
            let avatarUrl = thumbs[0]?.url || null;
            if (avatarUrl && !avatarUrl.startsWith('http')) avatarUrl = 'https:' + (avatarUrl.startsWith('//') ? avatarUrl : '//' + avatarUrl);
            return {
              id: it.videoId,
              title: it.title || 'ללא שם',
              artist: it.author || 'אמן לא ידוע',
              duration: it.lengthSeconds || 0,
              thumbnail: `https://i.ytimg.com/vi/${it.videoId}/hqdefault.jpg`,
              artistVerified: !!it.authorVerified,
              artistAvatar: avatarUrl,
              artistChannelId: it.authorId || null,
            };
          });
        // NOTE: filter applied in Search.query — see comment above for why.
      } catch (e) { lastErr = e; continue; }
    }
    throw { code: 'INVIDIOUS_DOWN', lastErr };
  },

  async fetchNewestVideoThumb(query) {
    // Search Invidious for the artist's newest video (their latest single/album drop)
    // and return the high-res YouTube thumbnail. Prefer verified channels so we get
    // official releases, not random uploads.
    const tryInstance = async (base) => {
      const url = `${base}/api/v1/search?q=${encodeURIComponent(query)}&type=video&sort_by=upload_date`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } finally { clearTimeout(timer); }
    };

    const instances = State.invidiousInstance
      ? [State.invidiousInstance, ...INVIDIOUS_INSTANCES.filter((i) => i !== State.invidiousInstance)]
      : INVIDIOUS_INSTANCES;

    for (const inst of instances) {
      try {
        const data = await tryInstance(inst);
        if (!Array.isArray(data)) continue;
        // First verified-author video (= official channel release)
        const verified = data.find((x) => x.type === 'video' && x.videoId && x.authorVerified && !x.liveNow);
        // Fallback: just the first video result
        const item = verified || data.find((x) => x.type === 'video' && x.videoId && !x.liveNow);
        if (!item) continue;
        // mqdefault is 320x180 in native 16:9 (no YouTube-added black bars).
        // hqdefault is 480x360 (4:3 with letterbox bars) — looks bad in a circle.
        return `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
      } catch (e) { continue; }
    }
    return null;
  },

  // Cache for artist thumbnails (in-memory + localStorage, 30 day TTL)
  _artistThumbMem: new Map(),
  _artistThumbCacheKey: 'tk_artist_thumb_cache_v1',
  _artistThumbTTL: 30 * 24 * 60 * 60 * 1000,
  _artistThumbLoadCache() {
    try { return JSON.parse(localStorage.getItem(this._artistThumbCacheKey) || '{}'); } catch (e) { return {}; }
  },
  _artistThumbSaveCache(cache) {
    try { localStorage.setItem(this._artistThumbCacheKey, JSON.stringify(cache)); } catch (e) { /* quota */ }
  },
  _artistThumbCacheGet(key) {
    if (this._artistThumbMem.has(key)) return this._artistThumbMem.get(key);
    const cache = this._artistThumbLoadCache();
    const entry = cache[key];
    if (entry && Date.now() - entry.ts < this._artistThumbTTL) {
      this._artistThumbMem.set(key, entry.url);
      return entry.url;
    }
    return undefined;
  },
  _artistThumbCacheSet(key, url) {
    this._artistThumbMem.set(key, url);
    const cache = this._artistThumbLoadCache();
    cache[key] = { url, ts: Date.now() };
    this._artistThumbSaveCache(cache);
  },

  async fetchArtistThumb(query, wiki) {
    const cacheKey = `${(query || '').toLowerCase().trim()}|${wiki || ''}`;
    const cached = this._artistThumbCacheGet(cacheKey);
    if (cached !== undefined) return cached;
    const result = await this._fetchArtistThumbUncached(query, wiki);
    this._artistThumbCacheSet(cacheKey, result);
    return result;
  },

  async _fetchArtistThumbUncached(query, wiki) {
    // Primary: Wikipedia summary API (real artist face photos, CORS-open)
    if (wiki) {
      try {
        const [lang, title] = wiki.split(':');
        const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const r = await fetch(url, { signal: ctrl.signal });
        clearTimeout(timer);
        if (r.ok) {
          const j = await r.json();
          // Use Wikipedia's pre-rendered thumbnail (always exists at the URL it advertises)
          const pic = j.thumbnail?.source || j.originalimage?.source;
          if (pic) return pic;
        }
      } catch (e) { /* fall through */ }
    }

    // Fallback: Deezer artist DB (works for almost every artist, but often shows album art)
    // Try the original query first, then the cleaned name (strips "Music"/"VEVO"/"Official"
    // suffixes that YouTube channels add — e.g. "EminemMusic" → "Eminem")
    const tryDeezer = async (q) => {
      try {
        // Use Deezer's JSONP (their CORS isn't open) — same trick as the chart loaders
        const j = await jsonp(`https://api.deezer.com/search/artist?q=${encodeURIComponent(q)}&limit=1`, 8000);
        if (!j) return null;
        const a = j.data?.[0];
        if (!a) return null;
        let pic = a?.picture_big || a?.picture_xl || a?.picture_medium;
        if (!pic) return null;
        // Skip the Deezer placeholder (URL has empty hash like /artist//500x500)
        if (/\/artist\/\/\d+x\d+/.test(pic)) return null;
        // Confirm the result actually matches the query (Deezer sometimes returns
        // the closest-name artist for nonsense queries — guard against false matches).
        // Strip spaces so "TheWeeknd" matches "The Weeknd", "Eminem" matches "EminemMusic" etc.
        const stripSpaces = (s) => (s || '').toLowerCase().replace(/[\s\-_]+/g, '').trim();
        const aStripped = stripSpaces(a.name);
        const qStripped = stripSpaces(q);
        const matches = aStripped && qStripped &&
          (aStripped === qStripped || aStripped.includes(qStripped) || qStripped.includes(aStripped));
        if (!matches) return null;
        // 500x500 with no fill border so the natural artist photo fills the circle
        pic = pic.replace(/\d+x\d+-[a-fA-F0-9]+-\d+-\d+-\d+\.jpg$/, '500x500-none-100-0-0.jpg');
        return pic;
      } catch (e) { return null; }
    };
    const dz1 = await tryDeezer(query);
    if (dz1) return dz1;
    const cleaned = cleanArtistName(query);
    if (cleaned && cleaned.toLowerCase() !== query.toLowerCase()) {
      const dz2 = await tryDeezer(cleaned);
      if (dz2) return dz2;
    }

    // Fallback: YouTube channel avatar from Invidious (works for some artists)
    const tryInstance = async (base) => {
      const url = `${base}/api/v1/search?q=${encodeURIComponent(query)}&type=video&sort_by=relevance`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } finally { clearTimeout(timer); }
    };
    const instances = State.invidiousInstance
      ? [State.invidiousInstance, ...INVIDIOUS_INSTANCES.filter((i) => i !== State.invidiousInstance)]
      : INVIDIOUS_INSTANCES;
    for (const inst of instances) {
      try {
        const data = await tryInstance(inst);
        if (!Array.isArray(data)) continue;
        const verified = data.find((x) => x.type === 'video' && x.authorVerified && x.authorThumbnails?.length);
        const any = data.find((x) => x.type === 'video' && x.authorThumbnails?.length);
        const item = verified || any;
        if (!item) continue;
        const thumbs = [...item.authorThumbnails].sort((a, b) => (b.width || 0) - (a.width || 0));
        let url = thumbs[0]?.url;
        if (!url) continue;
        if (!url.startsWith('http')) url = 'https:' + (url.startsWith('//') ? url : '//' + url);
        return url;
      } catch (e) { continue; }
    }
    return null;
  },

  async query(q, opts = {}) {
    // Cache stores RAW results from the search backend; the music filter
    // is applied at output time so we can opt out (e.g. Spotify import).
    const key = `q::${q}`;
    let items;
    if (Search.cache.has(key)) {
      items = Search.cache.get(key);
    } else {
      items = null;

      // If user has set a YouTube API key, prefer it (richer/faster)
      if (State.apiKey) {
        try {
          items = await Search.queryViaYouTubeApi(q);
        } catch (e) {
          if (e.code === 'BAD_KEY' || e.code === 'QUOTA_OR_FORBIDDEN') {
            // Fall through to Invidious silently
          }
          // Network errors also fall through
        }
      }

      // Primary path: Invidious (no key, just works)
      if (items === null) {
        try {
          items = await Search.queryViaInvidious(q);
        } catch (e) {
          throw new Error('שרתי המוזיקה לא זמינים כרגע. נסה שוב בעוד רגע.');
        }
      }
      Search.cache.set(key, items);
    }

    // Default: filter to music-only. Callers that already KNOW they want a
    // music match (Spotify import) pass { unfiltered: true } and get the
    // raw set so the filter doesn't accidentally drop their song.
    if (opts.unfiltered) return items;
    return items.filter(looksLikeMusic);
  },
};

function decodeHtmlEntities(s) {
  if (!s) return '';
  const ta = document.createElement('textarea');
  ta.innerHTML = s;
  return ta.value;
}

// Read an image file from <input type="file">, downscale it to keep localStorage
// small, and return a base64 data URL (image/jpeg, q=0.85).
function fileToResizedDataUrl(file, maxSize = 600) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('not an image'));
      return;
    }
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const ratio = Math.min(maxSize / img.width, maxSize / img.height, 1);
        const w = Math.round(img.width * ratio);
        const h = Math.round(img.height * ratio);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error('decode failed'));
      img.src = fr.result;
    };
    fr.onerror = () => reject(new Error('read failed'));
    fr.readAsDataURL(file);
  });
}

// Re-encode an existing data URL at a smaller size (for retrying when quota fails).
function resizeDataUrl(dataUrl, maxSize, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(maxSize / img.width, maxSize / img.height, 1);
      const w = Math.round(img.width * ratio);
      const h = Math.round(img.height * ratio);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('decode failed'));
    img.src = dataUrl;
  });
}

// Open the OS file picker for an image; resolves with the resized data URL,
// or null if the user cancelled.
function pickImageFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) { resolve(null); return; }
      try {
        const url = await fileToResizedDataUrl(file);
        resolve(url);
      } catch (e) {
        showToast('לא ניתן לטעון את התמונה');
        resolve(null);
      }
    });
    input.click();
  });
}

// Try to load YouTube's HD thumbnail (maxresdefault, 1280x720, sharp 16:9 with
// no letterbox). It doesn't exist for every video, so we preload via Image and
// only swap in if it actually resolves; otherwise we keep the original URL.
function upgradeYouTubeThumbHD(videoId, element, fallbackUrl) {
  if (!videoId || !element) return;
  // Show fallback (hqdefault, 4:3 with letterbox) immediately so user sees something.
  // Add `yt-letterbox` so CSS can zoom in to crop the bars.
  if (fallbackUrl) {
    element.style.backgroundImage = `url(${fallbackUrl})`;
    element.classList.add('yt-letterbox');
  }
  const hd = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  const img = new Image();
  img.onload = () => {
    // maxresdefault returns a tiny 120x90 placeholder when the real HD thumb
    // doesn't exist. Filter those out by checking the actual decoded size.
    if (img.naturalWidth >= 480) {
      element.style.backgroundImage = `url(${hd})`;
      // HD is real 16:9 with no letterbox — drop the zoom crop
      element.classList.remove('yt-letterbox');
    }
  };
  img.src = hd;
}

// Minimal CSV parser that handles quoted values and escaped quotes ("").
// Returns { headers: [], rows: [{column: value, ...}] }.
function parseCSV(text) {
  if (!text) return { headers: [], rows: [] };
  // Strip BOM
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);

  const cells = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else { cur += ch; }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        cells.push(row); row = [];
      } else { cur += ch; }
    }
  }
  if (cur.length || row.length) { row.push(cur); cells.push(row); }

  if (!cells.length) return { headers: [], rows: [] };
  const headers = cells[0].map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < cells.length; i++) {
    const r = cells[i];
    if (!r.length || (r.length === 1 && !r[0].trim())) continue;
    const obj = {};
    headers.forEach((h, j) => { obj[h] = (r[j] || '').trim(); });
    rows.push(obj);
  }
  return { headers, rows };
}

// Strip the noise that YouTube uploaders pile onto their video titles —
// "(Official Music Video)", "[Official Audio]", "(Explicit)", "(4K)",
// "| Lyric Video", "(Remastered 2011)", and the Hebrew equivalents.
// Returns the cleaned title.
//
// Conservative: we only kill suffixes/parens we are SURE are noise. We don't
// touch song-name parens like "Closer (feat. Halsey)" or "Yesterday (Remix)".
const TITLE_NOISE_PATTERNS = [
  // Brackets / parens with these whole phrases inside (case-insensitive)
  /[\(\[][^()\[\]]*\b(?:official\s+(?:music\s+)?(?:video|audio|hd|4k|lyric(?:s)?)|official\s+visualizer|official\s+lyric\s+video|official\s+(?:hd\s+)?video|music\s+video|lyric\s+video|lyrics?\s+video|audio\s+only|visualizer|visualiser|color\s+coded\s+lyrics|hd\s+remaster(?:ed)?|remaster(?:ed)?\s+\d{4}|\d{4}\s+remaster(?:ed)?|hd\s+video|hq\s+audio)[^()\[\]]*[\)\]]/gi,
  // Standalone explicit/clean tags
  /[\(\[]\s*(?:explicit|clean|censored|uncensored|dirty|radio\s*edit|radio\s*version|extended|extended\s+version|extended\s+mix|club\s+mix|hd|4k|hq|stereo|mono)\s*[\)\]]/gi,
  // Hebrew-language uploader noise
  /[\(\[]\s*(?:הקליפ\s*הרשמי|הקליפ|וידאו\s*רשמי|אודיו\s*רשמי|הרשמי|רשמי|HD|איכות\s*גבוהה)\s*[\)\]]/gi,
  // Trailing pipe/dash + noise word: "Song Title | Official Music Video"
  /\s*[|–—-]\s*(?:official\s+(?:music\s+)?(?:video|audio|lyric\s*(?:video)?)|music\s+video|lyric\s+video|audio|visualizer|visualiser|hd|4k|hq|explicit|with\s+lyrics?|lyrics?)\s*$/gi,
  // Trailing "Official Music Video" without separator
  /\s+official\s+(?:music\s+)?(?:video|audio|visualizer)\s*$/gi,
  // Producer credits — "(prod. by X)", "(produced by X)", "(prod X)"
  /[\(\[]\s*(?:prod(?:uced)?\.?\s*(?:by\s+)?[^()\[\]]*)\s*[\)\]]/gi,
  // Lyric tags
  /[\(\[]\s*(?:with\s+lyrics?|lyrics?\s*video|lyrics?)\s*[\)\]]/gi,
  // Empty parens left over after stripping (e.g. "Song ()")
  /[\(\[]\s*[\)\]]/g,
];
function cleanTrackTitle(raw) {
  if (!raw) return '';
  let t = String(raw);
  let prev;
  // Run repeatedly so nested patterns ("(Official) (Audio)") all collapse
  do {
    prev = t;
    for (const re of TITLE_NOISE_PATTERNS) t = t.replace(re, '');
  } while (t !== prev);
  return t.replace(/\s{2,}/g, ' ').replace(/^[\s|–—-]+|[\s|–—-]+$/g, '').trim();
}

// YouTube uploads often put the artist into the title as "Artist - Song" while
// the channel title is something like "ArtistVEVO" or "Artist - Topic". Pull
// the actual song name out so the row reads cleanly.
//
// Returns { displayTitle, displayArtist } — both already cleaned of noise.
// Falls back gracefully when the title doesn't follow that pattern.
function splitArtistFromTitle(rawTitle, rawArtist) {
  const cleanedArtist = cleanArtistName(rawArtist) || '';
  const cleaned = cleanTrackTitle(rawTitle) || '';

  // Look for a clear "Artist - Song" or "Artist – Song" or "Artist | Song"
  // separator. Use the first one only (some titles have multiple dashes).
  const m = cleaned.match(/^\s*(.+?)\s+[-–—|]\s+(.+?)\s*$/);
  if (m) {
    const left = m[1].trim();
    const right = m[2].trim();
    const a = cleanedArtist.toLowerCase();
    const lLow = left.toLowerCase();
    // If the left side matches/contains the channel artist, the right side
    // is the song name. (Or vice versa for Hebrew RTL uploads.)
    if (a && (lLow === a || lLow.includes(a) || a.includes(lLow))) {
      return { displayTitle: right, displayArtist: cleanedArtist || left };
    }
    // RTL case — many Hebrew artists upload as "Song - Artist"
    const rLow = right.toLowerCase();
    if (a && (rLow === a || rLow.includes(a) || a.includes(rLow))) {
      return { displayTitle: left, displayArtist: cleanedArtist || right };
    }
    // No clear channel match → use "Artist - Song" convention (universal on
    // YouTube). The channel name is treated as auxiliary uploader info.
    // We prefer the title-derived artist because it's far more accurate than
    // a label/VEVO channel name (e.g. "Drake - God's Plan" uploaded by
    // "DrakeVEVO" → user wants to see artist=Drake, not DrakeVEVO).
    return { displayTitle: right, displayArtist: left };
  }
  // No separator → the whole cleaned string is the title
  return { displayTitle: cleaned, displayArtist: cleanedArtist };
}

// Render an artist string ("Sia, Sean Paul" or "Eminem") as one or more
// clickable spans. Each clickable span navigates to that artist's category
// page via a delegated click handler on document.
function renderClickableArtists(artistStr) {
  if (!artistStr) return '';
  const cleaned = cleanArtistName(artistStr);
  if (!cleaned) return '';
  // Split on common multi-artist delimiters (comma, ampersand, feat./ft./X)
  const parts = cleaned
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i)
    .map((a) => a.trim())
    .filter(Boolean);
  if (!parts.length) return escapeHtml(cleaned);
  return parts
    .map((a) => `<span class="artist-link" data-artist="${escapeHtml(a)}">${escapeHtml(a)}</span>`)
    .join(', ');
}

// Strip YouTube channel suffixes so "EminemMusic", "TheWeekndVEVO", "Drake - Topic"
// all collapse to the artist's actual name. Used for both display and Deezer lookup.
function cleanArtistName(name) {
  if (!name) return '';
  let n = String(name).replace(/\s*-\s*Topic\s*$/i, '').trim();
  // Strip Hebrew/English channel suffixes that YouTube tacks onto official channels
  const suffixes = [
    'VEVO', 'Vevo', 'Music', 'Official', 'Records', 'Channel', 'TV',
    'הערוץ הרשמי', 'הרשמי', 'מוזיקה', 'הערוץ הרשמי של',
  ];
  for (const s of suffixes) {
    const re = new RegExp(`\\s*-?\\s*${s}\\s*$`);
    if (re.test(n)) {
      const cleaned = n.replace(re, '').trim();
      if (cleaned.length >= 2) n = cleaned;
    }
  }
  return n;
}

/* ==========================================================================
   YouTube player
   ========================================================================== */

function initYTPlayer() {
  if (State.ytPlayer) return;
  State.ytPlayer = new YT.Player('yt-player', {
    height: '1',
    width: '1',
    playerVars: {
      autoplay: 0,
      controls: 0,
      disablekb: 1,
      fs: 0,
      modestbranding: 1,
      playsinline: 1,
      rel: 0,
    },
    events: {
      onReady: onYTReady,
      onStateChange: onYTStateChange,
      onError: onYTError,
    },
  });
}

window.onYouTubeIframeAPIReady = initYTPlayer;

// Race protection: poll for YT.Player to be ready and init manually if the
// API loaded before our callback was registered (or YT.loaded never flips).
(function pollYT() {
  if (State.ytPlayer) return;
  if (typeof YT !== 'undefined' && typeof YT.Player === 'function') {
    initYTPlayer();
    return;
  }
  setTimeout(pollYT, 200);
})();

function onYTReady() {
  State.ytReady = true;
  State.ytPlayer.setVolume(Math.round(State.volume * 100));
  // If the user clicked play before the iframe finished loading, fulfill that
  // request now so they don't have to click again.
  if (State._pendingTrackId) {
    const id = State._pendingTrackId;
    State._pendingTrackId = null;
    State.ytPlayer.loadVideoById(id);
    return;
  }
  // Spotify-style continuity: if the page loaded with a saved current track,
  // cue (don't auto-play; browsers block silent autoplay) it at the saved
  // position so the user can hit Play to resume right where they left off.
  if (State.currentTrack && State.currentTrack.id) {
    try {
      State.ytPlayer.cueVideoById({
        videoId: State.currentTrack.id,
        startSeconds: State._resumeAt || 0,
      });
    } catch (e) { /* fall back: no resume */ }
  }
}

function onYTStateChange(e) {
  // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
  if (e.data === YT.PlayerState.PLAYING) {
    State.isPlaying = true;
    State.duration = State.ytPlayer.getDuration() || 0;
    Player.updatePlayBtn();
    Player.startProgress();
    $('#time-total').textContent = formatTime(State.duration);
    const fpTotal = $('#fp-time-total'); if (fpTotal) fpTotal.textContent = formatTime(State.duration);
  } else if (e.data === YT.PlayerState.PAUSED) {
    State.isPlaying = false;
    Player.updatePlayBtn();
    Player.stopProgress();
  } else if (e.data === YT.PlayerState.ENDED) {
    State.isPlaying = false;
    Player.updatePlayBtn();
    Player.stopProgress();
    Player.next(true);
  }
}

function onYTError(e) {
  console.warn('YT error', e.data);
  showToast('לא ניתן לנגן את השיר הזה — מדלג');
  setTimeout(() => Player.next(true), 600);
}

/* ==========================================================================
   Player
   ========================================================================== */

const Player = {
  play(track, queue = null, index = 0) {
    if (!track) return;
    if (queue) {
      State.queue = queue.slice();
      State.queueIndex = index;
    }
    // Update state and UI FIRST so the player bar always reflects what the user
    // clicked — even if the YouTube iframe isn't ready yet (which used to cause
    // a "בחר שיר כדי להתחיל" ghost state when clicking too fast on page load).
    State.currentTrack = track;
    State.position = 0; // fresh play, not a resume
    State._resumeAt = 0;
    State.recentPlays = [track, ...State.recentPlays.filter((t) => t.id !== track.id)].slice(0, 30);
    Storage.saveRecent();
    Storage.saveCurrent();

    Player.renderNow();
    Views.markPlayingTracks();

    // Auto-open the Now-Playing panel when a track starts (Spotify-style).
    // Respects the user's "auto-open" preference + their session-level close.
    const autoOpenSetting = localStorage.getItem('tk_now_panel_auto') !== '0';
    if (UI && UI.setNowPanelOpen && autoOpenSetting && !State._userClosedNowPanel) {
      UI.setNowPanelOpen(true);
    }

    if (!State.ytReady) {
      // Defer actual playback until the YT iframe finishes loading
      State._pendingTrackId = track.id;
      showToast('מתחיל בעוד רגע...');
      return;
    }
    State._pendingTrackId = null;
    try {
      State.ytPlayer.loadVideoById(track.id);
    } catch (e) {
      console.warn('loadVideoById failed', e);
      showToast('שגיאה בנגן — נסה שוב');
      return;
    }

    // Watchdog: if the YT iframe doesn't actually pick up the new video within
    // ~2.5s (rare race condition where loadVideoById is silently ignored when
    // the player is mid-buffering), retry once.
    const expectedId = track.id;
    if (State._loadWatchdog) clearTimeout(State._loadWatchdog);
    State._loadWatchdog = setTimeout(() => {
      try {
        if (State.currentTrack?.id !== expectedId) return; // user moved on
        const url = State.ytPlayer.getVideoUrl?.() || '';
        const playerState = State.ytPlayer.getPlayerState?.();
        // If the player is still on a different video OR stuck unstarted, retry
        const onWrongVideo = url && !url.includes(expectedId);
        const stuckUnstarted = playerState === -1;
        if (onWrongVideo || stuckUnstarted) {
          State.ytPlayer.loadVideoById(expectedId);
        }
      } catch (e) { /* ignore */ }
    }, 2500);
  },

  toggle() {
    if (!State.currentTrack) {
      // Start playing first available recent or recommended
      if (State.recentPlays[0]) Player.play(State.recentPlays[0]);
      return;
    }
    // Mobile YouTube iframe sometimes drops state-change events, so we
    // flip the icon optimistically here. The real YT event will reconcile
    // a moment later if it arrives.
    if (State.isPlaying) {
      try { State.ytPlayer && State.ytPlayer.pauseVideo && State.ytPlayer.pauseVideo(); } catch (e) {}
      State.isPlaying = false;
      Player.updatePlayBtn();
      Player.stopProgress();
    } else {
      try { State.ytPlayer && State.ytPlayer.playVideo && State.ytPlayer.playVideo(); } catch (e) {}
      State.isPlaying = true;
      Player.updatePlayBtn();
      Player.startProgress();
    }
  },

  // Append tracks to the playback queue without interrupting what's playing.
  // If nothing is playing yet, start the first track.
  addToQueue(tracks) {
    if (!Array.isArray(tracks) || !tracks.length) return;
    if (!State.currentTrack || !State.queue.length) {
      Player.play(tracks[0], tracks, 0);
      if (tracks.length > 1) showToast(`${tracks.length} שירים נוספו לתור`);
      return;
    }
    // Dedupe — don't re-add tracks already in the queue
    const existing = new Set(State.queue.map((t) => t.id));
    const fresh = tracks.filter((t) => !existing.has(t.id));
    if (!fresh.length) {
      showToast('כל השירים כבר בתור');
      return;
    }
    State.queue = [...State.queue, ...fresh];
    Storage.saveCurrent();
    showToast(`${fresh.length} שירים נוספו לתור`);
  },

  next(autoFromEnd = false) {
    if (State.repeatMode === 2 && autoFromEnd) {
      State.ytPlayer.seekTo(0, true);
      State.ytPlayer.playVideo();
      return;
    }
    if (!State.queue.length) return;
    let next;
    if (State.isShuffle) {
      next = Math.floor(Math.random() * State.queue.length);
      if (next === State.queueIndex && State.queue.length > 1) next = (next + 1) % State.queue.length;
    } else {
      next = State.queueIndex + 1;
      if (next >= State.queue.length) {
        if (State.repeatMode === 1) next = 0;
        else return;
      }
    }
    State.queueIndex = next;
    Player.play(State.queue[next], null);
  },

  prev() {
    if (State.position > 3) {
      State.ytPlayer.seekTo(0, true);
      return;
    }
    if (!State.queue.length) return;
    let p = State.queueIndex - 1;
    if (p < 0) {
      if (State.repeatMode === 1) p = State.queue.length - 1;
      else p = 0;
    }
    State.queueIndex = p;
    Player.play(State.queue[p], null);
  },

  seekToFraction(frac) {
    if (!State.duration) return;
    State.ytPlayer.seekTo(frac * State.duration, true);
  },

  setVolume(v) {
    State.volume = Math.max(0, Math.min(1, v));
    if (State.ytReady) State.ytPlayer.setVolume(Math.round(State.volume * 100));
    $('#volume-fill').style.width = (State.volume * 100) + '%';
    Storage.saveSettings();
  },

  toggleShuffle() {
    State.isShuffle = !State.isShuffle;
    $('#shuffle-btn').classList.toggle('active', State.isShuffle);
    const fpShuffle = $('#fp-shuffle-btn');
    if (fpShuffle) fpShuffle.classList.toggle('active', State.isShuffle);
    Storage.saveSettings();
    showToast(State.isShuffle ? 'ערבוב הופעל' : 'ערבוב כבוי');
  },

  toggleRepeat() {
    State.repeatMode = (State.repeatMode + 1) % 3;
    const btn = $('#repeat-btn');
    btn.classList.toggle('active', State.repeatMode > 0);
    btn.dataset.mode = String(State.repeatMode);
    const fpRepeat = $('#fp-repeat-btn');
    if (fpRepeat) {
      fpRepeat.classList.toggle('active', State.repeatMode > 0);
      fpRepeat.dataset.mode = String(State.repeatMode);
    }
    Storage.saveSettings();
    showToast(['חזרה כבויה', 'חזרה על הרשימה', 'חזרה על שיר אחד'][State.repeatMode]);
  },

  toggleLike(track = State.currentTrack) {
    if (!track) return;
    const idx = State.liked.findIndex((t) => t.id === track.id);
    if (idx >= 0) {
      State.liked.splice(idx, 1);
      showToast('הוסר מהאהובים');
    } else {
      State.liked.unshift(track);
      showToast('נוסף לאהובים 💖');
    }
    Storage.saveLiked();
    Player.renderNow();
    UI.renderSidebar();
    Views.refreshLikedIndicators();
    if (State.view === 'liked' || State.view === 'library') Views.render();
  },

  isLiked(id) { return State.liked.some((t) => t.id === id); },

  updatePlayBtn() {
    const playIcon = $('.play-icon');
    const pauseIcon = $('.pause-icon');
    if (State.isPlaying) {
      playIcon.style.display = 'none';
      pauseIcon.style.display = 'block';
    } else {
      playIcon.style.display = 'block';
      pauseIcon.style.display = 'none';
    }
    // Mirror to mini-bar play button
    const miniPlay = $('.mini-play-icon');
    const miniPause = $('.mini-pause-icon');
    if (miniPlay && miniPause) {
      miniPlay.style.display = State.isPlaying ? 'none' : 'block';
      miniPause.style.display = State.isPlaying ? 'block' : 'none';
    }
    // Mirror to full-screen player play button
    const fpPlay = $('.fp-play-icon');
    const fpPause = $('.fp-pause-icon');
    if (fpPlay && fpPause) {
      fpPlay.style.display = State.isPlaying ? 'none' : 'block';
      fpPause.style.display = State.isPlaying ? 'block' : 'none';
    }
    // Mirror the state on <body> so CSS can pause the playing-track bars
    // animation when audio is paused.
    document.body.classList.toggle('is-playing', State.isPlaying);
  },

  startProgress() {
    Player.stopProgress();
    let lastSavedSec = -10;
    State.progressTimer = setInterval(() => {
      if (!State.ytReady || !State.ytPlayer.getCurrentTime) return;
      // Don't fight the user while they're dragging the seek bar
      if (Player._dragSeeking) return;
      State.position = State.ytPlayer.getCurrentTime() || 0;
      const frac = State.duration ? (State.position / State.duration) : 0;
      const pct = (frac * 100) + '%';
      $('#progress-fill').style.width = pct;
      $('#time-current').textContent = formatTime(State.position);
      // Mirror progress to mini bar + full-screen player
      const miniFill = $('#mini-progress-fill'); if (miniFill) miniFill.style.width = pct;
      const fpFill = $('#fp-progress-fill'); if (fpFill) fpFill.style.width = pct;
      const fpCur = $('#fp-time-current'); if (fpCur) fpCur.textContent = formatTime(State.position);
      // Persist position every ~3 seconds so refresh resumes near where you left off
      if (Math.abs(State.position - lastSavedSec) >= 3) {
        lastSavedSec = State.position;
        Storage.saveCurrent();
      }
    }, 500);
  },

  stopProgress() {
    if (State.progressTimer) {
      clearInterval(State.progressTimer);
      State.progressTimer = null;
    }
  },

  renderNow() {
    const t = State.currentTrack;
    const npContent = $('#now-panel-content');
    const npEmpty = $('#now-panel-empty');
    if (!t) {
      $('#player-title').textContent = 'בחר שיר כדי להתחיל';
      $('#player-artist').textContent = 'TK Music';
      $('#player-art').style.backgroundImage = '';
      $('#player-like').classList.remove('liked');
      // Mirror to full-screen player
      const fpT = $('#fp-title'); if (fpT) fpT.textContent = 'בחר שיר כדי להתחיל';
      const fpA = $('#fp-artist'); if (fpA) fpA.textContent = 'TK Music';
      const fpArt = $('#fp-art'); if (fpArt) fpArt.style.backgroundImage = '';
      const fpAdd = $('#fp-add-btn'); if (fpAdd) fpAdd.classList.remove('liked');
      const miniAdd = $('#mini-add-btn'); if (miniAdd) miniAdd.classList.remove('liked');
      if (npContent) npContent.hidden = true;
      if (npEmpty) npEmpty.hidden = false;
      return;
    }
    // Strip uploader noise ("Official Music Video" etc.) and split a baked-in
    // artist out of the YouTube title so the player reads cleanly.
    const { displayTitle: nowTitle, displayArtist: nowArtist } = splitArtistFromTitle(t.title, t.artist);
    const playerTitleClean = nowTitle || cleanTrackTitle(t.title) || t.title;
    const playerArtistClean = nowArtist || cleanArtistName(t.artist) || t.artist;
    $('#player-title').textContent = playerTitleClean;
    $('#player-artist').innerHTML = renderClickableArtists(playerArtistClean);
    $('#player-art').style.backgroundImage = `url(${t.thumbnail})`;
    $('#player-art').innerHTML = '';
    $('#player-like').classList.toggle('liked', Player.isLiked(t.id));
    // Mirror to full-screen player + mini-bar liked state
    const fpT = $('#fp-title'); if (fpT) fpT.textContent = playerTitleClean;
    const fpA = $('#fp-artist'); if (fpA) fpA.innerHTML = renderClickableArtists(playerArtistClean);
    const fpArt = $('#fp-art');
    if (fpArt) {
      fpArt.style.backgroundImage = `url(${t.thumbnail})`;
      fpArt.innerHTML = '';
    }
    const fpAdd = $('#fp-add-btn'); if (fpAdd) fpAdd.classList.toggle('liked', Player.isLiked(t.id));
    const miniAdd = $('#mini-add-btn'); if (miniAdd) miniAdd.classList.toggle('liked', Player.isLiked(t.id));

    // Now-Playing panel content
    if (npContent && npEmpty) {
      npEmpty.hidden = true;
      npContent.hidden = false;
      $('#now-panel-title').textContent = playerTitleClean;
      $('#now-panel-artist').innerHTML = renderClickableArtists(playerArtistClean);
      // Show hqdefault immediately, then upgrade to HD (maxresdefault) if available
      upgradeYouTubeThumbHD(t.id, $('#now-panel-art'), t.thumbnail);
      $('#now-panel-like').classList.toggle('liked', Player.isLiked(t.id));
      Player.loadRelated(t);
    }
  },

  // Fetch and render "Related songs" — more by the current artist (Spotify-style).
  // Caches per artist via Search.query's built-in cache.
  async loadRelated(track) {
    const wrap = $('#now-related');
    const list = $('#now-related-list');
    if (!wrap || !list) return;
    const artist = cleanArtistName(track.artist);
    if (!artist || artist === 'אמן לא ידוע') {
      wrap.hidden = true;
      return;
    }
    // Skip refetch if we already showed related for this artist
    if (Player._relatedArtist === artist.toLowerCase()) {
      wrap.hidden = false;
      return;
    }
    Player._relatedArtist = artist.toLowerCase();

    wrap.hidden = false;
    list.innerHTML = '<div class="now-related-loader"><span></span><span></span><span></span></div>';

    try {
      const results = await Search.query(artist);
      // Skip the currently playing track and dedupe by id
      const seen = new Set([track.id]);
      const related = [];
      for (const r of results) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        related.push(r);
        if (related.length >= 6) break;
      }
      // Bail if the user has already moved to a different track
      if (Player._relatedArtist !== artist.toLowerCase()) return;
      if (!related.length) {
        wrap.hidden = true;
        return;
      }
      list.innerHTML = related.map((r) => `
        <div class="now-related-card" data-rel-id="${escapeHtml(r.id)}">
          <div class="now-related-thumb" style="background-image:url('${escapeHtml(r.thumbnail || '')}')"></div>
          <div class="now-related-title">${escapeHtml(r.title)}</div>
          <div class="now-related-artist">${escapeHtml(r.artist)}</div>
        </div>
      `).join('');
      list.querySelectorAll('.now-related-card').forEach((el) => {
        el.addEventListener('click', () => {
          const id = el.dataset.relId;
          const idx = related.findIndex((x) => x.id === id);
          if (idx >= 0) Player.play(related[idx], related, idx);
        });
      });
    } catch (e) {
      wrap.hidden = true;
      Player._relatedArtist = null;
    }
  },
};

/* ==========================================================================
   Playlists
   ========================================================================== */

const Playlists = {
  create(name) {
    const p = {
      id: 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      name: name || 'פלייליסט חדש',
      tracks: [],
      createdAt: Date.now(),
    };
    State.playlists.unshift(p);
    Storage.savePlaylists();
    UI.renderSidebar();
    return p;
  },
  remove(id) {
    State.playlists = State.playlists.filter((p) => p.id !== id);
    Storage.savePlaylists();
    UI.renderSidebar();
    if (State.view.startsWith('playlist:')) Views.go('library');
  },
  rename(id, name) {
    const p = State.playlists.find((x) => x.id === id);
    if (p) {
      p.name = name;
      Storage.savePlaylists();
      UI.renderSidebar();
      if (State.view === 'playlist:' + id) Views.render();
    }
  },
  async setCover(id, dataUrl) {
    const p = State.playlists.find((x) => x.id === id);
    if (!p) return;

    // Try saving with progressively smaller versions if localStorage is full.
    // Each attempt re-encodes the image smaller so we eventually fit even on
    // browsers with a tight quota and a lot of cached data.
    const attempts = [
      { size: 600, q: 0.85 },
      { size: 400, q: 0.8 },
      { size: 280, q: 0.75 },
      { size: 180, q: 0.7 },
    ];

    const trySave = async () => {
      for (const a of attempts) {
        try {
          const url = await resizeDataUrl(dataUrl, a.size, a.q);
          p.cover = url;
          Storage.savePlaylists();
          return true;
        } catch (e) {
          delete p.cover;
        }
      }
      return false;
    };

    let saved = await trySave();

    // If still no good, free space by dropping non-essential caches and retry.
    if (!saved) {
      try {
        localStorage.removeItem('tk_artist_thumbs_v11');
        localStorage.removeItem('tk_deezer_charts_v1');
        localStorage.removeItem('tk_hot_albums_v1');
        localStorage.removeItem('tk_artist_thumb_cache_v1');
      } catch (e) { /* ignore */ }
      saved = await trySave();
      if (saved) showToast('התמונה הוחלפה (נוקה cache)');
    } else {
      showToast('התמונה הוחלפה');
    }

    if (!saved) {
      showToast('אין מספיק מקום לשמירת התמונה');
      return;
    }

    UI.renderSidebar();
    if (State.view === 'playlist:' + id) Views.render();
  },
  removeCover(id) {
    const p = State.playlists.find((x) => x.id === id);
    if (!p || !p.cover) return;
    delete p.cover;
    Storage.savePlaylists();
    UI.renderSidebar();
    if (State.view === 'playlist:' + id) Views.render();
  },
  togglePrivate(id) {
    const p = State.playlists.find((x) => x.id === id);
    if (!p) return;
    p.private = !p.private;
    Storage.savePlaylists();
    showToast(p.private ? '🔒 הפלייליסט פרטי' : '🌐 הפלייליסט ציבורי');
  },
  toggleExcludeFromTaste(id) {
    const p = State.playlists.find((x) => x.id === id);
    if (!p) return;
    p.excludeFromTaste = !p.excludeFromTaste;
    Storage.savePlaylists();
    showToast(p.excludeFromTaste
      ? `${p.name} לא ייחשב בהמלצות שלך`
      : `${p.name} שוב נחשב בהמלצות שלך`);
  },
  addTrack(id, track) {
    const p = State.playlists.find((x) => x.id === id);
    if (!p) return;
    if (p.tracks.some((t) => t.id === track.id)) {
      showToast('השיר כבר ברשימה');
      return;
    }
    p.tracks.unshift(track);
    Storage.savePlaylists();
    UI.renderSidebar();
    showToast(`נוסף ל${p.name}`);
    if (State.view === 'playlist:' + id) Views.render();
  },
  removeTrack(id, trackId) {
    const p = State.playlists.find((x) => x.id === id);
    if (!p) return;
    p.tracks = p.tracks.filter((t) => t.id !== trackId);
    Storage.savePlaylists();
    UI.renderSidebar();
    if (State.view === 'playlist:' + id) Views.render();
  },
  get(id) { return State.playlists.find((x) => x.id === id); },
};

/* ==========================================================================
   Modal
   ========================================================================== */

const Modal = {
  show(html) {
    $('#modal-body').innerHTML = html;
    $('#modal').classList.add('show');
  },
  hide() {
    $('#modal').classList.remove('show');
    $('#modal-body').innerHTML = '';
  },
  prompt(title, desc, defaultVal, onSubmit) {
    Modal.show(`
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(desc)}</p>
      <input type="text" id="modal-input" value="${escapeHtml(defaultVal || '')}" autofocus />
      <div class="modal-actions">
        <button class="btn btn-ghost" id="modal-cancel">ביטול</button>
        <button class="btn btn-primary" id="modal-ok">אישור</button>
      </div>
    `);
    const input = $('#modal-input');
    input.focus();
    input.select();
    const submit = () => {
      const v = input.value.trim();
      if (!v) return;
      onSubmit(v);
      Modal.hide();
    };
    $('#modal-ok').addEventListener('click', submit);
    $('#modal-cancel').addEventListener('click', Modal.hide);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
      if (e.key === 'Escape') Modal.hide();
    });
  },
};

/* ==========================================================================
   Context menu
   ========================================================================== */

const ContextMenu = {
  show(x, y, items) {
    const el = $('#context-menu');
    el.innerHTML = items.map((it, i) => {
      if (it === '-') return '<hr/>';
      return `<button data-i="${i}">
        ${it.icon || ''}
        <span>${escapeHtml(it.label)}</span>
      </button>`;
    }).join('');
    el.classList.add('show');
    // Position - keep in viewport
    el.style.left = Math.min(x, window.innerWidth - el.offsetWidth - 12) + 'px';
    el.style.top = Math.min(y, window.innerHeight - el.offsetHeight - 12) + 'px';
    el.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = parseInt(btn.dataset.i);
        ContextMenu.hide();
        items[i].action && items[i].action();
      });
    });
  },
  hide() { $('#context-menu').classList.remove('show'); },
};

document.addEventListener('click', (e) => {
  if (!e.target.closest('.context-menu')) ContextMenu.hide();
});
document.addEventListener('scroll', () => ContextMenu.hide(), true);

/* ==========================================================================
   Artists — follow/block/radio/share (used by the right-click context menu)
   ========================================================================== */

const Artists = {
  isFollowing(name) {
    if (!name) return false;
    return State.followedArtists.some((a) => a.toLowerCase() === name.toLowerCase());
  },
  isBlocked(name) {
    if (!name) return false;
    return State.blockedArtists.some((a) => a.toLowerCase() === name.toLowerCase());
  },
  toggleFollow(name) {
    if (!name) return;
    if (Artists.isFollowing(name)) {
      State.followedArtists = State.followedArtists.filter((a) => a.toLowerCase() !== name.toLowerCase());
      showToast(`הפסקת לעקוב אחר ${name}`);
    } else {
      // If they were blocked, unblock them when following
      if (Artists.isBlocked(name)) {
        State.blockedArtists = State.blockedArtists.filter((a) => a.toLowerCase() !== name.toLowerCase());
        Storage.saveBlocked();
      }
      State.followedArtists.unshift(name);
      showToast(`עוקב אחר ${name} ✓`);
    }
    Storage.saveFollowed();
  },
  toggleBlock(name) {
    if (!name) return;
    if (Artists.isBlocked(name)) {
      State.blockedArtists = State.blockedArtists.filter((a) => a.toLowerCase() !== name.toLowerCase());
      showToast(`${name} כבר לא חסום`);
    } else {
      // If they were followed, unfollow when blocking
      if (Artists.isFollowing(name)) {
        State.followedArtists = State.followedArtists.filter((a) => a.toLowerCase() !== name.toLowerCase());
        Storage.saveFollowed();
      }
      State.blockedArtists.unshift(name);
      showToast(`${name} נחסם — לא יופיע בהמלצות`);
    }
    Storage.saveBlocked();
  },
  async playRadio(name) {
    if (!name) return;
    showToast(`טוען רדיו של ${name}...`);
    try {
      const tracks = await Search.query(name);
      if (!tracks || !tracks.length) {
        showToast('לא נמצאו שירים לאמן זה');
        return;
      }
      const shuffled = [...tracks].sort(() => Math.random() - 0.5);
      State.isShuffle = true;
      const sb = $('#shuffle-btn');
      if (sb) sb.classList.add('active');
      Player.play(shuffled[0], shuffled, 0);
    } catch (e) {
      showToast('שגיאה בטעינת רדיו');
    }
  },
  share(name) {
    if (!name) return;
    const url = window.location.origin + window.location.pathname;
    const text = `🎵 תקשיב ל-${name} ב-TK Music`;
    if (navigator.share) {
      navigator.share({ title: `${name} · TK Music`, text, url }).catch(() => {});
      return;
    }
    const fullText = `${text}\n${url}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(fullText).then(
        () => showToast('הקישור הועתק 📋'),
        () => showToast('לא ניתן להעתיק')
      );
    } else {
      showToast(fullText);
    }
  },
};

// SVG icons used by the context menus
const ICON_FOLLOW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>';
const ICON_UNFOLLOW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="17" y1="11" x2="23" y2="11"/></svg>';
const ICON_BLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>';
const ICON_RADIO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></svg>';
const ICON_SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>';
const ICON_QUEUE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="14" y2="12"/><line x1="3" y1="18" x2="14" y2="18"/><polyline points="17 14 21 18 17 22"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
const ICON_IMAGE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
const ICON_DELETE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const ICON_REMOVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="8" y1="12" x2="16" y2="12"/></svg>';
const ICON_PRIVATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
const ICON_PUBLIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';
const ICON_INVITE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const ICON_EXCLUDE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';

// Build + show the Spotify-style artist context menu at (x, y) for the
// given artist name.
function showArtistContextMenu(x, y, artistName) {
  const name = (artistName || '').trim();
  if (!name) return;
  const following = Artists.isFollowing(name);
  const blocked = Artists.isBlocked(name);
  const items = [
    {
      label: following ? 'הפסק לעקוב' : 'עקוב',
      icon: following ? ICON_UNFOLLOW : ICON_FOLLOW,
      action: () => Artists.toggleFollow(name),
    },
    {
      label: blocked ? 'בטל חסימה' : 'אל תנגן את האמן הזה',
      icon: ICON_BLOCK,
      action: () => Artists.toggleBlock(name),
    },
    {
      label: 'נגן רדיו של האמן',
      icon: ICON_RADIO,
      action: () => Artists.playRadio(name),
    },
    '-',
    {
      label: 'שתף',
      icon: ICON_SHARE,
      action: () => Artists.share(name),
    },
  ];
  // Admin-only: nuke artist from the entire site
  if (Auth?.user?.isAdmin) {
    items.push('-');
    items.push({
      label: '🗑️ מחק (Admin)',
      icon: ICON_BLOCK,
      action: () => {
        if (confirm(`למחוק את ${name} מהאתר עבור כל המשתמשים?`)) {
          AdminDeletions.deleteArtist(name);
        }
      },
    });
  }
  ContextMenu.show(x, y, items);
}

// Build + show the Spotify-style playlist context menu at (x, y).
function showPlaylistContextMenu(x, y, playlistId) {
  const p = Playlists.get(playlistId);
  if (!p) return;
  const isPrivate = !!p.private;
  const isExcluded = !!p.excludeFromTaste;

  const items = [
    {
      label: 'הוסף לתור',
      icon: ICON_QUEUE,
      action: () => {
        if (!p.tracks.length) { showToast('הפלייליסט ריק'); return; }
        Player.addToQueue(p.tracks);
      },
    },
    {
      label: 'הסר מהפרופיל',
      icon: ICON_REMOVE,
      action: () => {
        if (confirm(`להסיר את "${p.name}" מהפרופיל שלך?`)) Playlists.remove(playlistId);
      },
    },
    {
      label: 'ערוך פרטים',
      icon: ICON_EDIT,
      action: () => UI.openPlaylistEditModal(playlistId),
    },
    {
      label: 'מחק',
      icon: ICON_DELETE,
      action: () => {
        if (confirm(`למחוק את הפלייליסט "${p.name}"?`)) Playlists.remove(playlistId);
      },
    },
    {
      label: isPrivate ? 'הפוך לציבורי' : 'הפוך לפרטי',
      icon: isPrivate ? ICON_PUBLIC : ICON_PRIVATE,
      action: () => Playlists.togglePrivate(playlistId),
    },
    {
      label: 'הזמן משתפים',
      icon: ICON_INVITE,
      action: () => showToast('בקרוב — שיתוף פעולה על פלייליסטים'),
    },
    {
      label: isExcluded ? 'כלול בטעמים שלי' : 'אל תכלול בטעמים שלי',
      icon: ICON_EXCLUDE,
      action: () => Playlists.toggleExcludeFromTaste(playlistId),
    },
    {
      label: 'העבר לתיקייה',
      icon: ICON_FOLDER,
      action: () => showToast('בקרוב — תיקיות פלייליסטים'),
    },
    {
      label: 'שתף',
      icon: ICON_SHARE,
      action: () => {
        const text = `🎵 תקשיב לפלייליסט "${p.name}" ב-TK Music`;
        const url = window.location.origin + window.location.pathname;
        if (navigator.share) {
          navigator.share({ title: `${p.name} · TK Music`, text, url }).catch(() => {});
        } else if (navigator.clipboard) {
          navigator.clipboard.writeText(`${text}\n${url}`).then(
            () => showToast('הקישור הועתק 📋'),
            () => showToast('לא ניתן להעתיק')
          );
        }
      },
    },
  ];
  ContextMenu.show(x, y, items);
}

// Build + show a generic card context menu (for songs/albums/genres/chart
// playlists — anything where clicking opens a YouTube search via category).
function showCardContextMenu(x, y, ctx) {
  if (!ctx || !ctx.query) return;

  // Helper: search the card's query and return the best matching track
  const findFirstTrack = async () => {
    const tracks = await Search.query(ctx.query);
    return tracks && tracks.length ? tracks[0] : null;
  };

  const items = [
    {
      label: 'נגן',
      icon: ICON_PLAY,
      action: async () => {
        showToast('טוען שירים...');
        try {
          const tracks = await Search.query(ctx.query);
          if (tracks && tracks.length) Player.play(tracks[0], tracks, 0);
          else showToast('לא נמצאו שירים');
        } catch (e) { showToast('שגיאה בטעינה'); }
      },
    },
    {
      label: 'הוסף לתור',
      icon: ICON_QUEUE,
      action: async () => {
        showToast('מוסיף לתור...');
        try {
          const tracks = await Search.query(ctx.query);
          if (tracks && tracks.length) Player.addToQueue(tracks);
          else showToast('לא נמצאו שירים');
        } catch (e) { showToast('שגיאה בטעינה'); }
      },
    },
    {
      label: 'הוסף לאהובים',
      icon: ICON_FOLLOW,
      action: async () => {
        showToast('טוען...');
        try {
          const t = await findFirstTrack();
          if (!t) { showToast('לא נמצאו שירים'); return; }
          if (Player.isLiked(t.id)) showToast('כבר באהובים');
          else Player.toggleLike(t);
        } catch (e) { showToast('שגיאה'); }
      },
    },
    {
      label: 'הוסף לפלייליסט...',
      icon: ICON_QUEUE,
      action: async () => {
        try {
          const t = await findFirstTrack();
          if (!t) { showToast('לא נמצאו שירים'); return; }
          UI.openAddToPlaylistModal(t);
        } catch (e) { showToast('שגיאה'); }
      },
    },
  ];

  // Per-artist actions only if the card actually has a real artist name
  if (ctx.artist) {
    items.push('-');
    items.push({
      label: `עבור ל-${ctx.artist}`,
      icon: ICON_FOLLOW,
      action: () => {
        Views.go('category:' + encodeURIComponent(JSON.stringify({ q: ctx.artist, name: ctx.artist, type: 'artist' })));
      },
    });
    const blocked = Artists.isBlocked(ctx.artist);
    items.push({
      label: blocked ? `בטל חסימה של ${ctx.artist}` : `אל תנגן את ${ctx.artist}`,
      icon: ICON_BLOCK,
      action: () => Artists.toggleBlock(ctx.artist),
    });
  }

  items.push('-');
  items.push({
    label: 'שתף',
    icon: ICON_SHARE,
    action: () => {
      const text = `🎵 ${ctx.name} ב-TK Music`;
      const url = window.location.origin + window.location.pathname;
      if (navigator.share) {
        navigator.share({ title: ctx.name, text, url }).catch(() => {});
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(`${text}\n${url}`).then(
          () => showToast('הקישור הועתק 📋'),
          () => showToast('לא ניתן להעתיק')
        );
      }
    },
  });

  // Admin-only: nuke item from the entire site
  if (Auth?.user?.isAdmin && ctx.type !== 'genre') {
    const labelByType = {
      song: '🗑️ מחק שיר (Admin)',
      album: '🗑️ מחק אלבום (Admin)',
      playlist: '🗑️ מחק פלייליסט (Admin)',
    };
    items.push('-');
    items.push({
      label: labelByType[ctx.type] || '🗑️ מחק (Admin)',
      icon: ICON_BLOCK,
      action: () => {
        if (!confirm(`למחוק את "${ctx.name}" מהאתר עבור כל המשתמשים?`)) return;
        if (ctx.type === 'playlist') {
          AdminDeletions.deletePlaylist({ name: ctx.name });
        } else {
          // song/album use a stable "card name" id
          AdminDeletions.deleteSong({ id: 'card:' + ctx.name, title: ctx.name, artist: ctx.artist });
        }
      },
    });
  }
  ContextMenu.show(x, y, items);
}

// Pull a search query, display name, and (if available) artist out of any
// home-page card. Skips cards that are just artist tiles (those have their
// own dedicated menu).
function extractCardContext(card) {
  if (!card) return null;
  const ds = card.dataset;
  const query = ds.albumQ || ds.deezerTrackQ || ds.topQ || ds.plQ || ds.category;
  if (!query) return null;
  // Determine the card type so admin actions know what to delete
  let type = 'song';
  if (ds.plQ) type = 'playlist';
  else if (ds.albumQ) type = 'album';
  else if (ds.category) type = 'genre';
  const name = card.querySelector('.card-title')?.textContent?.trim() || query;
  const sub = card.querySelector('.card-subtitle')?.textContent?.trim() || '';
  // Filter out generic subtitles that aren't really artist names
  const isRealArtist = sub && !/^\s*(אמן|פלייליסט|אלבום|לחץ|\d+\s*שירים)/.test(sub);
  return { query, name, artist: isRealArtist ? sub : '', type };
}

// Single delegated right-click handler:
//   1. Always block the browser's default menu (Spotify-style "clean" feel)
//   2. For artist/playlist elements — show our custom menu
//   3. Allow the native menu to appear inside <input>/<textarea> so the user
//      can still paste/copy in the search bar etc.
document.addEventListener('contextmenu', (e) => {
  // Allow native menu in editable text fields
  if (e.target.closest('input, textarea, [contenteditable="true"]')) return;

  // From here on, never show the browser's menu
  e.preventDefault();

  // Artist: clickable text link
  const link = e.target.closest('.artist-link');
  if (link) {
    showArtistContextMenu(e.clientX, e.clientY, link.dataset.artist);
    return;
  }
  // Artist: FEATURED card on home
  const fcard = e.target.closest('.card[data-artist-q]');
  if (fcard) {
    showArtistContextMenu(e.clientX, e.clientY, fcard.dataset.artistName || fcard.dataset.artistQ);
    return;
  }
  // Artist: Deezer trending card
  const dcard = e.target.closest('.card[data-deezer-artist-q]');
  if (dcard) {
    showArtistContextMenu(e.clientX, e.clientY, dcard.dataset.deezerArtistName);
    return;
  }
  // Playlist: sidebar item
  const pli = e.target.closest('.playlist-item[data-id]');
  if (pli) {
    showPlaylistContextMenu(e.clientX, e.clientY, pli.dataset.id);
    return;
  }
  // Playlist: card on the library page
  const pcard = e.target.closest('.card[data-pl]');
  if (pcard) {
    showPlaylistContextMenu(e.clientX, e.clientY, pcard.dataset.pl);
    return;
  }
  // Playlist: quick-access tile (data-quick-i is set on every quick card,
  // but only "playlist" type tiles have a usable id)
  const qcard = e.target.closest('.quick-card[data-quick-i]');
  if (qcard) {
    // We don't store the playlist id on the tile directly — find by name
    const name = qcard.querySelector('.quick-name')?.textContent || '';
    const pl = State.playlists.find((x) => x.name === name);
    if (pl) showPlaylistContextMenu(e.clientX, e.clientY, pl.id);
    return;
  }
  // Generic card on home: songs/albums/genres/chart playlists — anything
  // openable via search. Each gets a Play / Add to queue / Go to artist /
  // Share menu.
  const card = e.target.closest('.card[data-album-q], .card[data-deezer-track-q], .card[data-top-q], .card[data-pl-q], .card[data-category]');
  if (card) {
    const ctx = extractCardContext(card);
    if (ctx) showCardContextMenu(e.clientX, e.clientY, ctx);
    return;
  }
  // Otherwise: native menu was already prevented; no custom menu shown
});

/* Long-press on touch devices → fire the same context menu logic.
   Needed because mobile browsers don't generate `contextmenu` events on touch. */
(() => {
  let pressTimer = null;
  let startX = 0;
  let startY = 0;
  let startTarget = null;
  const LONG_PRESS_MS = 500;
  const MOVE_TOLERANCE = 10;

  document.addEventListener('touchstart', (e) => {
    if (e.target.closest('input, textarea, [contenteditable="true"]')) return;
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    startTarget = e.target;
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      // Synthesize a contextmenu event so all the existing handlers fire
      const fake = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: startX,
        clientY: startY,
      });
      // Dispatch from the actual touch target so the right element is matched
      (startTarget || document).dispatchEvent(fake);
      // Light haptic feedback on supported devices
      if (navigator.vibrate) navigator.vibrate(15);
    }, LONG_PRESS_MS);
  }, { passive: true });

  const cancel = () => { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } };
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (Math.abs(t.clientX - startX) > MOVE_TOLERANCE ||
        Math.abs(t.clientY - startY) > MOVE_TOLERANCE) cancel();
  }, { passive: true });
  document.addEventListener('touchend', cancel, { passive: true });
  document.addEventListener('touchcancel', cancel, { passive: true });
})();

/* ==========================================================================
   Views
   ========================================================================== */

const Views = {
  go(view) {
    if (view === State.view) return;
    State.history = State.history.slice(0, State.historyIndex + 1);
    State.history.push(view);
    State.historyIndex = State.history.length - 1;
    State.view = view;
    Views.render();
    UI.updateNav();
    UI.updateHistoryButtons();
    $('#content').scrollTop = 0;
    $('.main').scrollTop = 0;
  },

  back() {
    if (State.historyIndex > 0) {
      State.historyIndex--;
      State.view = State.history[State.historyIndex];
      Views.render();
      UI.updateNav();
      UI.updateHistoryButtons();
    }
  },

  forward() {
    if (State.historyIndex < State.history.length - 1) {
      State.historyIndex++;
      State.view = State.history[State.historyIndex];
      Views.render();
      UI.updateNav();
      UI.updateHistoryButtons();
    }
  },

  render() {
    const v = State.view;
    // Expose the current view as a body attribute so CSS can react
    // (used for mobile-specific tweaks like showing the search input only on /search)
    try { document.body.dataset.view = v.split(':')[0]; } catch (e) {}
    // Keep the mobile bottom-nav highlight in sync with the active view
    try {
      const baseView = v.split(':')[0];
      document.querySelectorAll('.bottom-nav-item[data-bnav]').forEach((el) => {
        el.classList.toggle('active', el.dataset.bnav === baseView);
      });
    } catch (e) {}
    let res;
    if (v === 'home') res = Views.renderHome();
    else if (v === 'search') res = Views.renderSearch();
    else if (v === 'library') res = Views.renderLibrary();
    else if (v === 'liked') res = Views.renderLiked();
    else if (v === 'history') res = Views.renderHistory();
    else if (v === 'settings') res = Views.renderSettings();
    else if (v === 'admin-deletions') res = Views.renderAdminDeletions();
    else if (v.startsWith('playlist:')) res = Views.renderPlaylist(v.slice(9));
    else if (v.startsWith('category:')) res = Views.renderCategory(v.slice(9));
    UI.decorateCardRows();
    return res;
  },

  renderHome() {
    const hour = new Date().getHours();
    const greeting = hour < 5 ? 'לילה טוב' : hour < 12 ? 'בוקר טוב' : hour < 18 ? 'אחר צהריים טובים' : 'ערב טוב';

    let html = `
      <div class="hero hero-compact">
        <div class="hero-content">
          <div class="greeting">${greeting} 👋</div>
          <h1>ברוך הבא ל<span class="grad">TK Music</span></h1>
        </div>
      </div>

      <!-- Spotify-style content filters -->
      <div class="home-filters" id="home-filters">
        <button class="home-filter active" data-filter="all">הכל</button>
        <button class="home-filter" data-filter="music">מוזיקה</button>
        <button class="home-filter" data-filter="artists">אמנים</button>
        <button class="home-filter" data-filter="playlists">פלייליסטים</button>
      </div>
    `;

    // Quick access — Spotify-style "Jump back in" grid: liked songs + user
    // playlists + artists from recent plays. Skip entirely if user is brand new.
    const quickItems = (() => {
      const items = [];
      if (State.liked.length > 0) {
        items.push({ type: 'liked', name: 'שירים אהובים' });
      }
      for (const p of State.playlists.slice(0, 6)) {
        items.push({ type: 'playlist', id: p.id, name: p.name, cover: p.cover });
      }
      const seen = new Set();
      for (const t of State.recentPlays) {
        const an = cleanArtistName(t.artist);
        if (!an || an === 'אמן לא ידוע') continue;
        const key = an.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ type: 'artist', name: an, query: an });
        if (items.length >= 8) break;
      }
      return items.slice(0, 8);
    })();

    if (quickItems.length > 0) {
      html += `
        <section class="section quick-section" data-cat="all">
          <div class="quick-grid">
            ${quickItems.map((it, i) => {
              const coverStyle = it.cover ? `background-image:url('${it.cover}')` : '';
              const coverInner = it.type === 'liked'
                ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7-4.5-9.5-9C1 9 2.5 5 6.5 5c2 0 3.5 1 5.5 3 2-2 3.5-3 5.5-3 4 0 5.5 4 4 7-2.5 4.5-9.5 9-9.5 9z"/></svg>'
                : (it.cover ? '' : escapeHtml((it.name[0] || '?').toUpperCase()));
              const coverCls = `quick-cover ${it.type}-cover${it.cover ? ' has-image' : ''}`;
              return `
                <div class="quick-card" data-quick-i="${i}">
                  <div class="${coverCls}" style="${coverStyle}">${coverInner}</div>
                  <div class="quick-name">${escapeHtml(it.name)}</div>
                </div>
              `;
            }).join('')}
          </div>
        </section>
      `;
    }

    // Top Artists — circular cards, horizontal scroll
    html += `
      <section class="section tk-curated" data-cat="artists">
        <div class="section-header">
          <h2>הזמרים האהובים עליך</h2>
        </div>
        <div class="cards-row">
          ${FEATURED_ARTISTS.map((a) => `
            <div class="card card-artist" data-artist-q="${escapeHtml(a.q)}" data-artist-name="${escapeHtml(a.name)}">
              <div class="card-cover circle ${a.cls}" data-artist-cover="${escapeHtml(a.q)}">
                <div class="card-cover-label">${escapeHtml(a.initials)}</div>
                <div class="card-play">
                  <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
                </div>
              </div>
              <div class="card-title center">${escapeHtml(a.name)}</div>
              <div class="card-subtitle center">אמן</div>
            </div>
          `).join('')}
        </div>
      </section>
    `;

    // Top Songs Israel — Apple Music IL chart
    html += `
      <section class="section tk-curated" id="top-il-songs-section" data-cat="music">
        <div class="section-header">
          <h2>השירים הכי חמים בישראל 🇮🇱</h2>
          <span class="see-all">מתעדכן יומית · Apple Music</span>
        </div>
        <div class="cards-row" id="top-il-songs-row">
          <div class="loader"><span></span><span></span><span></span></div>
        </div>
      </section>
    `;

    // Trending Tracks — populated live from Deezer global chart, updated daily
    html += `
      <section class="section tk-curated" id="trending-tracks-section" data-cat="music">
        <div class="section-header">
          <h2>טרנדים השבוע</h2>
          <span class="see-all">הכי חם עכשיו 🔥</span>
        </div>
        <div class="cards-row" id="trending-tracks-row">
          <div class="loader"><span></span><span></span><span></span></div>
        </div>
      </section>
    `;

    // Top Songs Worldwide — Apple Music US chart (different selection from Deezer)
    html += `
      <section class="section tk-curated" id="top-global-songs-section" data-cat="music">
        <div class="section-header">
          <h2>השירים הכי חמים בעולם 🌍</h2>
          <span class="see-all">צ'ארטים גלובליים · Apple Music</span>
        </div>
        <div class="cards-row" id="top-global-songs-row">
          <div class="loader"><span></span><span></span><span></span></div>
        </div>
      </section>
    `;

    // Hot Albums — populated live from Apple Music (IL + Global), updated daily
    html += `
      <section class="section tk-curated" id="hot-albums-section" data-cat="music">
        <div class="section-header">
          <h2>אלבומים חמים</h2>
          <span class="see-all">מתעדכן יומית · ישראל + עולם</span>
        </div>
        <div class="cards-row" id="hot-albums-row">
          <div class="loader"><span></span><span></span><span></span></div>
        </div>
      </section>
    `;

    // Top Artists Worldwide — populated live from Deezer chart, updated daily
    html += `
      <section class="section tk-curated" id="trending-artists-section" data-cat="artists">
        <div class="section-header">
          <h2>אמנים מובילים בעולם</h2>
          <span class="see-all">הכי מנוגנים השבוע</span>
        </div>
        <div class="cards-row" id="trending-artists-row">
          <div class="loader"><span></span><span></span><span></span></div>
        </div>
      </section>
    `;

    // Top Playlists — Deezer chart playlists, curated worldwide
    html += `
      <section class="section tk-curated" id="top-playlists-section" data-cat="playlists">
        <div class="section-header">
          <h2>פלייליסטים מובילים</h2>
          <span class="see-all">אוספים מובחרים</span>
        </div>
        <div class="cards-row" id="top-playlists-row">
          <div class="loader"><span></span><span></span><span></span></div>
        </div>
      </section>
    `;

    // Recently played — only if data exists
    if (State.recentPlays.length > 0) {
      html += `
        <section class="section tk-curated" data-cat="music">
          <div class="section-header">
            <h2>הושמעו לאחרונה</h2>
          </div>
          <div class="cards-row">
            ${State.recentPlays.slice(0, 14).map((t) => `
              <div class="card track-card" data-track="${escapeHtml(t.id)}" data-track-artist="${escapeHtml(t.artist)}">
                <div class="card-cover" style="background-image:url(${escapeHtml(t.thumbnail)})">
                  <div class="card-play">
                    <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
                  </div>
                </div>
                <div class="card-title">${escapeHtml(t.title)}</div>
                <div class="card-subtitle">${escapeHtml(t.artist)}</div>
              </div>
            `).join('')}
          </div>
        </section>
      `;
    }

    html += `
      <section class="section tk-curated" id="quick-picks-section" data-cat="music">
        <div class="section-header">
          <h2>מומלצים בשבילך</h2>
        </div>
        <div class="loader"><span></span><span></span><span></span></div>
      </section>
    `;

    // Genres / Moods — gradient grid (moved to bottom)
    html += `
      <section class="section tk-curated" data-cat="playlists">
        <div class="section-header">
          <h2>ז'אנרים ומצבי רוח</h2>
        </div>
        <div class="cards-row">
          ${FEATURED_GENRES.map((c) => `
            <div class="card card-genre" data-category="${escapeHtml(c.q)}" data-name="${escapeHtml(c.name)}">
              <div class="card-cover ${c.cls}">
                <div class="card-cover-label">${c.emoji}<br/>${escapeHtml(c.name)}</div>
                <div class="card-play">
                  <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
                </div>
              </div>
              <div class="card-title">${escapeHtml(c.name)}</div>
              <div class="card-subtitle">לחץ כדי לגלות</div>
            </div>
          `).join('')}
        </div>
      </section>
    `;

    $('#content').innerHTML = html;

    // Wire Spotify-style filter pills — show/hide sections by data-cat
    $$('#home-filters .home-filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        const filter = btn.dataset.filter;
        $$('#home-filters .home-filter').forEach((b) => b.classList.toggle('active', b === btn));
        $$('#content .section[data-cat]').forEach((sec) => {
          const cat = sec.dataset.cat;
          // 'all' shows everything; specific filters show matching sections + always-on ('all')
          const show = (filter === 'all') || (cat === filter) || (cat === 'all');
          sec.style.display = show ? '' : 'none';
        });
      });
    });

    // Wire quick-access cards (jump back in)
    $$('.quick-card').forEach((el) => {
      const it = quickItems[parseInt(el.dataset.quickI)];
      if (!it) return;
      el.addEventListener('click', () => {
        if (it.type === 'liked') Views.go('liked');
        else if (it.type === 'playlist') Views.go('playlist:' + it.id);
        else if (it.type === 'artist') {
          Views.go('category:' + encodeURIComponent(JSON.stringify({ q: it.query, name: it.name, type: 'artist' })));
        }
      });
    });

    // Hydrate artist thumbnails in quick-access (Wikipedia / Deezer)
    quickItems.forEach((it, i) => {
      if (it.type !== 'artist') return;
      Search.fetchArtistThumb(it.query).then((url) => {
        if (!url || State.view !== 'home') return;
        const cover = document.querySelector(`.quick-card[data-quick-i="${i}"] .quick-cover`);
        if (!cover) return;
        const img = new Image();
        img.onload = () => {
          cover.classList.add('has-image');
          cover.style.backgroundImage = `url('${url}')`;
          cover.textContent = '';
        };
        img.src = url;
      }).catch(() => {});
    });

    // Wire artist cards. Play button → play the artist's first track directly.
    // Anywhere else on the card → open the artist's page.
    $$('.card[data-artist-q]').forEach((el) => {
      const q = el.dataset.artistQ;
      const name = el.dataset.artistName;
      el.addEventListener('click', (e) => {
        if (e.target.closest('.card-play')) return;
        Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name, type: 'artist' })));
      });
      const playBtn = el.querySelector('.card-play');
      if (playBtn) {
        playBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            const tracks = await Search.query(q);
            if (tracks.length) Player.play(tracks[0], tracks, 0);
            else showToast('לא נמצאו שירים');
          } catch (err) {
            showToast('שגיאה בטעינת השירים');
          }
        });
      }
    });

    // Album cards are wired in Views.loadHotAlbums() after async fetch

    // Wire genre cards
    $$('.card[data-category]').forEach((el) => {
      el.addEventListener('click', () => {
        const q = el.dataset.category;
        const name = el.dataset.name;
        Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name })));
      });
    });

    // Wire track cards
    $$('.card.track-card').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.track;
        const track = State.recentPlays.find((t) => t.id === id);
        if (track) Player.play(track, State.recentPlays, State.recentPlays.indexOf(track));
      });
    });

    // Hydrate artist thumbnails async (one search per artist, cached in localStorage)
    Views.hydrateArtistThumbs();

    // Load real hot albums from Apple Music (IL + Global, daily refresh)
    Views.loadHotAlbums();

    // Load Deezer charts: trending tracks + top artists worldwide (daily refresh)
    Views.loadDeezerCharts();

    // Load Apple Music top songs (Israel + Global)
    Views.loadTopSongs('il', 'top-il-songs-row');
    Views.loadTopSongs('us', 'top-global-songs-row');

    // Load Deezer chart playlists
    Views.loadDeezerPlaylists();

    // Load personalized recommendations based on the user's listening history
    Views.loadQuickPicks();

    Views.markPlayingTracks();
  },

  renderTrackCards(parent, tracks) {
    // Filter out anything an admin has hidden site-wide
    let visible = tracks;
    if (window.AdminDeletions) {
      visible = tracks.filter((t) =>
        !AdminDeletions.isArtistDeleted(t.artist) &&
        !AdminDeletions.isSongDeleted('card:' + t.title)
      );
    }
    parent.innerHTML = visible.map((t) => `
      <div class="card track-card" data-id="${escapeHtml(t.id)}" data-track-artist="${escapeHtml(t.artist || '')}">
        <div class="card-cover" style="background-image:url(${escapeHtml(t.thumbnail)})">
          <div class="card-play">
            <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
          </div>
        </div>
        <div class="card-title">${escapeHtml(t.title)}</div>
        <div class="card-subtitle">${escapeHtml(t.artist)}</div>
      </div>
    `).join('');
    parent.querySelectorAll('.track-card').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.id;
        const idx = tracks.findIndex((t) => t.id === id);
        Player.play(tracks[idx], tracks, idx);
      });
    });
  },

  renderSearch(query) {
    const q = query || $('#search-input').value.trim();
    if (!q) {
      // Spotify-style empty state: short header → genre tiles → popular artists
      const genres = [
        { name: 'פופ ישראלי', q: 'פופ ישראלי', grad: 'linear-gradient(135deg, #ec4899, #a855f7)', emoji: '🎤' },
        { name: 'מזרחית', q: 'מוזיקה מזרחית', grad: 'linear-gradient(135deg, #f59e0b, #ef4444)', emoji: '🌟' },
        { name: 'היפ הופ', q: 'hip hop israel', grad: 'linear-gradient(135deg, #1e293b, #ec4899)', emoji: '🎧' },
        { name: 'פופ', q: 'pop hits 2025', grad: 'linear-gradient(135deg, #06b6d4, #3b82f6)', emoji: '🌍' },
        { name: 'רוק', q: 'rock hits', grad: 'linear-gradient(135deg, #b91c1c, #f97316)', emoji: '🎸' },
        { name: 'אלקטרונית', q: 'electronic music', grad: 'linear-gradient(135deg, #8b5cf6, #06b6d4)', emoji: '🎛️' },
        { name: 'בלאדות', q: 'love songs', grad: 'linear-gradient(135deg, #f97316, #ec4899)', emoji: '💞' },
        { name: 'הפעלה', q: 'workout playlist', grad: 'linear-gradient(135deg, #10b981, #06b6d4)', emoji: '🏋️' },
      ];

      const popularArtists = [
        { name: 'עומר אדם', q: 'עומר אדם' },
        { name: 'אייל גולן', q: 'Eyal Golan' },
        { name: 'משה פרץ', q: 'משה פרץ' },
        { name: 'נועה קירל', q: 'Noa Kirel' },
        { name: 'The Weeknd', q: 'The Weeknd' },
        { name: 'Drake', q: 'Drake' },
        { name: 'Dua Lipa', q: 'Dua Lipa' },
        { name: 'Bad Bunny', q: 'Bad Bunny' },
      ];

      $('#content').innerHTML = `
        <div class="search-page">
          <section class="section">
            <div class="section-header"><h2>עיין בקטגוריות</h2></div>
            <div class="genre-grid">
              ${genres.map((g) => `
                <button class="genre-tile" data-q="${escapeHtml(g.q)}" style="background:${g.grad}">
                  <div class="genre-tile-name">${escapeHtml(g.name)}</div>
                  <div class="genre-tile-emoji">${g.emoji}</div>
                </button>
              `).join('')}
            </div>
          </section>

          <section class="section">
            <div class="section-header"><h2>אמנים פופולריים</h2></div>
            <div class="cards-row">
              ${popularArtists.map((a, i) => {
                const grads = ['gradient', 'gradient-2', 'gradient-3', 'gradient-4', 'gradient-5', 'gradient-6'];
                const cls = grads[i % grads.length];
                const initial = (a.name || '?')[0];
                return `
                  <div class="card card-artist suggestion-artist" data-q="${escapeHtml(a.q)}">
                    <div class="card-cover circle ${cls}">
                      <div class="card-cover-label">${escapeHtml(initial)}</div>
                      <div class="card-play">
                        <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
                      </div>
                    </div>
                    <div class="card-title">${escapeHtml(a.name)}</div>
                    <div class="card-subtitle">אמן</div>
                  </div>
                `;
              }).join('')}
            </div>
          </section>
        </div>
      `;

      // Wire interactions
      $$('.genre-tile, .suggestion-artist').forEach((el) => {
        el.addEventListener('click', () => {
          const q = el.dataset.q;
          if ($('#search-input')) $('#search-input').value = q;
          Views.renderSearch(q);
        });
      });
      return;
    }

    $('#content').innerHTML = `
      <div class="section">
        <div class="section-header"><h2>תוצאות עבור "${escapeHtml(q)}"</h2></div>
        <div class="loader"><span></span><span></span><span></span></div>
      </div>
    `;

    Search.query(q)
      .then((tracks) => {
        if (State.view !== 'search') return;
        if (!tracks.length) {
          $('#content').innerHTML = `
            <div class="empty">
              <div class="empty-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
              </div>
              <h3>לא נמצאו תוצאות</h3>
              <p>נסה ביטוי חיפוש אחר</p>
            </div>
          `;
          return;
        }
        // Build the top artist card — Spotify-style. Universal coverage:
        // every artist in the world that has a YouTube channel can show here.
        // Strategy: rank channels by name match to the query, prefer verified,
        // and merge duplicate channels (different videos by same artist count once).
        const qLower = q.toLowerCase().trim();
        const norm = (s) => (s || '').toLowerCase().replace(/\s*-\s*topic\s*$/i, '').replace(/[\s‏‎]+/g, ' ').trim();
        const matchScore = (t) => {
          const a = norm(t.artist);
          if (!a) return 0;
          if (a === qLower) return 100;
          if (a.startsWith(qLower) || qLower.startsWith(a)) return 80;
          if (a.includes(qLower) || qLower.includes(a)) return 60;
          const qt = qLower.split(/\s+/).filter(Boolean);
          const at = a.split(/\s+/).filter(Boolean);
          const overlap = qt.filter((w) => at.includes(w)).length;
          if (overlap > 0) return 30 + overlap * 8;
          return 0;
        };
        // Build a map of channels (deduped) with their best score + verified flag
        const channelMap = new Map();
        for (const t of tracks) {
          if (!t.artistAvatar || !t.artist) continue;
          const key = t.artistChannelId || t.artist;
          const prev = channelMap.get(key);
          const s = matchScore(t);
          if (!prev || s > prev.score) {
            channelMap.set(key, { track: t, score: s, verified: !!t.artistVerified });
          }
        }
        // Ranked list: verified+score, then verified, then score, then anything else
        const ranked = [...channelMap.values()]
          .filter((c) => c.score > 0 || c.verified)
          .sort((a, b) => {
            // Verified beats unverified at similar score
            if (b.score - a.score !== 0) return b.score - a.score;
            return (b.verified ? 1 : 0) - (a.verified ? 1 : 0);
          });
        const verifiedTrack = ranked[0]?.track || null;
        const topArtist = verifiedTrack ? {
          name: cleanArtistName(verifiedTrack.artist),
          avatar: verifiedTrack.artistAvatar,
          verified: !!verifiedTrack.artistVerified,
        } : null;

        let html = '';
        if (topArtist) {
          html += `
            <div class="search-top-result">
              <div class="search-top-result-card" id="top-artist-card">
                <div class="search-top-artist-avatar" style="background-image:url('${escapeHtml(topArtist.avatar)}')"></div>
                <div class="search-top-meta">
                  <div class="search-top-name">${escapeHtml(topArtist.name)}</div>
                  <div class="search-top-label">אמן</div>
                </div>
                <button class="search-top-play" aria-label="נגן">
                  <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
                </button>
              </div>
            </div>
          `;
        }

        html += `
          <div class="section">
            <div class="section-header">
              <h2>שירים</h2>
              <span class="see-all" id="play-all-results">▶ נגן הכל</span>
            </div>
            <div class="track-list-header">
              <div>#</div><div>כותרת</div><div>משך</div><div></div>
            </div>
            <div class="track-list" id="results-list"></div>
          </div>
        `;

        $('#content').innerHTML = html;
        Views.renderTrackList($('#results-list'), tracks);
        $('#play-all-results').addEventListener('click', () => {
          Player.play(tracks[0], tracks, 0);
        });

        if (topArtist) {
          const artistCard = $('#top-artist-card');
          // Click anywhere on the card → open the artist's full results
          artistCard.addEventListener('click', (e) => {
            if (e.target.closest('.search-top-play')) return;
            Views.go('category:' + encodeURIComponent(JSON.stringify({ q: topArtist.name, name: topArtist.name, type: 'artist' })));
          });
          // Play button → start their top track
          artistCard.querySelector('.search-top-play').addEventListener('click', (e) => {
            e.stopPropagation();
            Player.play(tracks[0], tracks, 0);
          });
          // Upgrade avatar to a real face photo (Wikipedia/Deezer) async
          Search.fetchArtistThumb(topArtist.name).then((url) => {
            if (!url || State.view !== 'search') return;
            const av = artistCard.querySelector('.search-top-artist-avatar');
            if (!av) return;
            const img = new Image();
            img.onload = () => { av.style.backgroundImage = `url('${url}')`; };
            img.src = url;
          }).catch(() => {});
        }
      })
      .catch((err) => {
        $('#content').innerHTML = `
          <div class="empty">
            <div class="empty-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </div>
            <h3>שגיאה בחיפוש</h3>
            <p>${escapeHtml(err.message || 'שגיאה לא ידועה')}</p>
            <button class="btn btn-primary" id="retry-search">נסה שוב</button>
            <button class="btn btn-ghost" id="goto-settings-from-err" style="margin-inline-start:8px">הגדרות</button>
          </div>
        `;
        $('#retry-search').addEventListener('click', () => Views.renderSearch(q));
        $('#goto-settings-from-err').addEventListener('click', () => Views.go('settings'));
      });
  },

  renderSettings() {
    const isAdmin = Admin.isAdmin();
    const hasKey = !!State.apiKey;
    const masked = hasKey ? State.apiKey.slice(0, 8) + '…' + State.apiKey.slice(-4) : '';
    const autoOpenNow = localStorage.getItem('tk_now_panel_auto') !== '0';

    let html = `
      <div class="hero hero-compact">
        <div class="hero-content">
          <div class="greeting">${isAdmin ? 'הגדרות מנהל 🔐' : 'הגדרות'}</div>
          <h1><span class="grad">העדפות</span> אישיות</h1>
        </div>
      </div>

      <section class="section">
        <div class="section-header"><h2>תצוגה</h2></div>
        <div class="settings-card">
          <label class="setting-row">
            <div class="setting-text">
              <div class="setting-name">פתיחה אוטומטית של לוח "מנוגן עכשיו"</div>
              <div class="setting-desc">כשתתחיל לנגן שיר, הלוח ייפתח לבד</div>
            </div>
            <span class="toggle-switch">
              <input type="checkbox" id="setting-auto-now" ${autoOpenNow ? 'checked' : ''}>
              <span class="toggle-knob"></span>
            </span>
          </label>
        </div>
      </section>

      <section class="section">
        <div class="section-header"><h2>נתונים</h2></div>
        <div class="settings-card">
          <div class="setting-row clickable" id="open-history">
            <div class="setting-text">
              <div class="setting-name">היסטוריית נגינה</div>
              <div class="setting-desc">${State.recentPlays.length} שירים · לחץ כדי לפתוח</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <button class="btn btn-ghost" id="clear-history">נקה</button>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:18px;height:18px;color:var(--text-3);"><polyline points="15 18 9 12 15 6"/></svg>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-text">
              <div class="setting-name">Cache תמונות וטרנדים</div>
              <div class="setting-desc">תמונות אמנים, אלבומים חמים וטרנדים נטענו מחדש</div>
            </div>
            <button class="btn btn-ghost" id="clear-cache">נקה</button>
          </div>
        </div>
      </section>
    `;

    if (isAdmin) {
      html += `
      <section class="section">
        <div class="section-header"><h2>🔐 הגדרות מנהל — חיפוש מתקדם</h2></div>
        <div class="settings-card">
          <div class="settings-status ok">
            <div class="status-icon">✓</div>
            <div>
              <div class="status-title">${hasKey ? 'מפתח אישי פעיל' : 'מצב ברירת מחדל'}</div>
              <div class="status-meta">${hasKey ? escapeHtml(masked) : 'משתמש בחיפוש ציבורי (Invidious) — חינם, ללא הגבלה'}</div>
            </div>
          </div>

          <h3 style="margin-top:24px">רוצה תוצאות מהירות יותר? (אופציונלי)</h3>
          <p style="color:var(--text-2);font-size:14px;margin:6px 0 18px;">YouTube API יותר מהיר ויציב. תהליך הקמה — 2 דקות, חינם לחלוטין.</p>
          <ol class="setup-steps">
            <li>
              <span class="step-num">1</span>
              <div>
                <div class="step-title">צור פרויקט ב-Google Cloud</div>
                <div class="step-desc">פתח את <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">console.cloud.google.com</a> והקם פרויקט חדש בשם "TK Music" (או כל שם).</div>
              </div>
            </li>
            <li>
              <span class="step-num">2</span>
              <div>
                <div class="step-title">הפעל YouTube Data API v3</div>
                <div class="step-desc">פתח את <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">הקישור הזה</a> ולחץ "ENABLE".</div>
              </div>
            </li>
            <li>
              <span class="step-num">3</span>
              <div>
                <div class="step-title">צור API Key</div>
                <div class="step-desc">פתח את <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Credentials</a> → "+ CREATE CREDENTIALS" → "API key". העתק את המפתח שיופיע.</div>
              </div>
            </li>
            <li>
              <span class="step-num">4</span>
              <div>
                <div class="step-title">הדבק כאן והתחל לנגן</div>
                <div class="step-desc">המפתח נשמר רק במכשיר שלך — אף אחד אחר לא רואה אותו.</div>
              </div>
            </li>
          </ol>

          <div class="settings-input-row">
            <input type="text" id="api-key-input" placeholder="AIzaSy…" value="${escapeHtml(State.apiKey)}" autocomplete="off" />
            <button class="btn btn-primary" id="save-api-key">${hasKey ? 'עדכן' : 'שמור והתחל'}</button>
          </div>
          ${hasKey ? '<button class="btn btn-ghost" id="remove-api-key" style="margin-top:14px">הסר מפתח</button>' : ''}
          <div class="settings-note">
            <strong>חינמי לחלוטין:</strong> המכסה היומית של Google היא 10,000 נקודות. כל חיפוש = 100 נקודות, כלומר ~100 חיפושים ביום.
          </div>
          <div style="margin-top:24px;border-top:1px solid rgba(255,255,255,0.06);padding-top:16px;">
            <button class="btn btn-ghost" id="admin-logout">🚪 יציאה ממצב מנהל</button>
          </div>
        </div>
      </section>`;
    }

    // Firebase-admin only: link to the "Admin Deletions" page
    if (Auth?.user?.isAdmin) {
      const totalDeleted = (AdminDeletions?.songs?.length || 0)
                         + (AdminDeletions?.playlists?.length || 0)
                         + (AdminDeletions?.artists?.length || 0);
      html += `
      <section class="section">
        <div class="section-header"><h2>👑 מחיקות Admin</h2></div>
        <div class="settings-card">
          <div class="setting-row clickable" id="open-admin-deletions">
            <div class="setting-text">
              <div class="setting-name">פריטים שמחקת מהאתר</div>
              <div class="setting-desc">${totalDeleted} פריטים · קליק ימני להחזרה</div>
            </div>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:18px;height:18px;color:var(--text-3);"><polyline points="15 18 9 12 15 6"/></svg>
          </div>
        </div>
      </section>`;
    }

    html += `
      <section class="section">
        <div class="section-header"><h2>אודות</h2></div>
        <div class="settings-card">
          <div style="display:flex;align-items:center;gap:14px;">
            <div class="logo-mark" style="font-size:18px;">TK</div>
            <div>
              <div style="font-weight:800;font-size:17px;">TK Music</div>
              <div style="color:var(--text-2);font-size:13px;">גרסה 1.0 · אפליקציית מוזיקה אישית</div>
            </div>
          </div>
        </div>
      </section>
    `;

    $('#content').innerHTML = html;

    // ---- Wire user settings ----
    $('#setting-auto-now').addEventListener('change', (e) => {
      try { localStorage.setItem('tk_now_panel_auto', e.target.checked ? '1' : '0'); } catch (er) {}
      showToast(e.target.checked ? 'יפתח אוטומטית' : 'לא ייפתח אוטומטית');
    });

    $('#clear-history').addEventListener('click', (e) => {
      e.stopPropagation();
      if (!State.recentPlays.length) { showToast('אין מה לנקות'); return; }
      if (!confirm(`למחוק ${State.recentPlays.length} שירים מההיסטוריה?`)) return;
      State.recentPlays = [];
      Storage.saveRecent();
      showToast('היסטוריית הנגינה נמחקה');
      Views.renderSettings();
    });

    $('#open-history').addEventListener('click', (e) => {
      if (e.target.closest('#clear-history')) return;
      Views.go('history');
    });

    const adminDelLink = document.getElementById('open-admin-deletions');
    if (adminDelLink) {
      adminDelLink.addEventListener('click', () => Views.go('admin-deletions'));
    }

    $('#clear-cache').addEventListener('click', () => {
      if (!confirm('לנקות את כל ה-cache? התמונות והטרנדים ייטענו מחדש בכניסה הבאה לדף הבית.')) return;
      try {
        localStorage.removeItem('tk_artist_thumbs_v11');
        localStorage.removeItem('tk_artist_thumb_cache_v1');
        localStorage.removeItem('tk_hot_albums_v1');
        localStorage.removeItem('tk_deezer_charts_v1');
      } catch (e) {}
      Search._artistThumbMem?.clear?.();
      showToast('Cache נוקה ✓');
    });

    if (!isAdmin) return; // user-only stops here

    const input = $('#api-key-input');
    const save = () => {
      const k = input.value.trim();
      if (!k) { showToast('הדבק מפתח קודם'); return; }
      if (!/^[A-Za-z0-9_-]{20,}$/.test(k)) {
        showToast('פורמט המפתח לא נראה תקין');
        return;
      }
      Storage.saveApiKey(k);
      Search.cache.clear();
      showToast('המפתח נשמר! 🎵');
      Views.go('home');
    };
    $('#save-api-key').addEventListener('click', save);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });

    const rm = $('#remove-api-key');
    if (rm) rm.addEventListener('click', () => {
      if (!confirm('להסיר את המפתח? החיפוש לא יעבוד אחר כך.')) return;
      Storage.saveApiKey('');
      Search.cache.clear();
      Views.renderSettings();
    });

    const logout = $('#admin-logout');
    if (logout) logout.addEventListener('click', () => {
      if (!confirm('לצאת ממצב מנהל?')) return;
      Admin.disable();
    });
  },

  renderTrackList(parent, tracks, opts = {}) {
    parent.innerHTML = tracks.map((t, i) => {
      // Strip uploader noise ("Official Music Video", "Explicit", etc.) and
      // pull the artist name out of the title when the title is shaped like
      // "Artist - Song". Fallback gracefully when it isn't.
      const { displayTitle, displayArtist } = splitArtistFromTitle(t.title, t.artist);
      const cleanedTitle = displayTitle || cleanTrackTitle(t.title) || t.title || '';
      const artistForRow = displayArtist || cleanArtistName(t.artist) || t.artist || '';
      return `
      <div class="track" data-id="${escapeHtml(t.id)}" data-i="${i}">
        <div class="track-num">
          <span class="track-num-text">${i + 1}</span>
          <span class="track-num-play"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></span>
          <span class="track-bars"><span></span><span></span><span></span></span>
        </div>
        <div class="track-info">
          <div class="track-cover" style="background-image:url(${escapeHtml(t.thumbnail)})"></div>
          <div class="track-text">
            <div class="track-title" title="${escapeHtml(cleanedTitle)}">${escapeHtml(cleanedTitle)}</div>
            <div class="track-meta">
              <span class="track-meta-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="8 5 19 12 8 19 8 5"/></svg>
              </span>
              <span class="track-meta-type">סרטון מוזיקה</span>
              <span class="track-meta-sep">·</span>
              <span class="track-artist">${renderClickableArtists(artistForRow)}</span>
            </div>
          </div>
        </div>
        <div class="track-duration">${formatTime(t.duration)}</div>
        <div class="track-actions">
          <button class="track-action like-btn ${Player.isLiked(t.id) ? 'liked' : ''}" data-id="${escapeHtml(t.id)}" aria-label="הוסף לאהובים">
            <svg viewBox="0 0 24 24" fill="${Player.isLiked(t.id) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M12 21s-7-4.5-9.5-9C1 9 2.5 5 6.5 5c2 0 3.5 1 5.5 3 2-2 3.5-3 5.5-3 4 0 5.5 4 4 7-2.5 4.5-9.5 9-9.5 9z"/></svg>
          </button>
          <button class="track-action menu-btn" data-i="${i}" aria-label="עוד">
            <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
          </button>
        </div>
      </div>
    `;
    }).join('');

    parent.querySelectorAll('.track').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if (ev.target.closest('.track-action')) return;
        // Clicks on the artist-link bubble up to here — let the document
        // delegated handler navigate to that artist instead of playing.
        if (ev.target.closest('.artist-link')) return;
        const i = parseInt(el.dataset.i);
        Player.play(tracks[i], tracks, i);
      });
    });

    parent.querySelectorAll('.like-btn').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = el.dataset.id;
        const track = tracks.find((t) => t.id === id);
        if (track) Player.toggleLike(track);
      });
    });

    parent.querySelectorAll('.menu-btn').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const i = parseInt(el.dataset.i);
        const track = tracks[i];
        const rect = el.getBoundingClientRect();
        const items = [
          {
            label: Player.isLiked(track.id) ? 'הסר מאהובים' : 'הוסף לאהובים',
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7-4.5-9.5-9C1 9 2.5 5 6.5 5c2 0 3.5 1 5.5 3 2-2 3.5-3 5.5-3 4 0 5.5 4 4 7-2.5 4.5-9.5 9-9.5 9z"/></svg>',
            action: () => Player.toggleLike(track),
          },
          '-',
          ...State.playlists.map((p) => ({
            label: 'הוסף ל: ' + p.name,
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
            action: () => Playlists.addTrack(p.id, track),
          })),
          {
            label: '+ פלייליסט חדש',
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
            action: () => UI.newPlaylistFor(track),
          },
        ];
        if (opts.removable) {
          items.push('-');
          items.push({
            label: 'הסר מהפלייליסט',
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
            action: () => opts.onRemove(track),
          });
        }
        ContextMenu.show(rect.left, rect.bottom + 4, items);
      });
    });

    Views.markPlayingTracks();
  },

  renderLibrary() {
    let html = `
      <div class="hero">
        <div class="hero-content">
          <div class="greeting">הספרייה</div>
          <h1><span class="grad">המוזיקה שלך</span></h1>
          <p>כל הפלייליסטים והשירים האהובים שלך במקום אחד</p>
        </div>
      </div>

      <section class="section">
        <div class="section-header">
          <h2>הפלייליסטים שלך</h2>
          <div style="display:flex;gap:14px;align-items:center;">
            <span class="see-all" id="import-spotify">🎵 ייבא מספוטיפיי</span>
            <span class="see-all" id="add-pl">+ צור חדש</span>
          </div>
        </div>
    `;

    if (State.playlists.length === 0 && State.liked.length === 0) {
      html += `
        <div class="empty">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
          </div>
          <h3>הספרייה שלך ריקה</h3>
          <p>צור פלייליסט ראשון או הוסף שירים אהובים כדי להתחיל</p>
          <button class="btn btn-primary" id="empty-create-pl">צור פלייליסט</button>
        </div>
      `;
    } else {
      const items = [];
      if (State.liked.length) {
        items.push({
          name: 'שירים אהובים',
          subtitle: `${State.liked.length} שירים`,
          gradient: true,
          isLiked: true,
        });
      }
      State.playlists.forEach((p) => items.push({
        name: p.name,
        subtitle: `${p.tracks.length} שירים`,
        id: p.id,
      }));

      html += `<div class="cards">`;
      items.forEach((it) => {
        html += `
          <div class="card" ${it.isLiked ? 'data-liked="1"' : `data-pl="${escapeHtml(it.id)}"`}>
            <div class="card-cover ${it.gradient ? 'gradient-5' : 'gradient'}">
              <div class="card-cover-label">${it.isLiked ? '💖' : (it.name[0] || '🎵')}</div>
              <div class="card-play"><svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>
            </div>
            <div class="card-title">${escapeHtml(it.name)}</div>
            <div class="card-subtitle">${escapeHtml(it.subtitle)}</div>
          </div>
        `;
      });
      html += `</div>`;
    }

    html += `</section>`;

    $('#content').innerHTML = html;

    $$('.card[data-pl]').forEach((el) => {
      el.addEventListener('click', () => Views.go('playlist:' + el.dataset.pl));
    });
    $$('.card[data-liked]').forEach((el) => {
      el.addEventListener('click', () => Views.go('liked'));
    });
    const ap = $('#add-pl'); if (ap) ap.addEventListener('click', () => UI.newPlaylist());
    const ec = $('#empty-create-pl'); if (ec) ec.addEventListener('click', () => UI.newPlaylist());
    const isp = $('#import-spotify'); if (isp) isp.addEventListener('click', () => UI.openSpotifyImport());
  },

  renderLiked() {
    if (!State.liked.length) {
      $('#content').innerHTML = `
        <div class="detail-hero">
          <div class="detail-cover" style="background:linear-gradient(135deg,#ec4899,#a855f7);font-size:80px;">💖</div>
          <div class="detail-info">
            <div class="label">פלייליסט</div>
            <h1>שירים אהובים</h1>
            <div class="meta">0 שירים</div>
          </div>
        </div>
        <div class="empty">
          <h3>אין כאן שירים עדיין</h3>
          <p>לחץ על הלב ליד שיר כדי להוסיף אותו לרשימה</p>
        </div>
      `;
      return;
    }

    $('#content').innerHTML = `
      <div class="detail-hero">
        <div class="detail-cover" style="background:linear-gradient(135deg,#ec4899,#a855f7);font-size:80px;">💖</div>
        <div class="detail-info">
          <div class="label">פלייליסט</div>
          <h1>שירים אהובים</h1>
          <div class="meta"><b>${State.liked.length}</b> שירים</div>
          <div class="detail-actions">
            <button class="play-big" id="play-liked"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></button>
            <button class="btn btn-ghost" id="shuffle-liked">ערבב</button>
          </div>
        </div>
      </div>
      <div class="track-list-header">
        <div>#</div><div>כותרת</div><div>משך</div><div></div>
      </div>
      <div class="track-list" id="liked-list"></div>
    `;
    Views.renderTrackList($('#liked-list'), State.liked);
    $('#play-liked').addEventListener('click', () => Player.play(State.liked[0], State.liked, 0));
    $('#shuffle-liked').addEventListener('click', () => {
      State.isShuffle = true;
      $('#shuffle-btn').classList.add('active');
      const i = Math.floor(Math.random() * State.liked.length);
      Player.play(State.liked[i], State.liked, i);
    });
  },

  renderAdminDeletions() {
    if (!Auth?.user?.isAdmin) {
      $('#content').innerHTML = '<div class="empty"><h3>אין הרשאה</h3><p>רק אדמין יכול לראות את הדף הזה</p></div>';
      return;
    }

    const songs = AdminDeletions?.songs || [];
    const playlists = AdminDeletions?.playlists || [];
    const artists = AdminDeletions?.artists || [];
    const total = songs.length + playlists.length + artists.length;

    const fmtDate = (ts) => {
      if (!ts) return '';
      const d = new Date(ts);
      return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
    };

    let html = `
      <div class="detail-hero">
        <div class="detail-cover" style="background:linear-gradient(135deg,#a855f7,#ec4899);font-size:64px;">👑</div>
        <div class="detail-info">
          <div class="label">אדמין</div>
          <h1>מחיקות שביצעת</h1>
          <div class="meta"><b>${total}</b> פריטים שהוסתרו מהאתר · קליק ימני להחזרה</div>
        </div>
      </div>
    `;

    if (!total) {
      html += `<div class="empty"><h3>לא מחקת שום דבר עדיין</h3><p>קליק ימני על שיר/אמן/פלייליסט בעמוד הבית, ותראה אופציה "🗑️ מחק (Admin)"</p></div>`;
      $('#content').innerHTML = html;
      return;
    }

    if (artists.length) {
      html += `<section class="section"><div class="section-header"><h2>אמנים שנמחקו (${artists.length})</h2></div>
        <div class="track-list" id="adel-artists">
          ${artists.map((a) => `
            <div class="track-row" data-adel-type="artist" data-adel-name="${escapeHtml(a.name)}">
              <div class="track-cover" style="background:linear-gradient(135deg,#a855f7,#ec4899);display:flex;align-items:center;justify-content:center;font-weight:800;color:white;border-radius:50%;">${escapeHtml((a.name || '?')[0])}</div>
              <div class="track-meta">
                <div class="track-title">${escapeHtml(a.name)}</div>
                <div class="track-artist">נמחק ב-${fmtDate(a.deletedAt)}</div>
              </div>
              <button class="btn btn-ghost adel-restore" data-restore-type="artist" data-restore-name="${escapeHtml(a.name)}">↩ החזר</button>
            </div>
          `).join('')}
        </div>
      </section>`;
    }

    if (playlists.length) {
      html += `<section class="section"><div class="section-header"><h2>פלייליסטים שנמחקו (${playlists.length})</h2></div>
        <div class="track-list" id="adel-playlists">
          ${playlists.map((p) => `
            <div class="track-row" data-adel-type="playlist" data-adel-name="${escapeHtml(p.name)}">
              <div class="track-cover" style="${p.picture ? `background-image:url('${escapeHtml(p.picture)}');background-size:cover;` : 'background:linear-gradient(135deg,#06b6d4,#3b82f6);'}"></div>
              <div class="track-meta">
                <div class="track-title">${escapeHtml(p.name)}</div>
                <div class="track-artist">נמחק ב-${fmtDate(p.deletedAt)}</div>
              </div>
              <button class="btn btn-ghost adel-restore" data-restore-type="playlist" data-restore-name="${escapeHtml(p.name)}">↩ החזר</button>
            </div>
          `).join('')}
        </div>
      </section>`;
    }

    if (songs.length) {
      html += `<section class="section"><div class="section-header"><h2>שירים שנמחקו (${songs.length})</h2></div>
        <div class="track-list" id="adel-songs">
          ${songs.map((s) => `
            <div class="track-row" data-adel-type="song" data-adel-id="${escapeHtml(s.id)}" data-adel-name="${escapeHtml(s.title)}">
              <div class="track-cover" style="${s.thumbnail ? `background-image:url('${escapeHtml(s.thumbnail)}');background-size:cover;` : 'background:linear-gradient(135deg,#f59e0b,#ef4444);'}"></div>
              <div class="track-meta">
                <div class="track-title">${escapeHtml(s.title)}</div>
                <div class="track-artist">${escapeHtml(s.artist || '')} · נמחק ב-${fmtDate(s.deletedAt)}</div>
              </div>
              <button class="btn btn-ghost adel-restore" data-restore-type="song" data-restore-id="${escapeHtml(s.id)}">↩ החזר</button>
            </div>
          `).join('')}
        </div>
      </section>`;
    }

    $('#content').innerHTML = html;

    // Wire restore buttons
    document.querySelectorAll('.adel-restore').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.restoreType;
        if (type === 'song') AdminDeletions.restoreSong(btn.dataset.restoreId);
        else if (type === 'playlist') AdminDeletions.restorePlaylist(btn.dataset.restoreName);
        else if (type === 'artist') AdminDeletions.restoreArtist(btn.dataset.restoreName);
      });
    });

    // Right-click → "Undo deletion" (per the user's spec)
    document.querySelectorAll('.track-row[data-adel-type]').forEach((row) => {
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const type = row.dataset.adelType;
        const name = row.dataset.adelName;
        const id = row.dataset.adelId;
        ContextMenu.show(e.clientX, e.clientY, [{
          label: '↩ בטל מחיקה',
          action: () => {
            if (type === 'song') AdminDeletions.restoreSong(id);
            else if (type === 'playlist') AdminDeletions.restorePlaylist(name);
            else if (type === 'artist') AdminDeletions.restoreArtist(name);
          },
        }]);
      });
    });
  },

  renderHistory() {
    if (!State.recentPlays.length) {
      $('#content').innerHTML = `
        <div class="detail-hero">
          <div class="detail-cover" style="background:linear-gradient(135deg,#06b6d4,#3b82f6);font-size:64px;">⏱️</div>
          <div class="detail-info">
            <div class="label">היסטוריה</div>
            <h1>הושמעו לאחרונה</h1>
            <div class="meta">0 שירים</div>
          </div>
        </div>
        <div class="empty">
          <h3>אין כאן שירים עדיין</h3>
          <p>תתחיל לנגן והשירים יישמרו כאן אוטומטית</p>
        </div>
      `;
      return;
    }

    $('#content').innerHTML = `
      <div class="detail-hero">
        <div class="detail-cover" style="background:linear-gradient(135deg,#06b6d4,#3b82f6);font-size:64px;">⏱️</div>
        <div class="detail-info">
          <div class="label">היסטוריה</div>
          <h1>הושמעו לאחרונה</h1>
          <div class="meta"><b>${State.recentPlays.length}</b> שירים</div>
          <div class="detail-actions">
            <button class="play-big" id="play-hist"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></button>
            <button class="btn btn-ghost" id="shuffle-hist">ערבב</button>
            <button class="btn btn-ghost" id="clear-hist">נקה היסטוריה</button>
          </div>
        </div>
      </div>
      <div class="track-list-header">
        <div>#</div><div>כותרת</div><div>משך</div><div></div>
      </div>
      <div class="track-list" id="hist-list"></div>
    `;
    Views.renderTrackList($('#hist-list'), State.recentPlays);
    $('#play-hist').addEventListener('click', () => Player.play(State.recentPlays[0], State.recentPlays, 0));
    $('#shuffle-hist').addEventListener('click', () => {
      State.isShuffle = true;
      $('#shuffle-btn').classList.add('active');
      const i = Math.floor(Math.random() * State.recentPlays.length);
      Player.play(State.recentPlays[i], State.recentPlays, i);
    });
    $('#clear-hist').addEventListener('click', () => {
      if (!confirm(`למחוק את כל ${State.recentPlays.length} השירים מההיסטוריה?`)) return;
      State.recentPlays = [];
      Storage.saveRecent();
      showToast('היסטוריית הנגינה נמחקה');
      Views.go('home');
    });
  },

  renderPlaylist(id) {
    const p = Playlists.get(id);
    if (!p) {
      Views.go('library');
      return;
    }
    const initial = p.name[0] || 'P';
    const coverStyle = p.cover ? `background-image:url('${p.cover}')` : '';
    const coverClass = p.cover ? 'detail-cover editable has-image' : 'detail-cover editable';
    const coverInner = p.cover ? '' : escapeHtml(initial.toUpperCase());
    $('#content').innerHTML = `
      <div class="detail-hero">
        <div class="${coverClass}" id="pl-cover" title="לחץ להחלפת תמונה" style="${coverStyle}">
          ${coverInner}
          <div class="cover-edit-overlay">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            <span>בחר תמונה</span>
          </div>
        </div>
        <div class="detail-info">
          <div class="label">פלייליסט</div>
          <h1 id="pl-name" style="cursor:pointer" title="לחץ לעריכה">${escapeHtml(p.name)}</h1>
          <div class="meta"><b>${p.tracks.length}</b> שירים</div>
          <div class="detail-actions">
            ${p.tracks.length ? '<button class="play-big" id="play-pl"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></button>' : ''}
            ${p.tracks.length ? '<button class="btn btn-ghost" id="shuffle-pl">ערבב</button>' : ''}
            <button class="btn btn-ghost" id="rename-pl">שנה שם</button>
            ${p.cover ? '<button class="btn btn-ghost" id="remove-cover">הסר תמונה</button>' : ''}
            <button class="btn btn-ghost" id="delete-pl">מחק</button>
          </div>
        </div>
      </div>
      ${p.tracks.length ? `
        <div class="track-list-header">
          <div>#</div><div>כותרת</div><div>משך</div><div></div>
        </div>
        <div class="track-list" id="pl-list"></div>
      ` : `
        <div class="empty">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
          </div>
          <h3>אין כאן שירים עדיין</h3>
          <p>חפש שירים והוסף אותם לפלייליסט הזה דרך התפריט (⋯)</p>
          <button class="btn btn-primary" id="goto-search">חפש שירים</button>
        </div>
      `}

      ${p.tracks.length ? `
        <section class="section pl-recommend-section" id="pl-recommend-section" style="margin-top: 32px;">
          <div class="section-header">
            <div>
              <h2>מומלצים</h2>
              <p style="color:var(--text-2);font-size:13px;margin-top:4px;">מבוסס על השירים שיש לך בפלייליסט</p>
            </div>
          </div>
          <div class="pl-recommend-list" id="pl-recommend-list">
            <div class="loader"><span></span><span></span><span></span></div>
          </div>
        </section>
      ` : ''}
    `;
    if (p.tracks.length) {
      Views.renderTrackList($('#pl-list'), p.tracks, {
        removable: true,
        onRemove: (t) => Playlists.removeTrack(p.id, t.id),
      });
      $('#play-pl').addEventListener('click', () => Player.play(p.tracks[0], p.tracks, 0));
      $('#shuffle-pl').addEventListener('click', () => {
        State.isShuffle = true;
        $('#shuffle-btn').classList.add('active');
        const i = Math.floor(Math.random() * p.tracks.length);
        Player.play(p.tracks[i], p.tracks, i);
      });
    }
    const gs = $('#goto-search'); if (gs) gs.addEventListener('click', () => Views.go('search'));
    $('#rename-pl').addEventListener('click', () => {
      Modal.prompt('שנה שם פלייליסט', 'בחר שם חדש', p.name, (name) => Playlists.rename(p.id, name));
    });
    $('#pl-name').addEventListener('click', () => {
      Modal.prompt('שנה שם פלייליסט', 'בחר שם חדש', p.name, (name) => Playlists.rename(p.id, name));
    });
    $('#delete-pl').addEventListener('click', () => {
      if (confirm(`למחוק את הפלייליסט "${p.name}"?`)) Playlists.remove(p.id);
    });
    $('#pl-cover').addEventListener('click', async () => {
      const dataUrl = await pickImageFile();
      if (dataUrl) Playlists.setCover(p.id, dataUrl);
    });
    const rc = $('#remove-cover');
    if (rc) rc.addEventListener('click', () => Playlists.removeCover(p.id));

    // Load recommendations based on the playlist's existing artists
    if (p.tracks.length) Views.loadPlaylistRecommendations(p);
  },

  // Spotify-style "Recommended" — find more songs by the artists already in
  // the playlist, dedupe against existing tracks, show 10 with an Add button.
  async loadPlaylistRecommendations(playlist) {
    const list = $('#pl-recommend-list');
    if (!list) return;

    // Count artists in the playlist, pick the 3 most common
    const counts = new Map();
    for (const t of playlist.tracks) {
      const a = cleanArtistName(t.artist);
      if (!a || a === 'אמן לא ידוע') continue;
      counts.set(a, (counts.get(a) || 0) + 1);
    }
    const topArtists = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name]) => name);

    if (!topArtists.length) {
      list.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">אין מספיק מידע ליצירת המלצות</div>';
      return;
    }

    try {
      // Fetch more songs from each top artist in parallel
      const results = await Promise.all(
        topArtists.map((a) => Search.query(a).catch(() => []))
      );

      // Dedupe + filter out tracks already in the playlist
      const existingIds = new Set(playlist.tracks.map((t) => t.id));
      const seenIds = new Set(existingIds);
      const recommendations = [];
      // Interleave: take one from each artist in turn so we don't dump all of one
      const idxByArtist = topArtists.map(() => 0);
      while (recommendations.length < 10) {
        let added = false;
        for (let i = 0; i < topArtists.length; i++) {
          const arr = results[i];
          while (idxByArtist[i] < arr.length) {
            const t = arr[idxByArtist[i]++];
            if (seenIds.has(t.id)) continue;
            seenIds.add(t.id);
            recommendations.push(t);
            added = true;
            break;
          }
          if (recommendations.length >= 10) break;
        }
        if (!added) break;
      }

      // If a different playlist is now showing, bail out
      if (!State.view.startsWith('playlist:') || State.view !== 'playlist:' + playlist.id) return;

      if (!recommendations.length) {
        list.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא נמצאו המלצות חדשות</div>';
        return;
      }

      list.innerHTML = recommendations.map((t, i) => `
        <div class="pl-rec-row" data-rec-id="${escapeHtml(t.id)}" data-rec-i="${i}">
          <div class="pl-rec-thumb" style="background-image:url('${escapeHtml(t.thumbnail || '')}')"></div>
          <div class="pl-rec-info">
            <div class="pl-rec-title">${escapeHtml(t.title)}</div>
            <div class="pl-rec-artist">${escapeHtml(t.artist)}</div>
          </div>
          <button class="btn btn-ghost pl-rec-add" data-rec-i="${i}">הוסף</button>
        </div>
      `).join('');

      // Wire row click → play the recommendation
      list.querySelectorAll('.pl-rec-row').forEach((el) => {
        el.addEventListener('click', (e) => {
          if (e.target.closest('.pl-rec-add')) return;
          const i = parseInt(el.dataset.recI);
          Player.play(recommendations[i], recommendations, i);
        });
      });

      // Wire Add button → add to current playlist
      list.querySelectorAll('.pl-rec-add').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const i = parseInt(el.dataset.recI);
          Playlists.addTrack(playlist.id, recommendations[i]);
        });
      });
    } catch (e) {
      list.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">שגיאה בטעינת המלצות</div>';
    }
  },

  renderCategory(payload) {
    let info;
    try { info = JSON.parse(decodeURIComponent(payload)); } catch (e) { Views.go('home'); return; }

    const labelText = info.type === 'artist' ? 'אמן' : 'קטגוריה';

    $('#content').innerHTML = `
      <div class="detail-hero">
        <div class="detail-cover" id="detail-cover">${escapeHtml(info.name[0])}</div>
        <div class="detail-info">
          <div class="label">${labelText}</div>
          <h1>${escapeHtml(info.name)}</h1>
          <div class="meta" id="detail-meta">טוען שירים...</div>
          <div class="detail-actions" id="detail-actions" hidden>
            <button class="play-big" id="play-cat"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></button>
            <button class="btn btn-ghost" id="shuffle-cat">ערבב</button>
          </div>
        </div>
      </div>
      <div class="loader" id="cat-loader"><span></span><span></span><span></span></div>
      <div id="cat-list-wrap" hidden>
        <div class="track-list-header">
          <div>#</div><div>כותרת</div><div>משך</div><div></div>
        </div>
        <div class="track-list" id="cat-list"></div>
      </div>
    `;

    // Fetch real artist photo (Wikipedia / Deezer / YouTube channel) and swap it in
    Search.fetchArtistThumb(info.q).then((url) => {
      if (!url || !State.view.startsWith('category:')) return;
      const cover = $('#detail-cover');
      if (!cover) return;
      const img = new Image();
      img.onload = () => {
        cover.classList.add('has-image');
        cover.style.backgroundImage = `url('${url}')`;
        cover.textContent = '';
      };
      img.src = url;
    }).catch(() => {});

    Search.query(info.q)
      .then((tracks) => {
        if (!State.view.startsWith('category:')) return;
        $('#detail-meta').innerHTML = `<b>${tracks.length}</b> שירים`;
        $('#detail-actions').hidden = false;
        const loader = $('#cat-loader'); if (loader) loader.remove();
        $('#cat-list-wrap').hidden = false;
        Views.renderTrackList($('#cat-list'), tracks);
        $('#play-cat').addEventListener('click', () => Player.play(tracks[0], tracks, 0));
        $('#shuffle-cat').addEventListener('click', () => {
          State.isShuffle = true;
          $('#shuffle-btn').classList.add('active');
          const i = Math.floor(Math.random() * tracks.length);
          Player.play(tracks[i], tracks, i);
        });
      })
      .catch((err) => {
        $('#content').innerHTML = `
          <div class="empty">
            <h3>שגיאה בטעינה</h3>
            <p>${escapeHtml(err.message)}</p>
          </div>
        `;
      });
  },

  async loadHotAlbums() {
    const CACHE_KEY = 'tk_hot_albums_v1';
    const TTL_MS = 12 * 60 * 60 * 1000; // 12h
    const row = $('#hot-albums-row');
    if (!row) return;

    const upgradeArtwork = (url) => (url || '').replace(/100x100bb\./, '600x600bb.');
    const renderRow = (albums) => {
      if (!row || State.view !== 'home') return;
      row.innerHTML = albums.map((al) => {
        const q = `${al.artist} ${al.title}`.trim();
        const flag = al.country === 'il' ? '🇮🇱' : '🌍';
        return `
          <div class="card card-album" data-album-q="${escapeHtml(q)}" data-album-title="${escapeHtml(al.title)}" data-track-artist="${escapeHtml(al.artist)}">
            <div class="card-cover" style="background-image:url('${escapeHtml(upgradeArtwork(al.art))}')">
              <div class="card-flag">${flag}</div>
              <div class="card-play">
                <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              </div>
            </div>
            <div class="card-title">${escapeHtml(al.title)}</div>
            <div class="card-subtitle">${escapeHtml(al.artist)}</div>
          </div>
        `;
      }).join('');
      // Wire clicks
      row.querySelectorAll('.card[data-album-q]').forEach((el) => {
        el.addEventListener('click', () => {
          const q = el.dataset.albumQ;
          const name = el.dataset.albumTitle;
          Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name })));
        });
      });
    };

    // Try cache first
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached.ts && Date.now() - cached.ts < TTL_MS && Array.isArray(cached.albums) && cached.albums.length) {
          renderRow(cached.albums);
          return;
        }
      }
    } catch (e) { /* ignore */ }

    const fetchFeed = async (country, count) => {
      try {
        const url = ITUNES_FEED(country, count);
        const r = await fetch(url);
        if (!r.ok) return [];
        const j = await r.json();
        // Modern proxy returns feed.results[]; legacy returns feed.entry[]
        const items = j.feed?.results || j.feed?.entry || [];
        return items.map((e) => {
          const p = parseITunesEntry(e);
          return p ? { ...p, country } : null;
        }).filter(Boolean);
      } catch (e) { return []; }
    };

    // Pull both feeds in parallel
    const [il, us] = await Promise.all([fetchFeed('il', 8), fetchFeed('us', 8)]);
    if (State.view !== 'home') return;

    // Interleave IL + US for a balanced row, dedup by title+artist
    const seen = new Set();
    const interleaved = [];
    const max = Math.max(il.length, us.length);
    for (let i = 0; i < max; i++) {
      for (const arr of [il, us]) {
        const a = arr[i];
        if (!a) continue;
        const key = (a.artist + '::' + a.title).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        interleaved.push(a);
      }
    }

    if (!interleaved.length) {
      row.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון אלבומים כרגע.</div>';
      return;
    }

    renderRow(interleaved);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), albums: interleaved }));
    } catch (e) { /* ignore quota */ }
  },

  // Personalized "Made for you" — analyzes the user's liked songs, recent
  // plays, and playlist tracks, picks the top 4 most-listened-to artists, and
  // recommends songs by them that the user hasn't already saved. Falls back
  // to a generic feed for brand-new users with no listening history.
  async loadQuickPicks() {
    const sec = $('#quick-picks-section');
    if (!sec) return;

    // Aggregate everything the user has touched. Playlists marked
    // "exclude from taste" are skipped so they don't bias recommendations.
    const allTracks = [
      ...State.liked,
      ...State.recentPlays,
      ...State.playlists.filter((p) => !p.excludeFromTaste).flatMap((p) => p.tracks || []),
    ];

    // Count artists (cleaned)
    const counts = new Map();
    for (const t of allTracks) {
      const a = cleanArtistName(t.artist);
      if (!a || a === 'אמן לא ידוע') continue;
      counts.set(a, (counts.get(a) || 0) + 1);
    }

    // No data → fall back to generic
    if (counts.size === 0) return Views.loadGenericQuickPicks();

    const topArtists = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name]) => name);

    try {
      const results = await Promise.all(
        topArtists.map((a) => Search.query(a).catch(() => []))
      );

      // Skip anything the user has already heard / saved
      const knownIds = new Set(allTracks.map((t) => t.id));
      const seenIds = new Set(knownIds);

      // Interleave so the row mixes artists rather than dumping all of one
      const recommendations = [];
      const idxByArtist = topArtists.map(() => 0);
      while (recommendations.length < 12) {
        let added = false;
        for (let i = 0; i < topArtists.length; i++) {
          const arr = results[i];
          while (idxByArtist[i] < arr.length) {
            const t = arr[idxByArtist[i]++];
            if (!t || seenIds.has(t.id)) continue;
            seenIds.add(t.id);
            recommendations.push(t);
            added = true;
            break;
          }
          if (recommendations.length >= 12) break;
        }
        if (!added) break;
      }

      if (!recommendations.length) return Views.loadGenericQuickPicks();
      if (State.view !== 'home') return;

      const subtitle = topArtists.length === 1
        ? `מבוסס על ${escapeHtml(topArtists[0])}`
        : `מבוסס על ${escapeHtml(topArtists.slice(0, 2).join(', '))} ועוד`;

      sec.innerHTML = `
        <div class="section-header">
          <div>
            <h2>מומלצים בשבילך</h2>
            <p style="color:var(--text-2);font-size:13px;margin-top:4px;">${subtitle}</p>
          </div>
        </div>
        <div class="cards" id="quick-cards"></div>
      `;
      Views.renderTrackCards($('#quick-cards'), recommendations);
    } catch (e) {
      Views.loadGenericQuickPicks();
    }
  },

  // Generic fallback for brand-new users with no listening history yet
  async loadGenericQuickPicks() {
    const sec = $('#quick-picks-section');
    if (!sec) return;
    try {
      const items = await Search.query(QUICK_PICKS_QUERY);
      if (!sec || State.view !== 'home') return;
      const tracks = items.slice(0, 12);
      sec.innerHTML = `
        <div class="section-header">
          <h2>מומלצים בשבילך</h2>
          <span class="see-all" id="see-quick">הצג הכל</span>
        </div>
        <div class="cards" id="quick-cards"></div>
      `;
      Views.renderTrackCards($('#quick-cards'), tracks);
      const seeQuick = $('#see-quick');
      if (seeQuick) seeQuick.addEventListener('click', () => {
        Views.go('category:' + encodeURIComponent(JSON.stringify({ q: QUICK_PICKS_QUERY, name: 'מומלצים בשבילך' })));
      });
    } catch (e) {
      sec.innerHTML = `
        <div class="section-header"><h2>מומלצים בשבילך</h2></div>
        <div class="empty"><p>לא הצלחתי להגיע לשרת המוזיקה. בדוק את החיבור ונסה שוב.</p></div>
      `;
    }
  },

  // Load top songs from Apple Music's chart RSS for the given country
  // (e.g., 'il' or 'us'). Renders 20 cards into the given row id.
  async loadTopSongs(country, rowId) {
    const CACHE_KEY = `tk_top_songs_${country}_v1`;
    const TTL_MS = 12 * 60 * 60 * 1000;
    const row = document.getElementById(rowId);
    if (!row) return;

    const upgradeArt = (url) => (url || '').replace(/100x100bb\./, '600x600bb.');
    const renderRow = (songs) => {
      const r = document.getElementById(rowId);
      if (!r || State.view !== 'home') return;
      r.innerHTML = songs.map((s) => {
        const q = `${s.artist} ${s.title}`.trim();
        return `
          <div class="card card-album" data-top-q="${escapeHtml(q)}" data-top-name="${escapeHtml(s.title)}" data-track-artist="${escapeHtml(s.artist)}">
            <div class="card-cover" style="background-image:url('${escapeHtml(upgradeArt(s.art))}')">
              <div class="card-play">
                <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              </div>
            </div>
            <div class="card-title">${escapeHtml(s.title)}</div>
            <div class="card-subtitle">${escapeHtml(s.artist)}</div>
          </div>
        `;
      }).join('');
      r.querySelectorAll('.card[data-top-q]').forEach((el) => {
        el.addEventListener('click', () => {
          const q = el.dataset.topQ;
          const name = el.dataset.topName;
          Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name })));
        });
      });
    };

    // Try cache first
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached.ts && Date.now() - cached.ts < TTL_MS && cached.songs?.length) {
          renderRow(cached.songs);
          return;
        }
      }
    } catch (e) { /* ignore */ }

    try {
      const url = ITUNES_SONGS_FEED(country, 30);
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      // Modern proxy returns feed.results[]; legacy returns feed.entry[]
      const items = j.feed?.results || j.feed?.entry || [];
      const songs = items.slice(0, 20).map(parseITunesEntry)
        .filter((s) => s && s.title && s.art);
      if (!songs.length) { row.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון שירים כרגע.</div>'; return; }
      renderRow(songs);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), songs })); } catch (e) {}
    } catch (e) {
      row.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון שירים כרגע.</div>';
    }
  },

  // Load top chart playlists from Deezer — curated playlists worldwide
  async loadDeezerPlaylists() {
    const CACHE_KEY = 'tk_deezer_playlists_v1';
    const TTL_MS = 12 * 60 * 60 * 1000;
    const row = $('#top-playlists-row');
    if (!row) return;

    const renderRow = (playlists) => {
      const r = $('#top-playlists-row');
      if (!r || State.view !== 'home') return;
      r.innerHTML = playlists.map((p) => `
        <div class="card card-album" data-pl-q="${escapeHtml(p.title)}" data-pl-name="${escapeHtml(p.title)}">
          <div class="card-cover" style="background-image:url('${escapeHtml(p.picture)}')">
            <div class="card-play">
              <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            </div>
          </div>
          <div class="card-title">${escapeHtml(p.title)}</div>
          <div class="card-subtitle">${p.tracks} שירים</div>
        </div>
      `).join('');
      r.querySelectorAll('.card[data-pl-q]').forEach((el) => {
        el.addEventListener('click', () => {
          const q = el.dataset.plQ;
          const name = el.dataset.plName;
          Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name })));
        });
      });
    };

    // Try cache first
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached.ts && Date.now() - cached.ts < TTL_MS && cached.playlists?.length) {
          renderRow(cached.playlists);
          return;
        }
      }
    } catch (e) {}

    try {
      // Deezer doesn't expose CORS for direct fetch, so we use their JSONP mode.
      const j = await jsonp('https://api.deezer.com/chart/0/playlists?limit=20');
      const playlists = (j.data || []).slice(0, 20).map((p) => ({
        title: p.title,
        tracks: p.nb_tracks || 0,
        picture: p.picture_xl || p.picture_big || p.picture_medium || '',
      })).filter((p) => p.title && p.picture);
      if (!playlists.length) { row.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון פלייליסטים.</div>'; return; }
      renderRow(playlists);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), playlists })); } catch (e) {}
    } catch (e) {
      row.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון פלייליסטים.</div>';
    }
  },

  async loadDeezerCharts() {
    const CACHE_KEY = 'tk_deezer_charts_v1';
    const TTL_MS = 12 * 60 * 60 * 1000; // 12h
    const tracksRow = $('#trending-tracks-row');
    const artistsRow = $('#trending-artists-row');
    if (!tracksRow && !artistsRow) return;

    const renderTracks = (tracks) => {
      const row = $('#trending-tracks-row');
      if (!row || State.view !== 'home') return;
      row.innerHTML = tracks.map((t) => {
        const q = `${t.artist} ${t.title}`.trim();
        return `
          <div class="card card-album" data-deezer-track-q="${escapeHtml(q)}" data-deezer-track-name="${escapeHtml(t.title)}" data-track-artist="${escapeHtml(t.artist)}">
            <div class="card-cover" style="background-image:url('${escapeHtml(t.cover)}')">
              <div class="card-play">
                <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              </div>
            </div>
            <div class="card-title">${escapeHtml(t.title)}</div>
            <div class="card-subtitle">${escapeHtml(t.artist)}</div>
          </div>
        `;
      }).join('');
      row.querySelectorAll('.card[data-deezer-track-q]').forEach((el) => {
        el.addEventListener('click', () => {
          const q = el.dataset.deezerTrackQ;
          const name = el.dataset.deezerTrackName;
          Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name })));
        });
      });
    };

    const renderArtists = (artists) => {
      const row = $('#trending-artists-row');
      if (!row || State.view !== 'home') return;
      const gradients = ['gradient', 'gradient-2', 'gradient-3', 'gradient-4', 'gradient-5', 'gradient-6'];
      row.innerHTML = artists.map((a, i) => {
        const cls = gradients[i % gradients.length];
        const initial = (a.name || '?').trim()[0] || '?';
        return `
          <div class="card card-artist" data-deezer-artist-q="${escapeHtml(a.name)}" data-deezer-artist-name="${escapeHtml(a.name)}">
            <div class="card-cover circle ${cls} loaded" style="background-image:url('${escapeHtml(a.picture)}'); background-size:cover; background-position:center center;">
              <div class="card-cover-label">${escapeHtml(initial)}</div>
              <div class="card-play">
                <svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              </div>
            </div>
            <div class="card-title center">${escapeHtml(a.name)}</div>
            <div class="card-subtitle center">אמן</div>
          </div>
        `;
      }).join('');
      row.querySelectorAll('.card[data-deezer-artist-q]').forEach((el) => {
        const q = el.dataset.deezerArtistQ;
        const name = el.dataset.deezerArtistName;
        el.addEventListener('click', (e) => {
          if (e.target.closest('.card-play')) return;
          Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name, type: 'artist' })));
        });
        const playBtn = el.querySelector('.card-play');
        if (playBtn) {
          playBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            try {
              const tracks = await Search.query(q);
              if (tracks.length) Player.play(tracks[0], tracks, 0);
              else showToast('לא נמצאו שירים');
            } catch (err) {
              showToast('שגיאה בטעינת השירים');
            }
          });
        }
      });
    };

    // Try cache first
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached.ts && Date.now() - cached.ts < TTL_MS && cached.tracks?.length && cached.artists?.length) {
          renderTracks(cached.tracks);
          renderArtists(cached.artists);
          return;
        }
      }
    } catch (e) { /* ignore */ }

    try {
      const j = await jsonp('https://api.deezer.com/chart/0?limit=20');
      const tracks = (j.tracks?.data || []).slice(0, 20).map((t) => ({
        title: t.title,
        artist: t.artist?.name || '',
        cover: t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || '',
      })).filter((t) => t.title && t.cover);
      const artists = (j.artists?.data || []).slice(0, 20).map((a) => ({
        name: a.name,
        picture: a.picture_xl || a.picture_big || a.picture_medium || '',
      })).filter((a) => a.name && a.picture);

      if (tracks.length) renderTracks(tracks);
      else { const row = $('#trending-tracks-row'); if (row) row.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון טרנדים כרגע.</div>'; }

      if (artists.length) renderArtists(artists);
      else { const row = $('#trending-artists-row'); if (row) row.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון אמנים כרגע.</div>'; }

      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), tracks, artists }));
      } catch (e) { /* ignore quota */ }
    } catch (e) {
      const t = $('#trending-tracks-row'); if (t) t.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון טרנדים כרגע.</div>';
      const a = $('#trending-artists-row'); if (a) a.innerHTML = '<div class="empty" style="padding:24px;color:var(--text-3);">לא הצלחנו לטעון אמנים כרגע.</div>';
    }
  },

  async hydrateArtistThumbs() {
    const CACHE_KEY = 'tk_artist_thumbs_v11';
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch (e) {}

    const applyToCard = (q, src) => {
      const el = document.querySelector(`.card-cover.circle[data-artist-cover="${CSS.escape(q)}"]`);
      if (el) {
        // Spotify CDN images are square (640x640) and face-centered — center crop is perfect
        el.style.cssText += `background-image: url("${src}"); background-size: cover; background-position: center center;`;
        el.classList.add('loaded');
      }
    };

    // Fetch a URL and convert to a base64 data URL (durable, immune to hotlink blocks).
    const urlToDataUrl = async (imgUrl) => {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        const r = await fetch(imgUrl, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) return null;
        const blob = await r.blob();
        if (!blob.type.startsWith('image/')) return null;
        return await new Promise((resolve) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = () => resolve(null);
          fr.readAsDataURL(blob);
        });
      } catch (e) { return null; }
    };

    // Apply cached thumbs immediately
    for (const [q, src] of Object.entries(cache)) {
      applyToCard(q, src);
    }

    // For each artist: prefer the hand-curated `img` URL, otherwise fall back to dynamic search
    const missing = FEATURED_ARTISTS.filter((a) => !cache[a.q]);
    let dirty = false;
    for (const a of missing) {
      if (State.view !== 'home') return;
      try {
        // Primary: hardcoded Wikipedia face photo (consistent, face-cropped, professional)
        let url = a.img || null;
        // Fallback only if no hardcoded image: dynamic search
        if (!url) url = await Search.fetchArtistThumb(a.q, a.wiki);
        if (!url) continue;
        const dataUrl = await urlToDataUrl(url);
        const finalSrc = dataUrl || url;
        cache[a.q] = finalSrc;
        dirty = true;
        applyToCard(a.q, finalSrc);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) {}
      } catch (e) { /* skip on failure */ }
    }
    if (dirty) {
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) {}
    }
  },

  markPlayingTracks() {
    if (!State.currentTrack) return;
    $$('.track').forEach((el) => {
      el.classList.toggle('playing', el.dataset.id === State.currentTrack.id);
    });
  },

  refreshLikedIndicators() {
    $$('.like-btn').forEach((btn) => {
      const id = btn.dataset.id;
      const liked = Player.isLiked(id);
      btn.classList.toggle('liked', liked);
      const svg = btn.querySelector('svg');
      if (svg) svg.setAttribute('fill', liked ? 'currentColor' : 'none');
    });
  },
};

/* ==========================================================================
   UI bootstrap
   ========================================================================== */

const UI = {
  // Inject CSS rules that hide every card the admin has deleted from the
  // entire site. Updates whenever the AdminDeletions feed changes and is
  // safe to run multiple times — it just rewrites the same <style> tag.
  applyAdminFilters() {
    if (!window.AdminDeletions) return;
    const escAttr = (s) => String(s || '').replace(/"/g, '\\"').replace(/\\/g, '\\\\');
    let css = '';

    AdminDeletions.artists.forEach((a) => {
      const n = escAttr(a.name);
      // Hide both the artist's own card AND every song/album card by them
      css += `.card[data-artist-name="${n}"],.card[data-deezer-artist-name="${n}"],.card[data-artist-q="${n}"],.card[data-track-artist="${n}"],.artist-link[data-artist="${n}"]{display:none !important;}\n`;
    });
    AdminDeletions.playlists.forEach((p) => {
      const n = escAttr(p.name);
      css += `.card[data-pl-name="${n}"],.card[data-pl-q="${n}"]{display:none !important;}\n`;
    });
    AdminDeletions.songs.forEach((s) => {
      const n = escAttr(s.title);
      css += `.card[data-deezer-track-name="${n}"],.card[data-top-name="${n}"],.card[data-album-name="${n}"]{display:none !important;}\n`;
    });

    let style = document.getElementById('admin-deletions-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'admin-deletions-style';
      document.head.appendChild(style);
    }
    style.textContent = css;
  },

  init() {
    UI.wireNav();
    UI.wirePlayer();
    UI.wireSearch();
    UI.wireMobile();
    UI.wireLogo();
    UI.wireAdminTrigger();
    UI.wireScroll();
    UI.renderSidebar();
    UI.loadSidebarRecommended();
    UI.updateNav();
    Player.setVolume(State.volume);
    // Sync the admin-mode body class with the loaded state
    document.body.classList.toggle('admin-mode', Admin.isAdmin());
    // Show the restored track (if any) in the player bar + Now-Playing panel.
    // The progress bar reflects the saved position so the user sees their
    // session was preserved, even though the audio won't auto-play (browsers
    // block silent autoplay until the user interacts).
    Player.renderNow();
    if (State.currentTrack && State.duration) {
      const frac = (State.position || 0) / State.duration;
      const pct = (frac * 100) + '%';
      const fill = $('#progress-fill'); if (fill) fill.style.width = pct;
      const cur = $('#time-current'); if (cur) cur.textContent = formatTime(State.position || 0);
      const total = $('#time-total'); if (total) total.textContent = formatTime(State.duration);
      const miniFill = $('#mini-progress-fill'); if (miniFill) miniFill.style.width = pct;
      const fpFill = $('#fp-progress-fill'); if (fpFill) fpFill.style.width = pct;
      const fpCur = $('#fp-time-current'); if (fpCur) fpCur.textContent = formatTime(State.position || 0);
      const fpTotal = $('#fp-time-total'); if (fpTotal) fpTotal.textContent = formatTime(State.duration);
    }

    State.history = ['home'];
    State.historyIndex = 0;
    Views.render();
  },

  // Hidden trigger: tap "TK Music v1.0" 5 times within 2 seconds to open the
  // admin login prompt. Once admin mode is on, the same 5-tap gesture is a no-op.
  wireAdminTrigger() {
    const tag = $('#version-tag');
    if (!tag) return;
    let taps = 0;
    let timer = null;
    tag.addEventListener('click', () => {
      taps++;
      clearTimeout(timer);
      timer = setTimeout(() => { taps = 0; }, 2000);
      if (taps >= 5) {
        taps = 0;
        if (!Admin.isAdmin()) Admin.promptLogin();
      }
    });
  },

  wireLogo() {
    $$('.logo, .logo-mini').forEach((el) => {
      el.style.cursor = 'pointer';
      el.addEventListener('click', () => Views.go('home'));
    });
    // Delegated handler: click on any .artist-link (player bar, Now-Playing
    // panel, etc.) opens that artist's category page.
    document.addEventListener('click', (e) => {
      const link = e.target.closest('.artist-link');
      if (!link) return;
      e.stopPropagation();
      const name = link.dataset.artist;
      if (!name) return;
      Views.go('category:' + encodeURIComponent(JSON.stringify({ q: name, name, type: 'artist' })));
    });
  },

  setNowPanelOpen(open) {
    const app = document.querySelector('.app');
    if (!app) return;
    app.classList.toggle('now-open', open);
    const t = $('#now-toggle');
    if (t) t.classList.toggle('active', open);
    try { localStorage.setItem('tk_now_panel', open ? '1' : '0'); } catch (e) {}
  },

  // Full-screen player (mobile, Spotify-style) — slides up from the bottom
  // when the user taps the mini bar. Only visible on mobile via CSS.
  openFullPlayer() {
    const fp = $('#full-player');
    if (!fp) return;
    fp.hidden = false;
    // Force reflow so the transition runs
    void fp.offsetWidth;
    fp.classList.add('open');
    document.body.classList.add('full-player-open');
  },
  closeFullPlayer() {
    const fp = $('#full-player');
    if (!fp) return;
    fp.classList.remove('open');
    document.body.classList.remove('full-player-open');
    // Wait for the slide-down transition before hiding
    setTimeout(() => {
      if (!fp.classList.contains('open')) fp.hidden = true;
    }, 320);
  },

  // Spotify-style horizontal nav: wraps each .cards-row in a shell, adds prev/next
  // arrow buttons that scroll the row by ~85% of its width. Buttons hide when
  // there's no overflow or when the row is at an edge.
  decorateCardRows() {
    const decorate = (row) => {
      if (row.classList.contains('row-decorated')) return;
      row.classList.add('row-decorated');

      const shell = document.createElement('div');
      shell.className = 'cards-row-shell';
      row.parentNode.insertBefore(shell, row);
      shell.appendChild(row);

      // Arrow direction matches button position (Spotify-style):
      // In RTL, prev sits on the RIGHT and points right (→); next sits on the LEFT and points left (←).
      // In LTR these flip naturally via inset-inline-start/end, so we choose the icon based on direction at decoration time.
      const isRTL = getComputedStyle(document.documentElement).direction === 'rtl';
      const arrowRight = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';
      const arrowLeft = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';

      const prev = document.createElement('button');
      prev.type = 'button';
      prev.className = 'cards-nav cards-nav-prev';
      prev.setAttribute('aria-label', 'הקודם');
      prev.innerHTML = isRTL ? arrowRight : arrowLeft;

      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'cards-nav cards-nav-next';
      next.setAttribute('aria-label', 'הבא');
      next.innerHTML = isRTL ? arrowLeft : arrowRight;

      shell.appendChild(prev);
      shell.appendChild(next);

      const updateButtons = () => {
        const max = Math.max(0, row.scrollWidth - row.clientWidth);
        const isRTL = getComputedStyle(row).direction === 'rtl';
        // Normalize scroll progress: in RTL Chrome scrollLeft is negative when scrolled
        const progress = isRTL ? -row.scrollLeft : row.scrollLeft;
        const atStart = progress <= 2;
        const atEnd = progress >= max - 2;
        prev.disabled = atStart;
        next.disabled = atEnd;
        shell.classList.toggle('no-overflow', max <= 4);
      };

      const scrollByAmount = (direction) => {
        const dist = row.clientWidth * 0.85;
        const isRTL = getComputedStyle(row).direction === 'rtl';
        // direction: -1 = visual prev (back to start), +1 = visual next (forward)
        // In RTL the scroll direction is inverted
        const sign = isRTL ? -direction : direction;
        row.scrollBy({ left: sign * dist, behavior: 'smooth' });
      };

      prev.addEventListener('click', () => scrollByAmount(-1));
      next.addEventListener('click', () => scrollByAmount(1));
      row.addEventListener('scroll', updateButtons, { passive: true });

      // Re-check button state when content of the row changes (async loaders)
      const obs = new MutationObserver(() => requestAnimationFrame(updateButtons));
      obs.observe(row, { childList: true, subtree: false });

      window.addEventListener('resize', updateButtons);

      updateButtons();
      setTimeout(updateButtons, 100);
    };

    document.querySelectorAll('#content .cards-row:not(.row-decorated)').forEach(decorate);

    // Set up a single content-level observer to catch rows added later
    // (e.g., when a section's innerHTML is replaced by an async loader)
    const content = $('#content');
    if (content && !content._cardsRowObserver) {
      const obs = new MutationObserver(() => {
        content.querySelectorAll('.cards-row:not(.row-decorated)').forEach(decorate);
      });
      obs.observe(content, { childList: true, subtree: true });
      content._cardsRowObserver = obs;
    }
  },

  wireNav() {
    $$('[data-view]').forEach((el) => {
      el.addEventListener('click', () => Views.go(el.dataset.view));
    });
    $('#new-playlist-btn').addEventListener('click', UI.newPlaylist);
    $('#back-btn').addEventListener('click', Views.back);
    $('#forward-btn').addEventListener('click', Views.forward);
    $('#home-btn').addEventListener('click', () => Views.go('home'));
  },

  wirePlayer() {
    $('#play-btn').addEventListener('click', Player.toggle);
    $('#next-btn').addEventListener('click', () => Player.next(false));
    $('#prev-btn').addEventListener('click', Player.prev);
    $('#shuffle-btn').addEventListener('click', Player.toggleShuffle);
    $('#repeat-btn').addEventListener('click', Player.toggleRepeat);
    $('#player-like').addEventListener('click', () => Player.toggleLike());

    // Now-Playing panel toggle (Spotify-style)
    $('#now-toggle').addEventListener('click', () => {
      const open = !document.querySelector('.app').classList.contains('now-open');
      // Toggling via the button counts as an explicit choice — stop auto-opening
      // for the rest of the session if the user is closing it here.
      if (!open) State._userClosedNowPanel = true;
      else State._userClosedNowPanel = false;
      UI.setNowPanelOpen(open);
    });
    $('#now-panel-close').addEventListener('click', () => {
      State._userClosedNowPanel = true;
      UI.setNowPanelOpen(false);
    });
    $('#now-panel-like').addEventListener('click', () => Player.toggleLike());
    // Restore previous open state
    if (localStorage.getItem('tk_now_panel') === '1') UI.setNowPanelOpen(true);

    // Progress bar — always LTR (current on left → total on right).
    // Pointer events handle BOTH mouse and touch with one set of handlers,
    // so drag-to-seek works on phones too.
    const track = $('#progress-track');
    const fill = $('#progress-fill');
    let isDragging = false;

    const fracFromPointer = (e) => {
      const rect = track.getBoundingClientRect();
      const cx = e.clientX !== undefined ? e.clientX : 0;
      const x = cx - rect.left;
      return Math.max(0, Math.min(1, x / rect.width));
    };

    track.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      isDragging = true;
      track.setPointerCapture(e.pointerId);
      Player._dragSeeking = true; // tell the auto-progress updater to back off
      const f = fracFromPointer(e);
      if (fill) fill.style.width = (f * 100) + '%';
    });
    track.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      const f = fracFromPointer(e);
      if (fill) fill.style.width = (f * 100) + '%';
    });
    const endProgressDrag = (e) => {
      if (!isDragging) return;
      isDragging = false;
      Player._dragSeeking = false;
      const f = fracFromPointer(e);
      Player.seekToFraction(f);
    };
    track.addEventListener('pointerup', endProgressDrag);
    track.addEventListener('pointercancel', endProgressDrag);

    // Volume bar — same drag-to-set pattern
    const vol = $('#volume-track');
    const volFill = $('#volume-fill');
    let isDraggingVol = false;
    const volFracFromPointer = (e) => {
      const rect = vol.getBoundingClientRect();
      const dir = document.documentElement.dir === 'rtl';
      const cx = e.clientX !== undefined ? e.clientX : 0;
      const x = cx - rect.left;
      let f = x / rect.width;
      if (dir) f = 1 - f;
      return Math.max(0, Math.min(1, f));
    };
    vol.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      isDraggingVol = true;
      try { vol.setPointerCapture(e.pointerId); } catch (_) {}
      const f = volFracFromPointer(e);
      if (volFill) volFill.style.width = (f * 100) + '%';
      // Apply immediately so a single click changes the volume right away.
      // Also unmute (a click is intent to hear).
      if (State.ytReady) {
        if (State.ytPlayer.isMuted && State.ytPlayer.isMuted()) State.ytPlayer.unMute();
        State.ytPlayer.setVolume(Math.round(f * 100));
      }
      State.volume = f;
    });
    vol.addEventListener('pointermove', (e) => {
      if (!isDraggingVol) return;
      const f = volFracFromPointer(e);
      if (volFill) volFill.style.width = (f * 100) + '%';
      // Real-time audio feedback while dragging — no waiting for release
      State.volume = f;
      if (State.ytReady) State.ytPlayer.setVolume(Math.round(f * 100));
    });
    const endVolDrag = (e) => {
      if (!isDraggingVol) return;
      isDraggingVol = false;
      const f = volFracFromPointer(e);
      Player.setVolume(f); // final commit (saves to storage)
    };
    vol.addEventListener('pointerup', endVolDrag);
    vol.addEventListener('pointercancel', endVolDrag);

    // Speaker icon → toggle mute (was a no-op before)
    const volBtn = $('#volume-btn');
    if (volBtn) volBtn.addEventListener('click', () => {
      if (!State.ytReady || !State.ytPlayer.isMuted) return;
      if (State.ytPlayer.isMuted()) {
        State.ytPlayer.unMute();
        volBtn.classList.remove('muted');
      } else {
        State.ytPlayer.mute();
        volBtn.classList.add('muted');
      }
    });

    // Apply state
    if (State.isShuffle) $('#shuffle-btn').classList.add('active');
    if (State.repeatMode > 0) {
      $('#repeat-btn').classList.add('active');
      $('#repeat-btn').dataset.mode = String(State.repeatMode);
    }

    // ---- Mini-bar (mobile) buttons ----
    const miniPlayBtn = $('#mini-play-btn');
    if (miniPlayBtn) miniPlayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      Player.toggle();
    });
    const miniAddBtn = $('#mini-add-btn');
    if (miniAddBtn) miniAddBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      Player.toggleLike();
    });
    const miniDeviceBtn = $('#mini-device-btn');
    if (miniDeviceBtn) miniDeviceBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      showToast('בחירת מכשיר תושק בקרוב');
    });

    // Tap on mini player meta area opens the full-screen player (mobile)
    const playerNowTap = $('#player-now-tap');
    if (playerNowTap) playerNowTap.addEventListener('click', (e) => {
      // Only open if the tap wasn't on one of the inline buttons inside
      if (e.target.closest('.mini-btn') || e.target.closest('.player-like')) return;
      UI.openFullPlayer();
    });

    // ---- Full-screen player buttons ----
    const fpClose = $('#fp-close-btn');
    if (fpClose) fpClose.addEventListener('click', () => UI.closeFullPlayer());
    const fpDismiss = $('#fp-dismiss-btn');
    if (fpDismiss) fpDismiss.addEventListener('click', () => UI.closeFullPlayer());
    const fpMenu = $('#fp-menu-btn');
    if (fpMenu) fpMenu.addEventListener('click', () => showToast('תפריט בקרוב'));
    const fpAdd = $('#fp-add-btn');
    if (fpAdd) fpAdd.addEventListener('click', () => Player.toggleLike());
    const fpPlay = $('#fp-play-btn');
    if (fpPlay) fpPlay.addEventListener('click', Player.toggle);
    const fpPrev = $('#fp-prev-btn');
    if (fpPrev) fpPrev.addEventListener('click', Player.prev);
    const fpNext = $('#fp-next-btn');
    if (fpNext) fpNext.addEventListener('click', () => Player.next(false));
    const fpShuffle = $('#fp-shuffle-btn');
    if (fpShuffle) fpShuffle.addEventListener('click', Player.toggleShuffle);
    const fpRepeat = $('#fp-repeat-btn');
    if (fpRepeat) fpRepeat.addEventListener('click', Player.toggleRepeat);

    // Apply shuffle/repeat state to full-screen player buttons too
    if (State.isShuffle && fpShuffle) fpShuffle.classList.add('active');
    if (State.repeatMode > 0 && fpRepeat) {
      fpRepeat.classList.add('active');
      fpRepeat.dataset.mode = String(State.repeatMode);
    }

    // Full-screen player progress bar (drag-to-seek, same pattern as desktop)
    const fpTrack = $('#fp-progress-track');
    const fpFill = $('#fp-progress-fill');
    if (fpTrack) {
      let fpDragging = false;
      const fpFrac = (e) => {
        const rect = fpTrack.getBoundingClientRect();
        const cx = e.clientX !== undefined ? e.clientX : 0;
        return Math.max(0, Math.min(1, (cx - rect.left) / rect.width));
      };
      fpTrack.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        fpDragging = true;
        fpTrack.setPointerCapture(e.pointerId);
        Player._dragSeeking = true;
        const f = fpFrac(e);
        if (fpFill) fpFill.style.width = (f * 100) + '%';
      });
      fpTrack.addEventListener('pointermove', (e) => {
        if (!fpDragging) return;
        const f = fpFrac(e);
        if (fpFill) fpFill.style.width = (f * 100) + '%';
        const fpCur = $('#fp-time-current');
        if (fpCur && State.duration) fpCur.textContent = formatTime(f * State.duration);
      });
      const fpEnd = (e) => {
        if (!fpDragging) return;
        fpDragging = false;
        Player._dragSeeking = false;
        const f = fpFrac(e);
        Player.seekToFraction(f);
      };
      fpTrack.addEventListener('pointerup', fpEnd);
      fpTrack.addEventListener('pointercancel', fpEnd);
    }

    // ---- Swipe-down to dismiss the full-screen player (mobile) ----
    // Drag anywhere on the player (except progress / buttons) downward to close.
    // Snaps back if the gesture isn't decisive enough.
    // rAF-throttled + translate3d + .dragging class for buttery-smooth follow.
    const fpEl = $('#full-player');
    if (fpEl) {
      let swipeStartY = 0;
      let swipeStartX = 0;
      let swipeStartT = 0;
      let swipeActive = false;
      let swipeIsVertical = null; // null=undecided, true=vertical drag
      let pendingDy = 0;
      let rafId = 0;

      const flushSwipe = () => {
        rafId = 0;
        // Direct GPU-composited transform — no layout, no paint
        fpEl.style.transform = `translate3d(0, ${pendingDy}px, 0)`;
      };

      fpEl.addEventListener('touchstart', (e) => {
        // Don't hijack interactive controls
        const t = e.target;
        if (t.closest && (
          t.closest('.fp-progress-track') ||
          t.closest('.fp-ctrl') ||
          t.closest('.fp-action-btn') ||
          t.closest('.fp-icon-btn')
        )) return;
        if (e.touches.length !== 1) return;
        swipeStartY = e.touches[0].clientY;
        swipeStartX = e.touches[0].clientX;
        swipeStartT = Date.now();
        swipeActive = true;
        swipeIsVertical = null;
        pendingDy = 0;
        fpEl.classList.add('dragging');
      }, { passive: true });

      fpEl.addEventListener('touchmove', (e) => {
        if (!swipeActive) return;
        const dy = e.touches[0].clientY - swipeStartY;
        const dx = e.touches[0].clientX - swipeStartX;
        if (swipeIsVertical === null) {
          if (Math.abs(dy) + Math.abs(dx) < 6) return;
          swipeIsVertical = Math.abs(dy) > Math.abs(dx) && dy > 0;
          if (!swipeIsVertical) {
            swipeActive = false;
            fpEl.classList.remove('dragging');
            return;
          }
        }
        if (swipeIsVertical && dy >= 0) {
          if (e.cancelable) e.preventDefault();
          pendingDy = dy;
          // Coalesce multiple touchmoves into a single rAF tick → exactly one
          // style write per frame, no layout thrash.
          if (!rafId) rafId = requestAnimationFrame(flushSwipe);
        }
      }, { passive: false });

      const endSwipe = (e) => {
        if (!swipeActive) return;
        swipeActive = false;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        fpEl.classList.remove('dragging');

        const touch = e.changedTouches && e.changedTouches[0];
        if (!touch || !swipeIsVertical) {
          fpEl.style.transform = '';
          return;
        }
        const dy = Math.max(0, touch.clientY - swipeStartY);
        const dt = Math.max(1, Date.now() - swipeStartT);
        const velocity = dy / dt; // px/ms downward
        const vh = window.innerHeight;

        // Dismiss if dragged 25% of viewport OR fast downward flick
        if (dy > vh * 0.25 || velocity > 0.6) {
          // Animate to off-screen using translate3d (transition is back on now)
          fpEl.style.transform = `translate3d(0, ${vh}px, 0)`;
          setTimeout(() => {
            fpEl.style.transform = '';
            UI.closeFullPlayer();
          }, 220);
        } else {
          // Snap back — clearing inline transform lets .open's translate3d(0,0,0)
          // take over with the CSS transition.
          fpEl.style.transform = '';
        }
      };
      fpEl.addEventListener('touchend', endSwipe);
      fpEl.addEventListener('touchcancel', endSwipe);
    }

    // Keyboard
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        Player.toggle();
      } else if (e.code === 'ArrowRight' && (e.ctrlKey || e.metaKey)) {
        Player.next(false);
      } else if (e.code === 'ArrowLeft' && (e.ctrlKey || e.metaKey)) {
        Player.prev();
      }
    });
  },

  wireSearch() {
    const input = $('#search-input');
    const dropdown = $('#search-dropdown');

    const hideDropdown = () => {
      dropdown.hidden = true;
      dropdown.innerHTML = '';
    };

    const showLoading = () => {
      dropdown.hidden = false;
      dropdown.innerHTML = '<div class="search-dd-loading"><span></span><span></span><span></span></div>';
    };

    const renderDropdown = (q, tracks) => {
      // Strip out anything an admin has nuked site-wide
      if (window.AdminDeletions) {
        tracks = tracks.filter((t) =>
          !AdminDeletions.isArtistDeleted(t.artist) &&
          !AdminDeletions.isSongDeleted('card:' + t.title)
        );
      }
      // Match logic identical to full search results — show artist on top
      const qLower = q.toLowerCase().trim();
      const norm = (s) => (s || '').toLowerCase().replace(/\s*-\s*topic\s*$/i, '').trim();
      const matchScore = (t) => {
        const a = norm(t.artist);
        if (!a) return 0;
        if (a === qLower) return 100;
        if (a.startsWith(qLower) || qLower.startsWith(a)) return 80;
        if (a.includes(qLower) || qLower.includes(a)) return 60;
        const qt = qLower.split(/\s+/).filter(Boolean);
        const at = a.split(/\s+/).filter(Boolean);
        const overlap = qt.filter((w) => at.includes(w)).length;
        if (overlap > 0) return 30 + overlap * 8;
        return 0;
      };
      const channelMap = new Map();
      for (const t of tracks) {
        if (!t.artistAvatar || !t.artist) continue;
        const key = t.artistChannelId || t.artist;
        const prev = channelMap.get(key);
        const s = matchScore(t);
        if (!prev || s > prev.score) {
          channelMap.set(key, { track: t, score: s, verified: !!t.artistVerified });
        }
      }
      const ranked = [...channelMap.values()]
        .filter((c) => c.score > 0 || c.verified)
        .sort((a, b) => (b.score - a.score) || ((b.verified ? 1 : 0) - (a.verified ? 1 : 0)));
      let topArtist = ranked[0] ? {
        name: cleanArtistName(ranked[0].track.artist),
        avatar: ranked[0].track.artistAvatar,
      } : null;
      // Don't suggest a deleted artist as the top result
      if (topArtist && window.AdminDeletions && AdminDeletions.isArtistDeleted(topArtist.name)) {
        topArtist = null;
      }

      const topTracks = tracks.slice(0, 5);

      let html = '';
      if (topArtist) {
        html += `
          <div class="search-dd-section">
            <div class="search-dd-artist" data-artist="${escapeHtml(topArtist.name)}">
              <div class="search-dd-artist-avatar" style="background-image:url('${escapeHtml(topArtist.avatar)}')"></div>
              <div class="search-dd-artist-text">
                <div class="search-dd-artist-name">${escapeHtml(topArtist.name)}</div>
                <div class="search-dd-artist-label">אמן</div>
              </div>
            </div>
          </div>
        `;
      }
      if (topTracks.length) {
        html += '<div class="search-dd-section"><div class="search-dd-heading">שירים</div>';
        for (const t of topTracks) {
          html += `
            <div class="search-dd-track" data-track-id="${escapeHtml(t.id)}">
              <div class="search-dd-track-cover" style="background-image:url('${escapeHtml(t.thumbnail)}')"></div>
              <div class="search-dd-track-text">
                <div class="search-dd-track-title">${escapeHtml(t.title)}</div>
                <div class="search-dd-track-artist">${escapeHtml(t.artist)}</div>
              </div>
              <button class="search-dd-track-play" aria-label="נגן">
                <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              </button>
            </div>
          `;
        }
        html += '</div>';
        html += `
          <div class="search-dd-footer" data-q="${escapeHtml(q)}">
            הצג את כל ${tracks.length} התוצאות עבור "${escapeHtml(q)}"
          </div>
        `;
      }

      if (!html) {
        html = '<div class="search-dd-empty">לא נמצאו תוצאות</div>';
      }

      dropdown.hidden = false;
      dropdown.innerHTML = html;

      // Wire artist click → category view
      dropdown.querySelectorAll('.search-dd-artist').forEach((el) => {
        el.addEventListener('click', () => {
          const name = el.dataset.artist;
          hideDropdown();
          input.blur();
          Views.go('category:' + encodeURIComponent(JSON.stringify({ q: name, name, type: 'artist' })));
        });
        // Upgrade dropdown avatar to a real face photo (Wikipedia/Deezer) async
        const name = el.dataset.artist;
        if (name) {
          Search.fetchArtistThumb(name).then((url) => {
            if (!url) return;
            const av = el.querySelector('.search-dd-artist-avatar');
            if (!av) return;
            const img = new Image();
            img.onload = () => { av.style.backgroundImage = `url('${url}')`; };
            img.src = url;
          }).catch(() => {});
        }
      });
      // Wire track row click → play
      dropdown.querySelectorAll('.search-dd-track').forEach((el) => {
        el.addEventListener('click', () => {
          const id = el.dataset.trackId;
          const idx = tracks.findIndex((t) => t.id === id);
          if (idx >= 0) {
            hideDropdown();
            input.blur();
            Player.play(tracks[idx], tracks, idx);
          }
        });
      });
      // "See all" footer → full search page (existing renderSearch view)
      const footer = dropdown.querySelector('.search-dd-footer');
      if (footer) {
        footer.addEventListener('click', () => {
          hideDropdown();
          Views.go('search');
          Views.renderSearch(footer.dataset.q);
        });
      }
    };

    const runSearch = (v) => {
      if (!v) { hideDropdown(); return; }
      showLoading();
      Search.query(v).then((tracks) => {
        // Avoid races: only render if input still matches
        if (input.value.trim() !== v) return;
        renderDropdown(v, tracks);
      }).catch(() => {
        if (input.value.trim() !== v) return;
        dropdown.innerHTML = '<div class="search-dd-empty">שגיאת חיפוש — נסה שוב</div>';
      });
    };

    input.addEventListener('input', () => {
      clearTimeout(State.searchTimer);
      const v = input.value.trim();
      if (!v) { hideDropdown(); return; }
      State.searchTimer = setTimeout(() => runSearch(v), 350);
    });
    input.addEventListener('focus', () => {
      const v = input.value.trim();
      if (v) runSearch(v);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        clearTimeout(State.searchTimer);
        const v = input.value.trim();
        if (!v) return;
        hideDropdown();
        Views.go('search');
        Views.renderSearch(v);
      } else if (e.key === 'Escape') {
        hideDropdown();
        input.blur();
      }
    });

    // Hide on outside click (allow clicks within the dropdown to register first)
    document.addEventListener('click', (e) => {
      if (e.target.closest('#search-dropdown') || e.target.closest('#search-input') || e.target.closest('.main-search')) return;
      hideDropdown();
    });
  },

  wireMobile() {
    $('#menu-toggle').addEventListener('click', () => {
      $('#sidebar').classList.add('open');
      $('#sidebar-overlay').classList.add('show');
    });
    $('#sidebar-overlay').addEventListener('click', () => {
      $('#sidebar').classList.remove('open');
      $('#sidebar-overlay').classList.remove('show');
    });
    $('#search-mobile-btn').addEventListener('click', () => {
      Views.go('search');
      setTimeout(() => $('#search-input').focus(), 100);
    });

    // Mobile bottom navigation (Spotify-style 4-tab bar)
    document.querySelectorAll('.bottom-nav-item[data-bnav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.bnav;
        if (target === 'create') {
          // "+" tab → new playlist prompt (same path as the sidebar's + button)
          Modal.prompt('פלייליסט חדש', 'בחר שם לפלייליסט', '', (name) => {
            const trimmed = (name || '').trim();
            if (trimmed) Playlists.create(trimmed);
          });
          return;
        }
        if (target === 'search') {
          Views.go('search');
          setTimeout(() => $('#search-input') && $('#search-input').focus(), 100);
          return;
        }
        Views.go(target);
      });
    });

    // Close sidebar on ANY clickable item (mobile only).
    // Delegated, so newly-rendered items (recommended, user playlists) work too.
    $('#sidebar').addEventListener('click', (e) => {
      if (window.innerWidth > 900) return;
      const target = e.target.closest('.nav-item, .playlist-item, .recommended-item, .settings-link');
      if (!target) return;
      // Don't close if user clicked the per-playlist delete (X) button
      if (e.target.closest('.playlist-item-delete')) return;
      $('#sidebar').classList.remove('open');
      $('#sidebar-overlay').classList.remove('show');
    });
  },

  wireScroll() {
    $('.main').addEventListener('scroll', (e) => {
      e.target.classList.toggle('scrolled', e.target.scrollTop > 16);
    });
    $('#modal').addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-overlay')) Modal.hide();
    });
    $('#modal-close').addEventListener('click', Modal.hide);
  },

  renderSidebar() {
    $('#liked-count').textContent = `${State.liked.length} שירים`;

    const list = $('#playlist-list');
    if (State.playlists.length === 0) {
      list.innerHTML = `<div style="padding:14px;color:var(--text-3);font-size:12px;font-style:italic;">אין פלייליסטים. לחץ על + כדי ליצור.</div>`;
      return;
    }
    list.innerHTML = State.playlists.map((p) => {
      const coverStyle = p.cover ? `background-image:url('${p.cover}');background-size:cover;background-position:center;` : '';
      const coverInner = p.cover ? '' : escapeHtml((p.name[0] || 'P').toUpperCase());
      const coverClass = p.cover ? 'playlist-item-cover has-image' : 'playlist-item-cover';
      return `
      <button class="playlist-item ${State.view === 'playlist:' + p.id ? 'active' : ''}" data-id="${escapeHtml(p.id)}">
        <div class="${coverClass}" style="${coverStyle}">${coverInner}</div>
        <div class="playlist-item-text">
          <div class="playlist-item-name">${escapeHtml(p.name)}</div>
          <div class="playlist-item-meta">${p.tracks.length} שירים</div>
        </div>
        <button class="playlist-item-delete" data-del="${escapeHtml(p.id)}" aria-label="מחק">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </button>
    `;
    }).join('');

    list.querySelectorAll('.playlist-item').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.playlist-item-delete')) return;
        Views.go('playlist:' + el.dataset.id);
      });
    });
    list.querySelectorAll('.playlist-item-delete').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = el.dataset.del;
        const p = Playlists.get(id);
        if (p && confirm(`למחוק את הפלייליסט "${p.name}"?`)) Playlists.remove(id);
      });
    });
  },

  renderSidebarRecommended(playlists) {
    const list = $('#recommended-list');
    if (!list || !playlists || !playlists.length) return;
    const top3 = playlists.slice(0, 3);
    list.innerHTML = top3.map((p) => `
      <button class="playlist-item recommended-item" data-pl-q="${escapeHtml(p.title)}" data-pl-name="${escapeHtml(p.title)}">
        <div class="playlist-item-cover has-image" style="background-image:url('${escapeHtml(p.picture)}');background-size:cover;background-position:center;"></div>
        <div class="playlist-item-text">
          <div class="playlist-item-name">${escapeHtml(p.title)}</div>
          <div class="playlist-item-meta">${p.tracks} שירים · מומלץ</div>
        </div>
      </button>
    `).join('');
    list.querySelectorAll('.recommended-item').forEach((el) => {
      el.addEventListener('click', () => {
        const q = el.dataset.plQ;
        const name = el.dataset.plName;
        Views.go('category:' + encodeURIComponent(JSON.stringify({ q, name })));
      });
    });
  },

  async loadSidebarRecommended() {
    const CACHE_KEY = 'tk_deezer_playlists_v1';
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached && cached.playlists && cached.playlists.length) {
          UI.renderSidebarRecommended(cached.playlists);
          return;
        }
      }
    } catch (e) {}
    try {
      const j = await jsonp('https://api.deezer.com/chart/0/playlists?limit=20');
      const playlists = (j.data || []).slice(0, 20).map((p) => ({
        title: p.title,
        tracks: p.nb_tracks || 0,
        picture: p.picture_xl || p.picture_big || p.picture_medium || '',
      })).filter((p) => p.title && p.picture);
      if (!playlists.length) return;
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), playlists })); } catch (e) {}
      UI.renderSidebarRecommended(playlists);
    } catch (e) {
      const list = $('#recommended-list');
      if (list) list.innerHTML = '';
    }
  },

  updateNav() {
    $$('.nav-item[data-view]').forEach((el) => {
      el.classList.toggle('active', el.dataset.view === State.view);
    });
    $$('.nav-item.liked').forEach((el) => {
      el.classList.toggle('active', State.view === 'liked');
    });
    const homeBtn = $('#home-btn');
    if (homeBtn) homeBtn.classList.toggle('active', State.view === 'home');
    UI.renderSidebar();
  },

  updateHistoryButtons() {
    $('#back-btn').disabled = State.historyIndex <= 0;
    $('#forward-btn').disabled = State.historyIndex >= State.history.length - 1;
  },

  // Modal that lets the user pick which playlist to add a track to
  openAddToPlaylistModal(track) {
    if (!track) return;
    const playlists = State.playlists;
    let listHtml;
    if (!playlists.length) {
      listHtml = '<p style="color:var(--text-2);font-size:14px;margin:12px 0;">אין לך פלייליסטים עדיין.</p>';
    } else {
      listHtml = `<div class="add-to-pl-list">
        ${playlists.map((p) => `
          <button class="add-to-pl-row" data-pl-id="${escapeHtml(p.id)}">
            <div class="add-to-pl-cover" ${p.cover ? `style="background-image:url('${p.cover}');background-size:cover;background-position:center;"` : ''}>${p.cover ? '' : escapeHtml((p.name[0] || 'P').toUpperCase())}</div>
            <div class="add-to-pl-info">
              <div class="add-to-pl-name">${escapeHtml(p.name)}</div>
              <div class="add-to-pl-meta">${p.tracks.length} שירים</div>
            </div>
          </button>
        `).join('')}
      </div>`;
    }
    Modal.show(`
      <h3>הוסף ל-פלייליסט</h3>
      <p style="color:var(--text-2);font-size:13px;margin:6px 0 12px;">${escapeHtml(track.title)}</p>
      ${listHtml}
      <div class="modal-actions">
        <button class="btn btn-ghost" id="modal-cancel">סגור</button>
        <button class="btn btn-primary" id="atp-new">+ צור פלייליסט חדש</button>
      </div>
    `);
    $('#modal-cancel').addEventListener('click', () => Modal.hide());
    $('#atp-new').addEventListener('click', () => {
      Modal.hide();
      Modal.prompt('פלייליסט חדש', 'בחר שם', '', (name) => {
        const p = Playlists.create(name);
        Playlists.addTrack(p.id, track);
      });
    });
    document.querySelectorAll('.add-to-pl-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.plId;
        Playlists.addTrack(id, track);
        Modal.hide();
      });
    });
  },

  // Spotify-style "Edit details" modal — combines rename + cover upload
  openPlaylistEditModal(playlistId) {
    const p = Playlists.get(playlistId);
    if (!p) return;
    const currentCover = p.cover ? `background-image:url('${p.cover}'); background-size:cover; background-position:center;` : '';
    const initial = p.name[0] || 'P';
    Modal.show(`
      <h3>ערוך פרטים</h3>
      <div style="display:flex;gap:18px;margin:18px 0;align-items:flex-start;">
        <div id="edit-cover-preview" class="detail-cover editable" style="width:160px;height:160px;font-size:48px;${currentCover}" title="לחץ להחלפת תמונה">
          ${p.cover ? '' : escapeHtml(initial.toUpperCase())}
          <div class="cover-edit-overlay">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            <span>החלף</span>
          </div>
        </div>
        <div style="flex:1;display:flex;flex-direction:column;gap:10px;">
          <label style="font-size:13px;color:var(--text-2);font-weight:600;">שם</label>
          <input type="text" id="edit-pl-name" value="${escapeHtml(p.name)}" autofocus />
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="modal-cancel">ביטול</button>
        <button class="btn btn-primary" id="edit-save">שמור</button>
      </div>
    `);
    let pendingCoverDataUrl = null;
    $('#edit-cover-preview').addEventListener('click', async () => {
      const dataUrl = await pickImageFile();
      if (!dataUrl) return;
      pendingCoverDataUrl = dataUrl;
      const preview = $('#edit-cover-preview');
      if (preview) {
        preview.style.backgroundImage = `url('${dataUrl}')`;
        preview.style.backgroundSize = 'cover';
        preview.style.backgroundPosition = 'center';
        preview.textContent = '';
      }
    });
    $('#modal-cancel').addEventListener('click', () => Modal.hide());
    $('#edit-save').addEventListener('click', async () => {
      const newName = $('#edit-pl-name').value.trim();
      if (newName && newName !== p.name) Playlists.rename(playlistId, newName);
      if (pendingCoverDataUrl) await Playlists.setCover(playlistId, pendingCoverDataUrl);
      Modal.hide();
    });
  },

  // Spotify import flow:
  // 1) Show instructions + file picker for the Exportify CSV
  // 2) Parse the CSV → list of {title, artist}
  // 3) For each entry, search YouTube/Invidious for the best match
  // 4) Create a new playlist and add the matched tracks, with progress UI
  openSpotifyImport() {
    Modal.show(`
      <h3>🎵 ייבוא פלייליסט מספוטיפיי</h3>
      <p style="color:var(--text-2);font-size:14px;margin:10px 0 18px;line-height:1.6;">
        ספוטיפיי לא מאפשר לייבא ישר. הדרך הקלה: כלי חינמי בשם <b>Exportify</b> שמייצא את הפלייליסט שלך לקובץ CSV.
      </p>
      <ol style="padding-inline-start:20px;line-height:2;font-size:14px;color:var(--text);">
        <li>פתח את <a href="https://watsonbox.github.io/exportify/" target="_blank" rel="noopener" style="color:var(--brand-1);">watsonbox.github.io/exportify</a></li>
        <li>לחץ <b>"Login with Spotify"</b> ואשר גישה</li>
        <li>מצא את הפלייליסט שלך ולחץ <b>"Export"</b></li>
        <li>הקובץ ירד למחשב (סיומת <code>.csv</code>)</li>
        <li>לחץ למטה ובחר את הקובץ שירדת</li>
      </ol>
      <div style="margin-top:18px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <input type="file" id="spotify-csv-input" accept=".csv,text/csv" style="display:none;" />
        <button class="btn btn-primary" id="pick-csv-btn">בחר קובץ CSV</button>
        <span id="spotify-csv-name" style="color:var(--text-2);font-size:13px;"></span>
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="modal-cancel">סגור</button>
      </div>
    `);
    const input = $('#spotify-csv-input');
    const nameLbl = $('#spotify-csv-name');
    $('#pick-csv-btn').addEventListener('click', () => input.click());
    $('#modal-cancel').addEventListener('click', () => Modal.hide());
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      nameLbl.textContent = file.name;
      try {
        const text = await file.text();
        const { rows } = parseCSV(text);
        if (!rows.length) {
          showToast('הקובץ ריק או לא תקין');
          return;
        }
        // Extract title + artist from common Exportify column names. We also
        // do a fuzzy lookup so weird-cased headers ("track_name", "TRACK NAME",
        // "name") still resolve correctly. Songs with a title but no artist
        // are KEPT — we'll search YouTube by title alone as a fallback rather
        // than silently dropping them like the old code did.
        const lookupCol = (row, candidates) => {
          for (const c of candidates) {
            if (row[c] != null && String(row[c]).trim()) return String(row[c]).trim();
          }
          // Fuzzy: lowercase + strip non-letters
          const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
          const keys = Object.keys(row);
          for (const c of candidates) {
            const want = norm(c);
            const k = keys.find((kk) => norm(kk) === want);
            if (k && String(row[k]).trim()) return String(row[k]).trim();
          }
          return '';
        };
        const songs = rows.map((r) => ({
          title: lookupCol(r, ['Track Name', 'Track name', 'track_name', 'Name', 'Title', 'Song']),
          artist: lookupCol(r, ['Artist Name(s)', 'Artist name(s)', 'Artist Names', 'Artist', 'artist_names', 'Artists', 'Artist(s)', 'Album Artist Name(s)']),
          album: lookupCol(r, ['Album Name', 'Album']),
        })).filter((s) => s.title); // require only a title — artist is optional

        if (!songs.length) {
          showToast('לא נמצאו שירים תקינים בקובץ');
          return;
        }
        // Suggest a default playlist name from filename
        const suggested = file.name.replace(/\.csv$/i, '').replace(/_/g, ' ').trim();
        Modal.hide();
        Modal.prompt('שם לפלייליסט החדש', `נמצאו ${songs.length} שירים. תן שם לפלייליסט:`, suggested, (plName) => {
          UI.runSpotifyImport(plName, songs);
        });
      } catch (e) {
        showToast('לא ניתן לקרוא את הקובץ');
      }
    });
  },

  // Run the actual import — searches and adds tracks with progress UI.
  // Improvements:
  //  - Retry on transient failures (Invidious flakes / network blips)
  //  - Smarter matching: score by title + artist match, not just title
  //  - Track failed songs and offer a retry-pass at the end
  //  - Fall back to a stripped/looser query when the strict one returns nothing
  async runSpotifyImport(playlistName, songs) {
    const playlist = Playlists.create(playlistName);
    const total = songs.length;
    let done = 0;
    let added = 0;
    let failed = 0;
    const failedSongs = []; // for the retry pass

    Modal.show(`
      <h3>מייבא פלייליסט...</h3>
      <p style="color:var(--text-2);font-size:14px;margin:10px 0 18px;">
        מחפש כל שיר ב-YouTube ומוסיף לפלייליסט שלך. זה יכול לקחת רגע.
      </p>
      <div class="import-progress">
        <div class="import-progress-bar"><div class="import-progress-fill" id="ip-fill"></div></div>
        <div class="import-progress-stats">
          <span id="ip-current">0</span> / <span id="ip-total">${total}</span>
          <span style="margin-inline-start:14px;color:var(--text-3);">
            ✓ <span id="ip-added">0</span> · ✗ <span id="ip-failed">0</span>
          </span>
        </div>
        <div id="ip-now" style="color:var(--text-2);font-size:13px;margin-top:10px;text-align:center;height:20px;"></div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="ip-cancel">בטל</button>
      </div>
    `);

    let cancelled = false;
    $('#ip-cancel').addEventListener('click', () => { cancelled = true; });

    // Fuzzy text comparison — strip parens, brackets, punctuation, lowercase
    const normalize = (s) => String(s || '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')        // (feat. X)
      .replace(/\[[^\]]*\]/g, ' ')       // [Remastered]
      .replace(/[^\p{L}\p{N}\s]/gu, ' ') // strip punctuation, keep letters/digits
      .replace(/\s+/g, ' ')
      .trim();

    // Score how well a result matches the requested song. Higher = better.
    const scoreMatch = (result, song) => {
      const rTitle = normalize(result.title);
      const rArtist = normalize(result.artist);
      const sTitle = normalize(song.title);
      const sArtist = normalize(song.artist);
      let score = 0;
      // Title match
      if (rTitle === sTitle) score += 50;
      else if (rTitle.includes(sTitle)) score += 30;
      else {
        const titleWords = sTitle.split(' ').filter((w) => w.length > 2);
        const overlap = titleWords.filter((w) => rTitle.includes(w)).length;
        if (titleWords.length) score += (overlap / titleWords.length) * 20;
      }
      // Artist match
      const sArtistFirst = sArtist.split(',')[0].trim(); // "Drake, Future" -> "drake"
      if (rArtist.includes(sArtistFirst) || rTitle.includes(sArtistFirst)) score += 25;
      // Bonus: official-looking results (verified channel)
      if (result.artistVerified) score += 8;
      // Penalty: live performances when the user wants the studio version
      if (/\blive\b/i.test(result.title) && !/\blive\b/i.test(song.title)) score -= 6;
      return score;
    };

    // One song → return { track, reason }. Tries strict query, then loose.
    // Pass unfiltered:true so the music filter doesn't discard a perfectly
    // valid song just because its YouTube top-result has unusual metadata.
    const findBestMatch = async (song) => {
      // Build queries: full strict, normalized, title-only, and (NEW) just
      // the first word of the artist + title for songs with featured artists
      // ("Drake, Future, Young Thug" → "Drake Title").
      const firstArtist = (song.artist || '').split(/[,&]|\bfeat\b|\bft\b/i)[0].trim();
      const queries = [
        `${song.artist} ${song.title}`.trim(),
        firstArtist && firstArtist !== song.artist
          ? `${firstArtist} ${song.title}`.trim()
          : null,
        // Loose fallback — drop parenthetical extras from title
        `${song.artist} ${normalize(song.title)}`.trim(),
        // Last resort — just the title (helps when artist text is weird)
        song.title.trim(),
      ].filter(Boolean);

      // Track the best result across all query attempts so we can use it as
      // a final fallback even when the score is low.
      let bestEverResult = null;
      let bestEverScore = -Infinity;
      let lastError = null;
      let anyResultsSeen = false;

      for (const q of queries) {
        // Retry transient failures up to 3 times with a short backoff
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const results = await Search.query(q, { unfiltered: true });
            if (results && results.length) {
              anyResultsSeen = true;
              const ranked = results
                .map((r) => ({ r, s: scoreMatch(r, song) }))
                .sort((a, b) => b.s - a.s);
              const top = ranked[0];
              if (top && top.s > bestEverScore) {
                bestEverScore = top.s;
                bestEverResult = top.r;
              }
              // Strong match — short-circuit and return immediately
              if (top && top.s >= 12) return { track: top.r, reason: 'matched' };
              // Weak match — try the next fallback query
              break;
            }
            break; // empty results → next fallback query
          } catch (e) {
            lastError = e;
            // Transient error — wait and retry
            await new Promise((r) => setTimeout(r, 500 + attempt * 250));
          }
        }
      }
      // Final fallback: if no query produced a strong score, use the best
      // candidate we've seen across all attempts. Better an imperfect match
      // than losing the song from the playlist entirely.
      if (bestEverResult) return { track: bestEverResult, reason: 'fuzzy' };
      if (lastError && !anyResultsSeen) return { track: null, reason: 'network' };
      return { track: null, reason: 'no_results' };
    };

    // Process one song: search + add to playlist if found.
    // Returns { ok, reason } so the caller can record WHY a song failed —
    // 'no_results' (YouTube returned nothing), 'network' (Invidious flake),
    // or 'matched' / 'fuzzy' on success.
    const processSong = async (song) => {
      const ipNow = $('#ip-now'); if (ipNow) ipNow.textContent = `🔍 ${song.artist || '?'} — ${song.title}`;
      try {
        const { track, reason } = await findBestMatch(song);
        if (track) {
          const fresh = Playlists.get(playlist.id);
          if (fresh && !fresh.tracks.some((t) => t.id === track.id)) {
            fresh.tracks.push(track);
            try { Storage.savePlaylists(); } catch (e) {}
          }
          return { ok: true, reason };
        }
        return { ok: false, reason };
      } catch (e) {
        return { ok: false, reason: 'error' };
      }
    };

    // Sequential pass with a tiny inter-song delay (politeness to Invidious;
    // burst requests sometimes get rate-limited).
    for (const song of songs) {
      if (cancelled) break;
      const result = await processSong(song);
      if (result.ok) added++;
      else { failed++; failedSongs.push({ ...song, _reason: result.reason }); }

      done++;
      const fill = $('#ip-fill'); if (fill) fill.style.width = `${(done / total) * 100}%`;
      const cur = $('#ip-current'); if (cur) cur.textContent = done;
      const a = $('#ip-added'); if (a) a.textContent = added;
      const f = $('#ip-failed'); if (f) f.textContent = failed;

      // Yield + small spacing between songs so the API doesn't get hammered
      await new Promise((r) => setTimeout(r, 120));
    }

    // Retry pass — try the failed songs once more (network glitches, rate
    // limit cooldown). If still failing, accept the loss.
    if (!cancelled && failedSongs.length) {
      const ipNow = $('#ip-now'); if (ipNow) ipNow.textContent = `🔄 ניסיון שני (${failedSongs.length} שירים)...`;
      const retryList = [...failedSongs];
      failedSongs.length = 0;
      for (const song of retryList) {
        if (cancelled) break;
        await new Promise((r) => setTimeout(r, 350));
        const result = await processSong(song);
        if (result.ok) {
          added++; failed--;
          const a = $('#ip-added'); if (a) a.textContent = added;
          const f = $('#ip-failed'); if (f) f.textContent = failed;
        } else {
          failedSongs.push({ ...song, _reason: result.reason });
        }
      }
    }

    // Third pass — give up the strict matching and just take the FIRST
    // YouTube result for any song still failed with 'no_results' or 'fuzzy
    // match below threshold'. We now know the user wanted these songs and
    // we didn't find a great match, but a "good enough" video is better
    // than nothing.
    if (!cancelled && failedSongs.length) {
      const ipNow = $('#ip-now'); if (ipNow) ipNow.textContent = `🛟 ניסיון אחרון (${failedSongs.length} שירים)...`;
      const lastChance = [...failedSongs];
      failedSongs.length = 0;
      for (const song of lastChance) {
        if (cancelled) break;
        await new Promise((r) => setTimeout(r, 350));
        try {
          // Try the simplest possible query — title only, no scoring
          const results = await Search.query(song.title.trim(), { unfiltered: true });
          if (results && results.length) {
            const fresh = Playlists.get(playlist.id);
            if (fresh && !fresh.tracks.some((t) => t.id === results[0].id)) {
              fresh.tracks.push(results[0]);
              try { Storage.savePlaylists(); } catch (e) {}
            }
            added++; failed--;
            const a = $('#ip-added'); if (a) a.textContent = added;
            const f = $('#ip-failed'); if (f) f.textContent = failed;
          } else {
            failedSongs.push(song);
          }
        } catch (e) {
          failedSongs.push(song);
        }
      }
    }

    UI.renderSidebar();

    // Final summary — list which songs failed AND why so the user can debug
    const reasonLabel = (r) => ({
      no_results: 'לא נמצא ב-YouTube',
      network: 'שגיאת רשת',
      error: 'שגיאה',
      fuzzy: 'התאמה חלשה',
    }[r] || r || '');
    const failedList = failedSongs.length
      ? `<details style="margin-top:14px;color:var(--text-2);font-size:13px;">
           <summary style="cursor:pointer;color:var(--text);">שירים שלא נוספו (${failedSongs.length})</summary>
           <ul style="padding-inline-start:18px;line-height:1.7;margin-top:8px;max-height:200px;overflow:auto;">
             ${failedSongs.map((s) => `<li>${escapeHtml(s.artist || '?')} — ${escapeHtml(s.title)}<span style="color:var(--text-3);font-size:12px;"> (${escapeHtml(reasonLabel(s._reason))})</span></li>`).join('')}
           </ul>
         </details>`
      : '';

    Modal.show(`
      <h3>${cancelled ? 'הייבוא בוטל' : 'הייבוא הושלם!'} 🎉</h3>
      <p style="color:var(--text-2);font-size:14px;line-height:1.7;margin:10px 0 18px;">
        ✓ נוספו <b>${added}</b> שירים לפלייליסט "<b>${escapeHtml(playlistName)}</b>".<br/>
        ${failed ? `✗ <b>${failed}</b> שירים לא נמצאו ב-YouTube.<br/>` : ''}
        ${cancelled ? `⏸ הופסק לאחר ${done} מתוך ${total} שירים.` : ''}
      </p>
      ${failedList}
      <div class="modal-actions">
        <button class="btn btn-ghost" id="modal-cancel">סגור</button>
        <button class="btn btn-primary" id="ip-open">פתח את הפלייליסט</button>
      </div>
    `);
    $('#modal-cancel').addEventListener('click', () => Modal.hide());
    $('#ip-open').addEventListener('click', () => {
      Modal.hide();
      Views.go('playlist:' + playlist.id);
    });
  },

  newPlaylist() {
    Modal.prompt('פלייליסט חדש', 'בחר שם לפלייליסט שלך', '', (name) => {
      const p = Playlists.create(name);
      Views.go('playlist:' + p.id);
    });
  },

  newPlaylistFor(track) {
    Modal.prompt('פלייליסט חדש', `נצור פלייליסט עם השיר "${track.title}"`, '', (name) => {
      const p = Playlists.create(name);
      Playlists.addTrack(p.id, track);
    });
  },
};

/* ==========================================================================
   AdminDeletions — site-wide content filter controlled by admin
   --------------------------------------------------------------------------
   Single Firestore doc at /admin/deletions. Anyone signed in can READ (so
   they can filter out hidden items); only admins can WRITE (security rules
   enforce this). Real-time listener: when admin deletes something, all
   browsers update within ~1s.
   ========================================================================== */

const AdminDeletions = {
  songs: [],
  playlists: [],
  artists: [],
  _doc: null,
  _unsub: null,
  _ready: false,

  init() {
    if (this._unsub) return; // already initialized
    if (!window.firebase || !firebase.firestore) return;
    this._doc = firebase.firestore().collection('admin').doc('deletions');
    this._unsub = this._doc.onSnapshot(
      (snap) => this._apply(snap),
      (err) => console.warn('[AdminDeletions] listen failed:', err && err.code)
    );
  },

  cleanup() {
    if (this._unsub) { this._unsub(); this._unsub = null; }
    this._doc = null;
    this._ready = false;
    this.songs = []; this.playlists = []; this.artists = [];
  },

  _apply(snap) {
    const data = (snap && snap.data && snap.data()) || {};
    this.songs = Array.isArray(data.songs) ? data.songs : [];
    this.playlists = Array.isArray(data.playlists) ? data.playlists : [];
    this.artists = Array.isArray(data.artists) ? data.artists : [];
    this._ready = true;
    // Update the global CSS rules so deleted cards disappear immediately
    try { if (window.UI && UI.applyAdminFilters) UI.applyAdminFilters(); } catch (e) {}
    // If the user is on the admin-deletions settings page, refresh it
    try { if (State.view === 'admin-deletions' && window.Views && Views.render) Views.render(); } catch (e) {}
  },

  isSongDeleted(id) {
    if (!id) return false;
    return this.songs.some((s) => s.id === id);
  },
  isPlaylistDeleted(name) {
    if (!name) return false;
    const lower = String(name).toLowerCase().trim();
    return this.playlists.some((p) => String(p.name || '').toLowerCase().trim() === lower);
  },
  isArtistDeleted(name) {
    if (!name) return false;
    // Normalize both sides — strip channel suffixes ("- הערוץ הרשמי", "- Topic", etc.)
    // so "עומר אדם - הערוץ הרשמי" matches a stored deletion of "עומר אדם".
    const clean = (s) => {
      const c = (typeof cleanArtistName === 'function') ? cleanArtistName(s) : String(s || '');
      return c.toLowerCase().trim();
    };
    const target = clean(name);
    if (!target) return false;
    return this.artists.some((a) => {
      const stored = clean(a.name);
      if (!stored) return false;
      return stored === target || target.includes(stored) || stored.includes(target);
    });
  },

  async _save() {
    if (!this._doc) return;
    await this._doc.set({
      songs: this.songs,
      playlists: this.playlists,
      artists: this.artists,
    });
  },

  _adminOk() {
    return Auth && Auth.user && Auth.user.isAdmin;
  },

  async deleteSong(track) {
    if (!this._adminOk() || !track || !track.id) return;
    if (this.isSongDeleted(track.id)) { showToast('כבר במחוקים'); return; }
    this.songs.unshift({
      id: track.id,
      title: track.title || '',
      artist: track.artist || '',
      thumbnail: track.thumbnail || '',
      deletedAt: Date.now(),
      deletedBy: Auth.user.email,
    });
    try { await this._save(); showToast('🗑️ השיר נחסם מהאתר'); }
    catch (e) { showToast('שגיאה: ' + (e.code || e.message)); this.songs.shift(); }
  },

  async deletePlaylist(playlist) {
    if (!this._adminOk() || !playlist || !playlist.name) return;
    if (this.isPlaylistDeleted(playlist.name)) { showToast('כבר במחוקים'); return; }
    this.playlists.unshift({
      name: playlist.name,
      picture: playlist.picture || playlist.cover || '',
      deletedAt: Date.now(),
      deletedBy: Auth.user.email,
    });
    try { await this._save(); showToast('🗑️ הפלייליסט נחסם מהאתר'); }
    catch (e) { showToast('שגיאה: ' + (e.code || e.message)); this.playlists.shift(); }
  },

  async deleteArtist(name, picture) {
    if (!this._adminOk() || !name) return;
    if (this.isArtistDeleted(name)) { showToast('כבר במחוקים'); return; }
    this.artists.unshift({
      name,
      picture: picture || '',
      deletedAt: Date.now(),
      deletedBy: Auth.user.email,
    });
    try { await this._save(); showToast(`🗑️ ${name} נחסם מהאתר`); }
    catch (e) { showToast('שגיאה: ' + (e.code || e.message)); this.artists.shift(); }
  },

  async restoreSong(id) {
    if (!this._adminOk()) return;
    const before = this.songs.length;
    this.songs = this.songs.filter((s) => s.id !== id);
    if (this.songs.length === before) return;
    try { await this._save(); showToast('✅ השיר חזר לאתר'); }
    catch (e) { showToast('שגיאה: ' + (e.code || e.message)); }
  },

  async restorePlaylist(name) {
    if (!this._adminOk()) return;
    const lower = String(name).toLowerCase().trim();
    const before = this.playlists.length;
    this.playlists = this.playlists.filter((p) => String(p.name || '').toLowerCase().trim() !== lower);
    if (this.playlists.length === before) return;
    try { await this._save(); showToast('✅ הפלייליסט חזר לאתר'); }
    catch (e) { showToast('שגיאה: ' + (e.code || e.message)); }
  },

  async restoreArtist(name) {
    if (!this._adminOk()) return;
    const lower = String(name).toLowerCase().trim();
    const before = this.artists.length;
    this.artists = this.artists.filter((a) => String(a.name || '').toLowerCase().trim() !== lower);
    if (this.artists.length === before) return;
    try { await this._save(); showToast(`✅ ${name} חזר לאתר`); }
    catch (e) { showToast('שגיאה: ' + (e.code || e.message)); }
  },
};

/* ==========================================================================
   CloudStorage — Firestore-backed sync for user data
   --------------------------------------------------------------------------
   localStorage is now a *cache*; Firestore is the source of truth. Each
   user has a single document at /users/{uid} containing all their data.
   Security Rules ensure only that user can read/write their own document.
   ========================================================================== */

const CloudStorage = {
  _uid: null,
  _doc: null,
  // Buffer rapid writes so we batch updates (avoids hitting quotas + saves cost)
  _pending: null,
  _flushTimer: null,

  setUid(uid) {
    this._uid = uid || null;
    if (uid && window.firebase && firebase.firestore) {
      this._doc = firebase.firestore().collection('users').doc(uid);
    } else {
      this._doc = null;
    }
    // Cancel any pending writes from a previous user
    if (this._flushTimer) { clearTimeout(this._flushTimer); this._flushTimer = null; }
    this._pending = null;
  },

  // Fetch the user's full data document from Firestore. Returns null if no
  // document exists yet (i.e. this user has never had their data synced).
  async load() {
    if (!this._doc) return null;
    try {
      const snap = await this._doc.get();
      return snap.exists ? snap.data() : null;
    } catch (e) {
      console.warn('[CloudStorage] load failed:', e);
      return null;
    }
  },

  // Write a single field. Debounced — multiple calls within 800ms are
  // batched into one network request.
  save(field, value) {
    if (!this._doc) return;
    if (!this._pending) this._pending = {};
    this._pending[field] = value;
    if (this._flushTimer) clearTimeout(this._flushTimer);
    this._flushTimer = setTimeout(() => this._flush(), 800);
  },

  // Force an immediate write (used on critical events like sign-out)
  async flush() {
    if (this._flushTimer) { clearTimeout(this._flushTimer); this._flushTimer = null; }
    return this._flush();
  },

  async _flush() {
    if (!this._doc || !this._pending) return;
    const payload = this._pending;
    this._pending = null;
    try {
      await this._doc.set(payload, { merge: true });
    } catch (e) {
      console.warn('[CloudStorage] save failed:', e);
    }
  },

  // One-time push of all current State to Firestore. Used when migrating
  // existing localStorage data to the cloud on first sign-in.
  async pushAll() {
    if (!this._doc) return;
    const payload = {
      liked: State.liked || [],
      playlists: State.playlists || [],
      recentPlays: State.recentPlays || [],
      followedArtists: State.followedArtists || [],
      blockedArtists: State.blockedArtists || [],
      settings: {
        volume: State.volume,
        isShuffle: !!State.isShuffle,
        repeatMode: State.repeatMode || 0,
      },
      // Don't sync the currently playing track to cloud — too noisy
    };
    try {
      await this._doc.set(payload, { merge: true });
      console.log('[CloudStorage] pushed full state to cloud');
    } catch (e) {
      console.warn('[CloudStorage] pushAll failed:', e);
    }
  },
};

/* ==========================================================================
   Auth — Firebase (email/password + Google)
   ========================================================================== */

// Emails that get admin privileges in the app. Lowercase for case-insensitive match.
const ADMIN_EMAILS = ['texinice44@gmail.com', 'tkmusic669@gmail.com'];

// How many minutes a user has to verify their email before being locked out.
const VERIFY_GRACE_MINUTES = 5;

// EmailJS — sends transactional emails (login confirmations, etc.)
// from tkmusic669@gmail.com. Configured via the SDK init in index.html.
const EMAILJS_SERVICE_ID = 'service_d88pits';
const EMAILJS_TEMPLATE_ID = 'template_i2z3nx1';

const Auth = {
  user: null,

  init() {
    if (!window.firebase || !firebase.auth) {
      console.error('Firebase not loaded');
      return;
    }

    // Intercept password reset links BEFORE the normal auth flow runs.
    // When the user clicks the email link, they arrive with ?mode=resetPassword&oobCode=...
    // We render our own branded form instead of Firebase's default ugly page.
    this.handleAuthAction();

    // Firebase auth state listener — fires once on init with current state,
    // then again every time the user signs in/out.
    firebase.auth().onAuthStateChanged(async (fbUser) => {
      if (fbUser) {
        const email = (fbUser.email || '').toLowerCase();
        this.user = {
          uid: fbUser.uid,
          email: fbUser.email,
          name: fbUser.displayName || (fbUser.email ? fbUser.email.split('@')[0] : 'משתמש'),
          picture: fbUser.photoURL || '',
          emailVerified: fbUser.emailVerified,
          isAdmin: ADMIN_EMAILS.includes(email),
          loggedInAt: Date.now(),
        };
        try { localStorage.setItem('tk_user', JSON.stringify(this.user)); } catch (e) {}

        // Reflect admin status in the body class for CSS hooks
        document.body.classList.toggle('is-admin-user', !!this.user.isAdmin);

        // Strict email verification: Google sign-ins and admin skip it; everyone
        // else MUST verify before getting access — no grace period.
        const isGoogleProvider = (fbUser.providerData || []).some((p) => p && p.providerId === 'google.com');
        const needsVerify = !fbUser.emailVerified && !isGoogleProvider && !this.user.isAdmin;
        if (needsVerify) {
          this.showVerifyWall(fbUser.email);
          document.body.classList.remove('auth-checking');
          return;
        }
        // Already verified — make sure no leftover banner/poller from a prior session
        this.hideVerifyBanner();
        this._stopVerifyPoll();

        // Switch Storage + CloudStorage to this user's namespace
        Storage.setUid(fbUser.uid);
        CloudStorage.setUid(fbUser.uid);

        // Subscribe to admin-deletions feed (read-only for non-admins)
        if (window.AdminDeletions) AdminDeletions.init();

        // Migrate legacy localStorage data (only the very first user gets it)
        Storage.migrateLegacyData();

        // CLOUD-FIRST: try to fetch the user's data from Firestore.
        // - If exists: use cloud data as source of truth, sync to localStorage cache.
        // - If not: this is the first cloud sign-in. Load from localStorage (which
        //   may have legacy/migrated data), then push it all to the cloud once.
        const cloud = await CloudStorage.load();
        if (cloud) {
          if (Array.isArray(cloud.liked)) State.liked = cloud.liked;
          if (Array.isArray(cloud.playlists)) State.playlists = cloud.playlists;
          if (Array.isArray(cloud.recentPlays)) State.recentPlays = cloud.recentPlays;
          if (Array.isArray(cloud.followedArtists)) State.followedArtists = cloud.followedArtists;
          if (Array.isArray(cloud.blockedArtists)) State.blockedArtists = cloud.blockedArtists;
          if (cloud.settings) {
            if (typeof cloud.settings.volume === 'number') State.volume = cloud.settings.volume;
            if (typeof cloud.settings.isShuffle === 'boolean') State.isShuffle = cloud.settings.isShuffle;
            if (typeof cloud.settings.repeatMode === 'number') State.repeatMode = cloud.settings.repeatMode;
          }
          // Player state (currentTrack/queue/position) still loads from localStorage cache
          Storage.load();
          // Override with cloud values (Storage.load() reset State arrays first; reapply cloud)
          if (Array.isArray(cloud.liked)) State.liked = cloud.liked;
          if (Array.isArray(cloud.playlists)) State.playlists = cloud.playlists;
          if (Array.isArray(cloud.recentPlays)) State.recentPlays = cloud.recentPlays;
          if (Array.isArray(cloud.followedArtists)) State.followedArtists = cloud.followedArtists;
          if (Array.isArray(cloud.blockedArtists)) State.blockedArtists = cloud.blockedArtists;
        } else {
          // First time signing in with cloud — push existing local data up
          Storage.load();
          await CloudStorage.pushAll();
        }

        // Re-render the parts of the UI that show user data
        if (window.UI) {
          UI.renderSidebar();
          if (Player && Player.renderNow) Player.renderNow();
        }
        if (window.Views && Views.render && State.view) Views.render();
      } else {
        // Flush any pending cloud writes from the previous user before logging out
        try { if (window.CloudStorage) await CloudStorage.flush(); } catch (e) {}

        this.user = null;
        try { localStorage.removeItem('tk_user'); } catch (e) {}

        // Stop playback and wipe per-user state so the next signed-in
        // user doesn't see anything from the previous account.
        try { if (window.Player && Player.pause) Player.pause(); } catch (e) {}
        Storage.setUid(null);
        CloudStorage.setUid(null);
        if (window.AdminDeletions) AdminDeletions.cleanup();
        Storage.load(); // resets State to defaults (no per-user data)
        if (window.UI && UI.renderSidebar) UI.renderSidebar();
        document.body.classList.remove('is-admin-user');
        this.hideVerifyBanner();
      }
      this.updateUI();
      // Auth state is now known — drop the "checking" loader so the user
      // sees either the app or the login screen, never both flashing.
      document.body.classList.remove('auth-checking');
    });

    this.wireForms();
  },

  wireForms() {
    // Tab switcher (signin / signup)
    document.querySelectorAll('.auth-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll('.auth-tab').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        const signinForm = document.getElementById('auth-form-signin');
        const signupForm = document.getElementById('auth-form-signup');
        if (signinForm) signinForm.hidden = (tab !== 'signin');
        if (signupForm) signupForm.hidden = (tab !== 'signup');
        this.clearError();
      });
    });

    // Sign In form
    const signinForm = document.getElementById('auth-form-signin');
    if (signinForm) {
      signinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const email = document.getElementById('signin-email').value.trim();
        const password = document.getElementById('signin-password').value;
        this.signInWithEmail(email, password);
      });
    }

    // Sign Up form
    const signupForm = document.getElementById('auth-form-signup');
    if (signupForm) {
      signupForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = document.getElementById('signup-name').value.trim();
        const email = document.getElementById('signup-email').value.trim();
        const password = document.getElementById('signup-password').value;
        const confirm = document.getElementById('signup-password-confirm').value;
        if (password !== confirm) {
          this.showError('הסיסמאות לא תואמות');
          return;
        }
        this.signUpWithEmail(email, password, name);
      });
    }

    // Google button
    const googleBtn = document.getElementById('google-signin-btn');
    if (googleBtn) {
      googleBtn.addEventListener('click', () => this.signInWithGoogle());
    }

    // Forgot password — switch to the dedicated reset view
    const forgotBtn = document.getElementById('forgot-password-btn');
    if (forgotBtn) {
      forgotBtn.addEventListener('click', () => {
        this.showResetView();
        // Pre-fill if the user already typed something in signin
        const typed = document.getElementById('signin-email').value.trim();
        if (typed) document.getElementById('reset-email').value = typed;
        document.getElementById('reset-email').focus();
      });
    }

    // Reset form submit
    const resetForm = document.getElementById('auth-form-reset');
    if (resetForm) {
      resetForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const email = document.getElementById('reset-email').value.trim();
        if (!email) return;
        this.resetPassword(email);
      });
    }

    // "Back to login" buttons (used in reset and success views)
    document.querySelectorAll('[data-back-to="signin"]').forEach((btn) => {
      btn.addEventListener('click', () => this.showSigninView());
    });

    // Verify wall — check, resend, sign out
    const verifyCheck = document.getElementById('verify-check-btn');
    if (verifyCheck) verifyCheck.addEventListener('click', () => this.checkVerification());
    const verifyResend = document.getElementById('verify-resend-btn');
    if (verifyResend) verifyResend.addEventListener('click', () => this.resendVerification());
    const verifySignOut = document.getElementById('verify-signout-btn');
    if (verifySignOut) verifySignOut.addEventListener('click', () => this.signOut());
  },

  // Detect ?mode=...&oobCode=... in the URL (sent by Firebase when the user
  // clicks a link in a verification or password-reset email). Render our
  // branded handler instead of Firebase's default page.
  async handleAuthAction() {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const oobCode = params.get('oobCode');

    if (!mode || !oobCode) return;

    // Force the overlay to be visible right away so the user sees the loader
    // instead of a flash of the app behind it.
    const overlay = document.getElementById('auth-overlay');
    if (overlay) overlay.hidden = false;
    document.body.classList.add('auth-locked');

    try {
      if (mode === 'resetPassword') {
        const email = await firebase.auth().verifyPasswordResetCode(oobCode);
        this.showSetPasswordForm(email, oobCode);
      } else if (mode === 'verifyEmail') {
        // Confirm the code, marking the user's email as verified
        await firebase.auth().applyActionCode(oobCode);
        // Sign out so they re-enter with fresh credentials (and we route
        // them past the verify wall this time)
        try { await firebase.auth().signOut(); } catch (e) {}
        this.showSigninView();
        showToast('המייל אומת בהצלחה! התחבר כדי להמשיך');
        // Clean up the URL
        try { window.history.replaceState({}, '', window.location.pathname); } catch (e) {}
      }
    } catch (e) {
      this.showSigninView();
      const msg = mode === 'verifyEmail'
        ? 'הקישור לאימות לא תקף או פג תוקפו. בקש קישור חדש.'
        : 'הקישור לאיפוס סיסמה לא תקף או פג תוקפו. נסה לבקש איפוס מחדש.';
      this.showError(msg);
    } finally {
      // Auth flow is now under our control — drop the loader
      document.body.classList.remove('auth-checking');
    }
  },

  // Show the branded "set new password" form
  showSetPasswordForm(email, oobCode) {
    this.clearError();
    const ids = ['auth-form-signin', 'auth-form-signup', 'auth-form-reset',
                 'auth-reset-success', 'auth-verify-wall', 'auth-set-password-success'];
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    const tabs = document.querySelector('.auth-tabs');
    if (tabs) tabs.hidden = true;

    const form = document.getElementById('auth-form-set-password');
    if (form) form.hidden = false;
    const emailEl = document.getElementById('set-password-email');
    if (emailEl) emailEl.textContent = email || '';

    // Wire submit handler (only once)
    if (form && !form.dataset.wired) {
      form.dataset.wired = '1';
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const newPw = document.getElementById('set-password-new').value;
        const confirm = document.getElementById('set-password-confirm').value;
        if (newPw !== confirm) {
          this.showError('הסיסמאות לא תואמות');
          return;
        }
        this.confirmPasswordReset(oobCode, newPw);
      });
    }
  },

  // Apply the new password and show success screen
  async confirmPasswordReset(oobCode, newPassword) {
    this.clearError();
    this.setLoading(true);
    try {
      await firebase.auth().confirmPasswordReset(oobCode, newPassword);
      // Success — show our branded success screen
      document.getElementById('auth-form-set-password').hidden = true;
      document.getElementById('auth-set-password-success').hidden = false;
      // Clean up the URL so a refresh doesn't try to use the spent code
      try {
        window.history.replaceState({}, '', window.location.pathname);
      } catch (e) { /* ignore */ }
    } catch (e) {
      this.showError(this.translateError(e));
    } finally {
      this.setLoading(false);
    }
  },

  // Show only the reset-password form, hiding tabs + signin/signup
  showResetView() {
    this.clearError();
    document.getElementById('auth-form-signin').hidden = true;
    document.getElementById('auth-form-signup').hidden = true;
    document.getElementById('auth-reset-success').hidden = true;
    document.getElementById('auth-form-reset').hidden = false;
    const tabs = document.querySelector('.auth-tabs');
    if (tabs) tabs.hidden = true;
  },

  // Show the success screen after a reset email was sent
  showResetSuccessView(email) {
    document.getElementById('auth-form-reset').hidden = true;
    const emailEl = document.getElementById('reset-success-email');
    if (emailEl) emailEl.textContent = email;
    document.getElementById('auth-reset-success').hidden = false;
  },

  // Return to the standard sign-in view
  showSigninView() {
    this.clearError();
    document.getElementById('auth-form-reset').hidden = true;
    document.getElementById('auth-reset-success').hidden = true;
    document.getElementById('auth-form-signup').hidden = true;
    document.getElementById('auth-form-signin').hidden = false;
    const tabs = document.querySelector('.auth-tabs');
    if (tabs) tabs.hidden = false;
    // Restore the active tab to signin
    document.querySelectorAll('.auth-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === 'signin');
    });
  },

  setLoading(loading) {
    document.querySelectorAll('.auth-submit').forEach((btn) => {
      btn.disabled = loading;
      const text = btn.querySelector('.auth-submit-text');
      const spin = btn.querySelector('.auth-spinner');
      if (text) text.hidden = loading;
      if (spin) spin.hidden = !loading;
    });
  },

  // Apply persistence based on the "remember me" checkbox.
  // LOCAL = stays logged in across browser restarts (default)
  // SESSION = clears when the browser session ends
  async applyPersistence() {
    const remember = document.getElementById('signin-remember');
    const shouldRemember = remember ? remember.checked : true;
    const target = shouldRemember
      ? firebase.auth.Auth.Persistence.LOCAL
      : firebase.auth.Auth.Persistence.SESSION;
    try {
      await firebase.auth().setPersistence(target);
    } catch (e) {
      // non-fatal — fall through with default persistence
      console.warn('setPersistence failed:', e);
    }
  },

  // Fire-and-forget: send a login confirmation email via EmailJS.
  // Failures are non-fatal (network issues, quota, etc.) — we log and move on.
  sendLoginEmail(toEmail, toName) {
    if (!toEmail || !window.emailjs || typeof emailjs.send !== 'function') return;
    emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
      to_email: toEmail,
      to_name: toName || toEmail.split('@')[0],
    }).then(() => {
      console.log('[EmailJS] Login email sent to', toEmail);
    }).catch((e) => {
      console.warn('[EmailJS] Failed to send login email:', e);
    });
  },

  async signInWithEmail(email, password) {
    this.clearError();
    this.setLoading(true);
    try {
      await this.applyPersistence();
      const cred = await firebase.auth().signInWithEmailAndPassword(email, password);
      if (cred && cred.user) {
        this.sendLoginEmail(cred.user.email, cred.user.displayName || '');
      }
      showToast('התחברת בהצלחה');
    } catch (e) {
      this.showError(this.translateError(e));
    } finally {
      this.setLoading(false);
    }
  },

  // Check if an email could plausibly receive mail — without sending one.
  // Layered checks: format → blacklisted TLDs → disposable services → DNS MX records.
  // Catches the obvious fakes (.fake/.invalid, no MX records, throwaway services)
  // while letting all real domains through (gmail.com, walla.co.il, university .ac.il, etc.)
  async validateEmailExists(email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { valid: false, reason: 'format' };
    }
    const domain = email.split('@')[1].toLowerCase().trim();

    // Block TLDs that exist only as placeholders / never accept real mail
    const blockedTlds = ['fake', 'invalid', 'test', 'example', 'nope', 'notreal', 'localhost', 'local', 'lan', 'home'];
    const tld = domain.split('.').pop();
    if (blockedTlds.includes(tld)) return { valid: false, reason: 'tld' };

    // Block well-known disposable / temp-mail providers
    const disposable = new Set([
      'mailinator.com', '10minutemail.com', 'tempmail.com', 'guerrillamail.com',
      'sharklasers.com', 'yopmail.com', 'throwaway.email', 'maildrop.cc',
      'temp-mail.org', 'trashmail.com', 'getnada.com', 'spamgourmet.com',
      'fakeinbox.com', 'mintemail.com', 'mailnesia.com', 'tempr.email',
      'discardmail.com', 'mailcatch.com', 'mytemp.email',
    ]);
    if (disposable.has(domain)) return { valid: false, reason: 'disposable' };

    // DNS MX-record check via Cloudflare's free DoH endpoint.
    // If the domain has no mail-exchanger records, no email can ever reach it.
    try {
      const r = await fetch(
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
        { headers: { Accept: 'application/dns-json' } }
      );
      if (r.ok) {
        const j = await r.json();
        const hasMx = Array.isArray(j.Answer) && j.Answer.some((a) => a.type === 15);
        if (!hasMx) return { valid: false, reason: 'no_mx' };
      }
    } catch (e) {
      // DNS check failed (offline, blocked) — fall through and let Firebase try
      console.warn('[validateEmail] DNS check failed:', e);
    }

    return { valid: true };
  },

  async signUpWithEmail(email, password, name) {
    this.clearError();
    this.setLoading(true);
    try {
      // Real-email check before we hit Firebase — catches fake addresses early.
      const v = await this.validateEmailExists(email);
      if (!v.valid) {
        const messages = {
          format: 'כתובת המייל לא תקינה',
          tld: 'המייל הזה לא קיים — דומיין לא חוקי',
          disposable: 'לא ניתן להשתמש במייל חד-פעמי. השתמש במייל אמיתי',
          no_mx: 'המייל הזה לא קיים',
        };
        this.showError(messages[v.reason] || 'המייל הזה לא קיים');
        this.setLoading(false);
        return;
      }
      await this.applyPersistence();
      const cred = await firebase.auth().createUserWithEmailAndPassword(email, password);
      if (name && cred.user) {
        await cred.user.updateProfile({ displayName: name });
      }
      // Fire off the verification email — non-blocking. The user can use the
      // app right away; a banner will nag them until they click the link.
      try { await cred.user.sendEmailVerification(); } catch (e) { console.warn('sendEmailVerification:', e); }
      // Send the welcome login email
      if (cred.user) {
        this.sendLoginEmail(cred.user.email, name || cred.user.email.split('@')[0]);
      }
      showToast(`ברוך הבא ${name || ''}!`);
    } catch (e) {
      this.showError(this.translateError(e));
    } finally {
      this.setLoading(false);
    }
  },

  // Helper: how many minutes are left in the verification grace period.
  // Returns 0 when expired.
  _getMinutesLeft(fbUser) {
    const u = fbUser || (window.firebase && firebase.auth().currentUser);
    if (!u) return 0;
    const createdAt = u.metadata && u.metadata.creationTime
      ? new Date(u.metadata.creationTime).getTime()
      : Date.now();
    const minutesUsed = (Date.now() - createdAt) / (1000 * 60);
    return Math.max(0, Math.ceil(VERIFY_GRACE_MINUTES - minutesUsed));
  },

  // Soft verify reminder shown inside the app while still in grace period
  showVerifyBanner(minutesLeft) {
    const banner = document.getElementById('verify-banner');
    if (!banner) return;
    const txt = document.getElementById('verify-banner-days');
    if (txt) {
      const noun = minutesLeft === 1 ? 'דקה' : 'דקות';
      txt.textContent = `נשארו ${minutesLeft} ${noun}`;
    }
    banner.hidden = false;
    document.body.classList.add('has-verify-banner');

    // Wire buttons (idempotent)
    if (!banner.dataset.wired) {
      banner.dataset.wired = '1';
      const checkBtn = document.getElementById('verify-banner-check');
      const resendBtn = document.getElementById('verify-banner-resend');
      if (checkBtn) checkBtn.addEventListener('click', () => this.checkVerification());
      if (resendBtn) resendBtn.addEventListener('click', () => this.resendVerification());
    }
  },

  hideVerifyBanner() {
    const banner = document.getElementById('verify-banner');
    if (banner) banner.hidden = true;
    document.body.classList.remove('has-verify-banner');
    this._stopVerifyPoll();
  },

  // Background poller: every 20 seconds while the banner is showing, refresh
  // Firebase auth state. Updates the countdown, dismisses the banner if the
  // user verified, and locks the app when the 5-minute grace period expires.
  _startVerifyPoll() {
    if (this._verifyPoll) return; // already running
    this._verifyPoll = setInterval(async () => {
      const u = firebase.auth().currentUser;
      if (!u) { this._stopVerifyPoll(); return; }

      // Pull latest verification state from Firebase servers
      try { await u.reload(); } catch (e) { /* ignore */ }
      const fresh = firebase.auth().currentUser;
      if (!fresh) { this._stopVerifyPoll(); return; }

      if (fresh.emailVerified) {
        // Verified! Hide banner + reload data
        this.hideVerifyBanner();
        this._stopVerifyPoll();
        showToast('המייל אומת בהצלחה! 🎉');
        return;
      }

      const minutesLeft = this._getMinutesLeft(fresh);
      if (minutesLeft <= 0) {
        // Grace expired — kick them to the verify wall
        this.hideVerifyBanner();
        this._stopVerifyPoll();
        this.showVerifyWall(fresh.email);
      } else {
        // Update the countdown text
        const txt = document.getElementById('verify-banner-days');
        if (txt) {
          const noun = minutesLeft === 1 ? 'דקה' : 'דקות';
          txt.textContent = `נשארו ${minutesLeft} ${noun}`;
        }
      }
    }, 20 * 1000);
  },

  _stopVerifyPoll() {
    if (this._verifyPoll) {
      clearInterval(this._verifyPoll);
      this._verifyPoll = null;
    }
  },

  // Show the "verify your email" screen. Hides login/signup/reset views.
  showVerifyWall(email) {
    this.clearError();
    const ids = ['auth-form-signin', 'auth-form-signup', 'auth-form-reset', 'auth-reset-success'];
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    const tabs = document.querySelector('.auth-tabs');
    if (tabs) tabs.hidden = true;
    const wall = document.getElementById('auth-verify-wall');
    if (wall) wall.hidden = false;
    const emailEl = document.getElementById('verify-email');
    if (emailEl) emailEl.textContent = email || '';
    // Make sure the overlay is visible (since we may be coming from auth-checking)
    const overlay = document.getElementById('auth-overlay');
    if (overlay) overlay.hidden = false;
    document.body.classList.add('auth-locked');
  },

  // Re-fetch the user from Firebase. If they verified since last check,
  // emailVerified flips to true and we let them in.
  async checkVerification() {
    this.clearError();
    this.setLoading(true);
    try {
      const u = firebase.auth().currentUser;
      if (!u) { this.showSigninView(); return; }
      await u.reload();
      const fresh = firebase.auth().currentUser;
      if (fresh && fresh.emailVerified) {
        // Trigger the auth flow again — the listener will load data and show app.
        // Easiest reliable way: reload the page.
        window.location.reload();
      } else {
        this.showError('המייל עדיין לא אומת. בדוק את תיבת הדואר שלך (וגם בספאם)');
      }
    } catch (e) {
      this.showError(this.translateError(e));
    } finally {
      this.setLoading(false);
    }
  },

  async resendVerification() {
    this.clearError();
    try {
      const u = firebase.auth().currentUser;
      if (!u) return;
      await u.sendEmailVerification();
      showToast('שלחנו שוב מייל אימות');
    } catch (e) {
      this.showError(this.translateError(e));
    }
  },

  async signInWithGoogle() {
    this.clearError();
    try {
      await this.applyPersistence();
      const provider = new firebase.auth.GoogleAuthProvider();
      const result = await firebase.auth().signInWithPopup(provider);
      if (result && result.user) {
        this.sendLoginEmail(result.user.email, result.user.displayName || '');
      }
      showToast('התחברת בהצלחה');
    } catch (e) {
      this.showError(this.translateError(e));
    }
  },

  async resetPassword(email) {
    this.clearError();
    this.setLoading(true);
    try {
      await firebase.auth().sendPasswordResetEmail(email);
      this.showResetSuccessView(email);
    } catch (e) {
      this.showError(this.translateError(e));
    } finally {
      this.setLoading(false);
    }
  },

  signOut() {
    firebase.auth().signOut();
  },

  // Map Firebase error codes to friendly Hebrew messages
  translateError(e) {
    const code = (e && e.code) || '';
    const map = {
      'auth/invalid-email': 'כתובת המייל לא תקינה',
      'auth/user-not-found': 'משתמש עם מייל זה לא קיים',
      'auth/wrong-password': 'סיסמה שגויה',
      'auth/invalid-credential': 'מייל או סיסמה שגויים',
      'auth/email-already-in-use': 'המייל הזה כבר רשום במערכת',
      'auth/weak-password': 'הסיסמה חלשה מדי (לפחות 6 תווים)',
      'auth/too-many-requests': 'יותר מדי ניסיונות. נסה שוב בעוד כמה דקות',
      'auth/popup-closed-by-user': 'הכניסה בוטלה',
      'auth/popup-blocked': 'הדפדפן חסם את חלון ההתחברות. אפשר חלונות קופצים ונסה שוב',
      'auth/network-request-failed': 'בעיית רשת — בדוק את החיבור לאינטרנט',
      'auth/operation-not-allowed': 'שיטת הכניסה הזו לא הופעלה',
      'auth/user-disabled': 'החשבון הזה הושבת',
      'auth/missing-password': 'חסרה סיסמה',
      'auth/expired-action-code': 'הקישור פג תוקפו. בקש איפוס סיסמה מחדש',
      'auth/invalid-action-code': 'הקישור לא תקף. כנראה כבר השתמשת בו או שהוא ישן',
    };
    return map[code] || (e && e.message) || 'משהו השתבש, נסה שוב';
  },

  showError(msg) {
    const el = document.getElementById('auth-error');
    if (el) {
      el.textContent = msg;
      el.hidden = false;
    }
  },

  clearError() {
    const el = document.getElementById('auth-error');
    if (el) {
      el.hidden = true;
      el.textContent = '';
    }
  },

  updateUI() {
    const overlay = document.getElementById('auth-overlay');
    if (!overlay) return;
    if (this.user) {
      overlay.hidden = true;
      document.body.classList.remove('auth-locked');
      this.renderUserInSidebar();
    } else {
      overlay.hidden = false;
      document.body.classList.add('auth-locked');
    }
  },

  renderUserInSidebar() {
    const existing = document.getElementById('user-info');
    const tag = document.getElementById('version-tag');
    const target = existing || tag;
    if (!target) return;
    const initial = (this.user.name || '?').trim().charAt(0).toUpperCase();
    const avatar = this.user.picture
      ? `<img src="${escapeHtml(this.user.picture)}" alt="" class="user-avatar"
           onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'user-avatar user-avatar-fallback',textContent:'${escapeHtml(initial)}'}))" />`
      : `<div class="user-avatar user-avatar-fallback">${escapeHtml(initial)}</div>`;
    const adminBadge = this.user.isAdmin
      ? `<span class="user-admin-badge" title="מנהל מערכת">
           <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 17 L7 7 L12 13 L17 5 L22 17 Z"/></svg>
           ADMIN
         </span>`
      : '';
    target.outerHTML = `
      <div class="user-info ${this.user.isAdmin ? 'is-admin' : ''}" id="user-info">
        ${avatar}
        <div class="user-text">
          <div class="user-name">${escapeHtml(this.user.name)} ${adminBadge}</div>
          <div class="user-email">${escapeHtml(this.user.email || '')}</div>
        </div>
        <button class="user-logout" id="user-logout" aria-label="התנתק" title="התנתק">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
        </button>
      </div>
    `;
    const logoutBtn = document.getElementById('user-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        if (confirm('להתנתק מהחשבון?')) Auth.signOut();
      });
    }
  },
};

/* ==========================================================================
   Boot
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
  Storage.load();
  UI.init();
  Auth.init();
});

// Expose for inline handlers
window.Views = Views;
window.UI = UI;
window.Player = Player;
window.Auth = Auth;
window.CloudStorage = CloudStorage;
window.Storage = Storage;
window.AdminDeletions = AdminDeletions;
