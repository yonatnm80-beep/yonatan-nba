const express   = require('express');
const axios     = require('axios');
const NodeCache = require('node-cache');
const path      = require('path');

const espnHttp = axios.create({
  timeout: 10000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Origin': 'https://www.espn.com',
    'Referer': 'https://www.espn.com/',
  },
});

const app   = express();
const cache = new NodeCache({ stdTTL: 60 });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── HTTP CLIENTS ─────────────────────────────────────────────────────────────
const cdnHttp = axios.create({
  timeout: 10000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
  },
});


async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit) return hit;
  const val = await fn();
  cache.set(key, val, ttl);
  return val;
}

// ─── SCOREBOARD (any date) ─────────────────────────────────────────────────────
app.get('/api/nba/scoreboard', async (req, res) => {
  const today   = new Date().toISOString().slice(0, 10);
  const date    = req.query.date || today;
  const isToday = date === today;
  const ttl     = isToday ? 30 : 3600;

  try {
    const data = await cached(`scoreboard_${date}`, ttl, async () => {
      if (isToday) {
        const r = await cdnHttp.get('https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json');
        return r.data;
      }
      // Historical: use ESPN scoreboard (stats.nba.com is blocked)
      const dateStr = date.replace(/-/g, '');
      const r = await espnHttp.get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard', {
        params: { dates: dateStr },
      });
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── BOX SCORE ────────────────────────────────────────────────────────────────
app.get('/api/nba/boxscore/:gameId', async (req, res) => {
  const { gameId } = req.params;
  try {
    const data = await cached(`boxscore_${gameId}`, 30, async () => {
      const r = await cdnHttp.get(`https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${gameId}.json`);
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── STANDINGS (ESPN v2 – no stats.nba.com needed) ────────────────────────────
app.get('/api/nba/standings', async (req, res) => {
  try {
    const data = await cached('espn_standings_v2', 1800, async () => {
      const r = await espnHttp.get('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings');
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── STAT LEADERS (ESPN core API) ─────────────────────────────────────────────
// Map our stat keys → ESPN category names
const ESPN_STAT_MAP = {
  PTS:    'pointsPerGame',
  REB:    'reboundsPerGame',
  AST:    'assistsPerGame',
  STL:    'stealsPerGame',
  BLK:    'blocksPerGame',
  FG3M:   '3PointsMadePerGame',
  FG_PCT: 'fieldGoalPercentage',
  FT_PCT: 'FreeThrowPct',
};
const espnCoreHttp = axios.create({ timeout: 10000, headers: { 'Accept': 'application/json' } });

app.get('/api/nba/leaders', async (req, res) => {
  const stat     = req.query.stat || 'PTS';
  const espnCat  = ESPN_STAT_MAP[stat] || 'pointsPerGame';
  const espnYear = 2026;  // 2025-26 season
  try {
    const data = await cached(`espn_leaders_${stat}`, 3600, async () => {
      // 1. Fetch category leaders
      const leadersR = await espnCoreHttp.get(
        `https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/seasons/${espnYear}/types/2/leaders`
      );
      const cat = leadersR.data.categories?.find(c => c.name === espnCat);
      if (!cat) throw new Error('Category not found');

      // 2. Batch-fetch athlete details for top 25
      const leaders = cat.leaders.slice(0, 25);
      const athleteDetails = await Promise.all(
        leaders.map(async (l, rank) => {
          try {
            const ref = l.athlete?.['$ref'] || '';
            const aId = ref.match(/athletes\/(\d+)/)?.[1];
            if (!aId) return null;
            const aR  = await espnCoreHttp.get(ref);
            const a   = aR.data;
            return {
              rank      : rank + 1,
              playerId  : aId,
              name      : a.displayName || '',
              team      : a.team?.displayName || '',
              teamAbbr  : a.team?.abbreviation || '',
              headshot  : a.headshot?.href || '',
              value     : l.displayValue,
            };
          } catch (_) { return null; }
        })
      );
      return athleteDetails.filter(Boolean);
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── BALL DON'T LIE ───────────────────────────────────────────────────────────
const bdlHttp = axios.create({
  timeout: 10000,
  headers: { 'Authorization': '410c7326-5a5d-4389-8f82-864551c260cb', 'Accept': 'application/json' },
});

// Player search
app.get('/api/bdl/players', async (req, res) => {
  const search = (req.query.search || '').trim();
  if (search.length < 2) return res.json({ data: [] });
  try {
    const data = await cached(`bdl_pl_${search}`, 300, async () => {
      const r = await bdlHttp.get('https://api.balldontlie.io/v1/players', {
        params: { search, per_page: 25 },
      });
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Player by ID
app.get('/api/bdl/player/:id', async (req, res) => {
  try {
    const data = await cached(`bdl_player_${req.params.id}`, 3600, async () => {
      const r = await bdlHttp.get(`https://api.balldontlie.io/v1/players/${req.params.id}`);
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Games by date – provides quarter-by-quarter scores
app.get('/api/bdl/games', async (req, res) => {
  const date    = req.query.date || new Date().toISOString().slice(0, 10);
  const isToday = date === new Date().toISOString().slice(0, 10);
  try {
    const data = await cached(`bdl_games_${date}`, isToday ? 60 : 3600, async () => {
      const r = await bdlHttp.get('https://api.balldontlie.io/v1/games', {
        params: { 'dates[]': date, per_page: 25 },
      });
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN SCOREBOARD (broadcast/venue enrichment) ─────────────────────────────
app.get('/api/espn/scoreboard', async (req, res) => {
  const date    = req.query.date || new Date().toISOString().slice(0, 10);
  const dateStr = date.replace(/-/g, '');
  const isToday = date === new Date().toISOString().slice(0, 10);
  try {
    const data = await cached(`espn_sb_${date}`, isToday ? 60 : 3600, async () => {
      const r = await espnHttp.get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard', {
        params: { dates: dateStr },
      });
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN GAME SUMMARY (injuries, odds, broadcasts) ───────────────────────────
app.get('/api/espn/game/:gameId', async (req, res) => {
  try {
    const data = await cached(`espn_game_${req.params.gameId}`, 120, async () => {
      const r = await espnHttp.get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary', {
        params: { event: req.params.gameId },
      });
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN TEAMS (all 30) ───────────────────────────────────────────────────────
app.get('/api/espn/teams', async (req, res) => {
  try {
    const data = await cached('espn_teams', 86400, async () => {
      const r = await espnHttp.get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams');
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN TEAM DETAIL + ROSTER ────────────────────────────────────────────────
app.get('/api/espn/team/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const data = await cached(`espn_team_${id}`, 3600, async () => {
      const [teamR, rosterR] = await Promise.all([
        espnHttp.get(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${id}`),
        espnHttp.get(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${id}/roster`),
      ]);
      return { team: teamR.data.team, roster: rosterR.data };
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── NBA PLAYER INDEX via ESPN rosters (stats.nba.com is blocked) ─────────────
// Returns all rostered players from ESPN team rosters, normalized to same shape
app.get('/api/nba/playerindex', async (req, res) => {
  try {
    const data = await cached('espn_playerindex', 86400, async () => {
      // 1. Get all 30 ESPN team IDs
      const teamsR = await espnHttp.get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams');
      const teams  = teamsR.data.sports?.[0]?.leagues?.[0]?.teams || [];
      // 2. Fetch all rosters in parallel
      const rosters = await Promise.all(
        teams.map(async ({ team: t }) => {
          try {
            const r = await espnHttp.get(
              `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${t.id}/roster`
            );
            return (r.data.athletes || []).map(p => ({
              id       : p.id,
              firstName: (p.firstName || ''),
              lastName : (p.lastName  || ''),
              teamAbbr : t.abbreviation || '',
              teamName : t.name        || '',
              teamCity : t.location    || '',
              pos      : p.position?.abbreviation || '',
              jersey   : p.jersey      || '',
              country  : p.birthPlace?.country || '',
              college  : p.college?.name || '',
              headshot : p.headshot?.href || '',
              pts      : null,
              reb      : null,
              ast      : null,
            }));
          } catch (_) { return []; }
        })
      );
      return rosters.flat();
    });
    res.json({ players: data });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN PLAYER PROFILE (bio via ESPN athlete API) ───────────────────────────
app.get('/api/nba/playerprofile/:espnId', async (req, res) => {
  const { espnId } = req.params;
  try {
    const data = await cached(`espnprofile_${espnId}`, 3600, async () => {
      const r = await espnCoreHttp.get(
        `https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/seasons/2026/athletes/${espnId}`
      );
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN TEAM SCHEDULE (recent games) ────────────────────────────────────────
app.get('/api/espn/team/:id/schedule', async (req, res) => {
  const { id } = req.params;
  try {
    const data = await cached(`espn_schedule_${id}`, 1800, async () => {
      const r = await espnHttp.get(
        `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${id}/schedule`
      );
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ESPN NEWS ────────────────────────────────────────────────────────────────
app.get('/api/espn/news', async (req, res) => {
  try {
    const data = await cached('espn_news', 300, async () => {
      const r = await espnHttp.get('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news');
      return r.data;
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── SSE LIVE ─────────────────────────────────────────────────────────────────
const sseClients = new Set();

app.get('/api/events', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

setInterval(async () => {
  if (!sseClients.size) return;
  try {
    cache.del('scoreboard_' + new Date().toISOString().slice(0, 10));
    const r = await cdnHttp.get('https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json');
    const msg = `data: ${JSON.stringify({ type: 'scoreboard', data: r.data, ts: Date.now() })}\n\n`;
    sseClients.forEach(c => { try { c.write(msg); } catch (_) {} });
  } catch (_) {}
}, 30_000);

// ─── START ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`\n  🏀 NBA Stats → http://localhost:${PORT}\n`));
