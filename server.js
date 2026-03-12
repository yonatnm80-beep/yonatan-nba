const express = require('express');
const axios   = require('axios');
const cheerio = require('cheerio');
const NodeCache = require('node-cache');
const path    = require('path');

const app   = express();
const cache = new NodeCache({ stdTTL: 180 });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── HTTP client ──────────────────────────────────────────────────────────────
const http = axios.create({
  timeout: 12000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7',
  }
});

const h365 = {
  'Referer': 'https://www.365scores.com/he/',
  'Origin':  'https://www.365scores.com',
  'Accept':  'application/json, text/plain, */*'
};

function pad(n)       { return String(n).padStart(2, '0'); }
function fmt(d)       { return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`; }
function today()      { return fmt(new Date()); }

// ─── Core proxy helper ────────────────────────────────────────────────────────
async function proxy365(ep, params, key, ttl = 180) {
  const hit = cache.get(key);
  if (hit) return hit;
  const r = await http.get(`https://webws.365scores.com/web/${ep}`, {
    params: { appTypeId: 5, langId: 31, ...params },
    headers: h365
  });
  cache.set(key, r.data, ttl);
  return r.data;
}

// ─── SSE: live push to all connected browsers ─────────────────────────────────
const sseClients = new Set();

app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type':  'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection':    'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

function broadcast(payload) {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  sseClients.forEach(r => { try { r.write(msg); } catch (_) {} });
}

// Push live game updates every 30 s when anyone is listening
setInterval(async () => {
  if (!sseClients.size) return;
  try {
    const d = today();
    // bypass cache for live refresh (ttl = 28 s)
    cache.del(`live_${d}`);
    const data = await proxy365('games/', {
      startDate: d, endDate: d,
      timezoneName: 'Asia/Jerusalem', userCountryId: 6
    }, `live_${d}`, 28);
    const live = (data.games || []).filter(g => g.statusGroup === 2);
    broadcast({ type: 'liveUpdate', games: live, ts: Date.now() });
    // also push full list for re-render
    broadcast({ type: 'allGames', games: data.games || [], ts: Date.now() });
  } catch (_) {}
}, 30_000);

// ─── ROUTES ───────────────────────────────────────────────────────────────────

