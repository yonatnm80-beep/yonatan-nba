const express = require('express');
const axios   = require('axios');
const cheerio = require('cheerio');
const NodeCache = require('node-cache');
const path    = require('path');

const app   = express();
const cache = new NodeCache({ stdTTL: 180 });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── HTTP clients ─────────────────────────────────────────────────────────────
const http = axios.create({
  timeout: 12000,
  headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' }
});

// Headers required by 365scores
const h365 = {
  'Referer':         'https://www.365scores.com/he/',
  'Origin':          'https://www.365scores.com',
  'Accept':          'application/json, text/plain, */*',
  'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8'
};

function pad(n)  { return String(n).padStart(2,'0'); }
function today() { const d=new Date(); return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`; }

async function fetch365(ep, params, key, ttl=180) {
  const hit = cache.get(key);
  if (hit) return hit;
  const r = await http.get(`https://webws.365scores.com/web/${ep}`, { params:{ appTypeId:5, langId:31, ...params }, headers:h365 });
  cache.set(key, r.data, ttl);
  return r.data;
}

async function fetchESPN(path, key, ttl=600) {
  const hit = cache.get(key);
  if (hit) return hit;
  const r = await http.get(`https://site.api.espn.com${path}`);
  cache.set(key, r.data, ttl);
  return r.data;
}

// ─── SSE real-time push ───────────────────────────────────────────────────────
const sseClients = new Set();