// Games (any date)
app.get('/api/games', async (req, res) => {
  try {
    const date = req.query.date || today();
    const data = await proxy365('games/', {
      startDate: date, endDate: date,
      timezoneName: 'Asia/Jerusalem', userCountryId: 6
    }, `games_${date}`, 55);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Standings
app.get('/api/standings', async (req, res) => {
  try {
    const { competitionId } = req.query;
    if (!competitionId) return res.status(400).json({ error: 'competitionId required' });
    const data = await proxy365('standings/', { competitionId }, `st_${competitionId}`, 600);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Game stats (possession, shots, corners …)
app.get('/api/game/stats', async (req, res) => {
  try {
    const { gameId } = req.query;
    if (!gameId) return res.status(400).json({ error: 'gameId required' });
    const data = await proxy365('game/stats/', { gameId }, `gstats_${gameId}`, 60);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Head-to-head
app.get('/api/h2h', async (req, res) => {
  try {
    const { homeId, awayId } = req.query;
    if (!homeId || !awayId) return res.status(400).json({ error: 'homeId & awayId required' });
    const data = await proxy365('head-to-head/', {
      homeCompetitorId: homeId, awayCompetitorId: awayId
    }, `h2h_${homeId}_${awayId}`, 3600);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Top scorers / assists
app.get('/api/topscorers', async (req, res) => {
  try {
    const { competitionId, statTypeId = 2 } = req.query;
    if (!competitionId) return res.status(400).json({ error: 'competitionId required' });
    const data = await proxy365('stats/topassists/', {
      competitionId, statTypeId
    }, `scorers_${competitionId}_${statTypeId}`, 1800);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Player detail
app.get('/api/player', async (req, res) => {
  try {
    const { playerId } = req.query;
    if (!playerId) return res.status(400).json({ error: 'playerId required' });
    const data = await proxy365('player/', { playerId }, `player_${playerId}`, 3600);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Player season stats
app.get('/api/player/stats', async (req, res) => {
  try {
    const { playerId, competitionId } = req.query;
    if (!playerId) return res.status(400).json({ error: 'playerId required' });
    const params = { playerId };
    if (competitionId) params.competitionId = competitionId;
    const data = await proxy365('player/stats/', params, `pstats_${playerId}_${competitionId||'all'}`, 3600);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Team detail + recent games
app.get('/api/team', async (req, res) => {
  try {
    const { teamId, competitionId } = req.query;
    if (!teamId) return res.status(400).json({ error: 'teamId required' });
    const params = { teamId };
    if (competitionId) params.competitionId = competitionId;
    const data = await proxy365('team/', params, `team_${teamId}`, 3600);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── SEARCH (tries multiple 365scores endpoints) ──────────────────────────────
app.get('/api/search', async (req, res) => {
  const { q } = req.query;
  if (!q || q.trim().length < 2) return res.json({ results: [] });

  const cacheKey = `search_${q.toLowerCase().trim()}`;
  const hit = cache.get(cacheKey);
  if (hit) return res.json(hit);

  // Try several possible endpoints 365scores may expose
  const endpoints = [
    { ep: 'search/',       params: { query: q, langId: 31, appTypeId: 5 } },
    { ep: 'autocomplete/', params: { query: q, langId: 31, appTypeId: 5 } },
    { ep: 'search/',       params: { term:  q, langId: 31, appTypeId: 5 } },
  ];

  let result = { results: [] };
  for (const { ep, params } of endpoints) {
    try {
      const r = await http.get(`https://webws.365scores.com/web/${ep}`, {
        params, headers: h365, timeout: 8000
      });
      const d = r.data;
      // Normalise whatever shape we get back
      const competitors = d.competitors || d.teams || d.Competitors || [];
      const athletes    = d.athletes    || d.players || d.Athletes || [];
      const competitions= d.competitions|| d.Competitions || [];

      result.results = [
        ...competitors.slice(0, 6).map(t => ({
          type: 'team',
          id:   t.id,
          name: t.name,
          imageVersion: t.imageVersion,
          country: t.country?.name || '',
          sportId: t.sportId || 1,
          competitionId: t.competitionId
        })),
        ...athletes.slice(0, 6).map(p => ({
          type: 'player',
          id:   p.id,
          name: p.name,
          imageVersion: p.imageVersion,
          team: p.competitor?.name || '',
          position: p.position?.name || '',
          sportId: p.sportId || 1
        })),
        ...competitions.slice(0, 4).map(c => ({
          type: 'competition',
          id:   c.id,
          name: c.name,
          imageVersion: c.imageVersion,
          country: c.country?.name || '',
          sportId: c.sportId || 1
        }))
      ];

      if (result.results.length > 0) break;
    } catch (_) {}
  }

  cache.set(cacheKey, result, 120);
  res.json(result);
});

// ─── IMAGE PROXY (avoids CORS on some devices) ────────────────────────────────
app.get('/api/img/:type/:id/:version', async (req, res) => {
  const { type, id, version } = req.params;
  const typeMap = { team: 'Teams', player: 'Players', competition: 'Competitions' };
  const folder  = typeMap[type] || 'Teams';
  const url = `https://imagecache.365scores.com/image/upload/f_png,w_96,h_96,c_limit/v5/${folder}/${id}/${version}`;
  try {
    const r = await http.get(url, { responseType: 'arraybuffer', timeout: 6000 });
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(r.data);
  } catch (e) { res.status(404).send(); }
});

// ─── SPORT5 NEWS ──────────────────────────────────────────────────────────────
app.get('/api/news', async (req, res) => {
  const hit = cache.get('sport5');
  if (hit) return res.json(hit);
  try {
    const r = await http.get('https://www.sport5.co.il/', {
      headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, timeout: 10000
    });
    const $ = cheerio.load(r.data);
    const articles = [];

    for (const sel of ['article', '.article-item', '.news-item', '[class*="ArticleItem"]', '[class*="article-card"]', '.item-content']) {
      $(sel).each((i, el) => {
        if (articles.length >= 14) return false;
        const title    = $(el).find('h2,h3,h4,.title,[class*="title"],[class*="Title"]').first().text().trim();
        const rawLink  = $(el).find('a').first().attr('href') || '';
        const img      = $(el).find('img').first().attr('src') || $(el).find('img').first().attr('data-src') || null;
        const category = $(el).find('[class*="category"],[class*="Category"],.cat').first().text().trim();
        if (title && title.length > 10) {
          articles.push({
            title,
            link: rawLink.startsWith('http') ? rawLink : `https://www.sport5.co.il${rawLink}`,
            image: img,
            category
          });
        }
      });
      if (articles.length > 0) break;
    }

    if (!articles.length) {
      $('a').each((_, el) => {
        if (articles.length >= 14) return false;
        const title = $(el).text().trim();
        const href  = $(el).attr('href') || '';
        if (title.length > 25 && (href.includes('/articles/') || href.includes('/news/')))
          articles.push({ title, link: href.startsWith('http') ? href : `https://www.sport5.co.il${href}`, image: null, category: '' });
      });
    }

    const result = { articles, fetchedAt: new Date().toISOString() };
    cache.set('sport5', result, 300);
    res.json(result);
  } catch (e) {
    res.status(500).json({ articles: [], error: e.message });
  }
});

// ─── START ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`\n  🏆 BetStats → http://localhost:${PORT}\n`));