app.get('/api/events', (req, res) => {
  res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-cache', 'Connection':'keep-alive', 'X-Accel-Buffering':'no' });
  res.write(`data: ${JSON.stringify({type:'connected'})}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

function broadcast(payload) {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  sseClients.forEach(r => { try { r.write(msg); } catch(_) {} });
}

// Auto-push live updates every 30s
setInterval(async () => {
  if (!sseClients.size) return;
  try {
    const d = today();
    cache.del(`games_${d}_live`);
    const data = await fetch365('games/', {
      startDate:d, endDate:d, timezoneName:'Asia/Jerusalem', userCountryId:6
    }, `games_${d}_live`, 28);
    broadcast({ type:'allGames', games: data.games||[], ts: Date.now() });
  } catch(_) {}
}, 30_000);

// ─── 365SCORES: GAMES (the one thing that definitely works) ──────────────────
app.get('/api/games', async (req, res) => {
  try {
    const date = req.query.date || today();
    const data = await fetch365('games/', {
      startDate:date, endDate:date, timezoneName:'Asia/Jerusalem', userCountryId:6
    }, `games_${date}`, 55);
    res.json(data);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── 365SCORES: GAME DETAIL (events, stages, members) ────────────────────────
app.get('/api/game', async (req, res) => {
  try {
    const { gameId } = req.query;
    if (!gameId) return res.status(400).json({ error:'gameId required' });
    const data = await fetch365('game/', { gameId }, `game_${gameId}`, 45);
    res.json(data);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── 365SCORES: SEARCH ───────────────────────────────────────────────────────
app.get('/api/search', async (req, res) => {
  const { q } = req.query;
  if (!q || q.trim().length < 2) return res.json({ results:[] });

  const key = `search_${q.toLowerCase().trim()}`;
  const hit = cache.get(key);
  if (hit) return res.json(hit);

  try {
    const r = await http.get('https://webws.365scores.com/web/search/', {
      params: { appTypeId:5, langId:31, query:q },
      headers: h365,
      timeout: 8000
    });
    const d = r.data;
    const results = [
      ...(d.competitors||[]).slice(0,6).map(t=>({ type:'team', id:t.id, name:t.name, imageVersion:t.imageVersion, country:t.country?.name||'', sportId:t.sportId||1 })),
      ...(d.athletes||[]).slice(0,6).map(p=>({ type:'player', id:p.id, name:p.name, imageVersion:p.imageVersion, team:p.competitor?.name||'', position:p.position?.name||'', sportId:p.sportId||1 })),
      ...(d.competitions||[]).slice(0,4).map(c=>({ type:'competition', id:c.id, name:c.name, imageVersion:c.imageVersion, country:c.country?.name||'', sportId:c.sportId||1 }))
    ];
    const result = { results };
    cache.set(key, result, 120);
    res.json(result);
  } catch(e) { res.status(500).json({ results:[], error: e.message }); }
});

// ─── ESPN: STANDINGS (works for all major leagues) ───────────────────────────
// league format: "soccer/eng.1"  or "basketball/nba"  etc.
app.get('/api/standings', async (req, res) => {
  const { league } = req.query;
  if (!league) return res.status(400).json({ error:'league required' });
  try {
    const data = await fetchESPN(`/apis/v2/sports/${league}/standings`, `st_${league}`, 900);
    res.json(data);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN: TOP SCORERS / LEADERS ─────────────────────────────────────────────
app.get('/api/leaders', async (req, res) => {
  const { league } = req.query;
  if (!league) return res.status(400).json({ error:'league required' });
  try {
    // ESPN leaders endpoint
    const data = await fetchESPN(`/apis/site/v2/sports/${league}/statistics/leaders`, `leaders_${league}`, 1800);
    res.json(data);
  } catch(e) {
    // Fallback: parse top scorers from standings stats
    try {
      const st = await fetchESPN(`/apis/v2/sports/${league}/standings`, `st_${league}`, 900);
      res.json({ fallback: true, standings: st });
    } catch(e2) { res.status(500).json({ error: e2.message }); }
  }
});

// ─── ESPN: TEAM DETAILS ───────────────────────────────────────────────────────
app.get('/api/team', async (req, res) => {
  const { league, teamId } = req.query;
  if (!league || !teamId) return res.status(400).json({ error:'league and teamId required' });
  try {
    const data = await fetchESPN(`/apis/site/v2/sports/${league}/teams/${teamId}`, `team_${league}_${teamId}`, 3600);
    res.json(data);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── 365SCORES: PLAYER DETAIL ────────────────────────────────────────────────
app.get('/api/player', async (req, res) => {
  try {
    const { playerId } = req.query;
    if (!playerId) return res.status(400).json({ error:'playerId required' });
    const data = await fetch365('player/', { playerId }, `player_${playerId}`, 3600);
    res.json(data);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── IMAGE PROXY (365scores CDN – avoids CORS on some clients) ───────────────
app.get('/api/img/:type/:id/:version', async (req, res) => {
  const { type, id, version } = req.params;
  const folder = { team:'Teams', player:'Players', competition:'Competitions' }[type] || 'Teams';
  const url = `https://imagecache.365scores.com/image/upload/f_png,w_96,h_96,c_limit/v5/${folder}/${id}/${version}`;
  try {
    const r = await http.get(url, { responseType:'arraybuffer', timeout:6000 });
    res.set('Content-Type','image/png').set('Cache-Control','public,max-age=86400').send(r.data);
  } catch(_) { res.status(404).send(); }
});

// ─── SPORT5 NEWS ──────────────────────────────────────────────────────────────
app.get('/api/news', async (req, res) => {
  const hit = cache.get('sport5');
  if (hit) return res.json(hit);
  try {
    const r = await http.get('https://www.sport5.co.il/', {
      headers:{ Accept:'text/html,application/xhtml+xml,*/*;q=0.8' }, timeout:10000
    });
    const $ = cheerio.load(r.data);
    const articles = [];
    const selectors = ['article','.article-item','.news-item','[class*="ArticleItem"]','[class*="article-card"]','.item-content'];
    for (const sel of selectors) {
      $(sel).each((i,el) => {
        if (articles.length >= 14) return false;
        const title   = $(el).find('h2,h3,h4,.title,[class*="title"],[class*="Title"]').first().text().trim();
        const rawLink = $(el).find('a').first().attr('href') || '';
        const img     = $(el).find('img').first().attr('src') || $(el).find('img').first().attr('data-src') || null;
        const cat     = $(el).find('[class*="category"],[class*="Category"],.cat').first().text().trim();
        if (title && title.length > 10)
          articles.push({ title, link: rawLink.startsWith('http')?rawLink:`https://www.sport5.co.il${rawLink}`, image:img, category:cat });
      });
      if (articles.length > 0) break;
    }
    if (!articles.length) {
      $('a').each((_,el) => {
        if (articles.length >= 14) return false;
        const title = $(el).text().trim(), href=$(el).attr('href')||'';
        if (title.length>25 && (href.includes('/articles/')||href.includes('/news/')))
          articles.push({ title, link:href.startsWith('http')?href:`https://www.sport5.co.il${href}`, image:null, category:'' });
      });
    }
    const result = { articles, fetchedAt: new Date().toISOString() };
    cache.set('sport5', result, 300);
    res.json(result);
  } catch(e) { res.status(500).json({ articles:[], error:e.message }); }
});

// ─── START ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`\n  🏆 BetStats → http://localhost:${PORT}\n`));
