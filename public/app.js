/* ═══════════════════════════════════════════════════════════════════════════
   HoopStats – NBA Frontend
   Data sources (all via local proxy):
     • NBA CDN          – live scoreboard, box scores
     • ESPN API         – standings, stat leaders, teams, rosters, news, schedule
     • ESPN Core API    – player profiles, season leaders
     • Ball Don't Lie   – quarter-by-quarter scores
═══════════════════════════════════════════════════════════════════════════ */
'use strict';

// ─── STATE ────────────────────────────────────────────────────────────────────
const S = {
  date         : new Date().toISOString().slice(0, 10),
  activeTab    : 'scoreboard',
  leaderStat   : 'PTS',
  confView     : 'East',
  standingsData: null,
  espnByTri    : {},   // homeTri → { broadcast, venue, espnId }
  bdlByTri     : {},   // homeTri → bdl game object (quarter scores)
  sseSource    : null,
};

// ─── HELPERS ──────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

function spinner() {
  return '<div class="spinner-wrap"><div class="spinner"></div></div>';
}
function empty(icon, msg) {
  return `<div class="empty-state"><div class="icon">${icon}</div><p>${msg}</p></div>`;
}
function fmtDate(iso) {
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}
function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
function toast(msg, dur = 3000) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), dur);
}
function showModal(html) {
  $('modal-body').innerHTML = html;
  $('modal').classList.remove('hidden');
}
function closeModal() {
  $('modal').classList.add('hidden');
  $('modal-body').innerHTML = '';
}
async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// NBA team logo from CDN (no registration needed)
function logoUrl(tricode) {
  return `https://cdn.nba.com/logos/nba/${triToId(tricode)}/global/L/logo.svg`;
}
function playerImg(personId) {
  return `https://cdn.nba.com/headshots/nba/latest/1040x760/${personId}.png`;
}

// Tricode → ESPN-style team ID map (used only for logos)
const TRI_ID = {
  ATL:1610612737,BOS:1610612738,CLE:1610612739,NOP:1610612740,CHI:1610612741,
  DAL:1610612742,DEN:1610612743,GSW:1610612744,HOU:1610612745,IND:1610612754,
  LAC:1610612746,LAL:1610612747,MIA:1610612748,MIL:1610612749,MIN:1610612750,
  BKN:1610612751,NYK:1610612752,ORL:1610612753,PHI:1610612755,PHX:1610612756,
  POR:1610612757,SAC:1610612758,SAS:1610612759,OKC:1610612760,TOR:1610612761,
  UTA:1610612762,MEM:1610612763,WAS:1610612764,DET:1610612765,CHA:1610612766,
};
function triToId(tri) { return TRI_ID[tri] || ''; }

// ─── TABS ─────────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(s => s.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.add('active');
    S.activeTab = btn.dataset.tab;
    if (btn.dataset.tab === 'standings' && !S.standingsData) loadStandings();
    if (btn.dataset.tab === 'leaders')   loadLeaders(S.leaderStat);
    if (btn.dataset.tab === 'teams')     loadTeams();
    if (btn.dataset.tab === 'news')      loadNews();
    if (btn.dataset.tab === 'players')   initPlayers();
  });
});

// ─── SCOREBOARD ───────────────────────────────────────────────────────────────
$('btn-prev').addEventListener('click',    () => { S.date = addDays(S.date, -1); loadScoreboard(); });
$('btn-next').addEventListener('click',    () => { S.date = addDays(S.date,  1); loadScoreboard(); });
$('btn-today').addEventListener('click',   () => { S.date = new Date().toISOString().slice(0, 10); loadScoreboard(); });
$('btn-refresh').addEventListener('click', () => loadScoreboard());

async function loadScoreboard() {
  $('date-label').textContent = fmtDate(S.date);
  const container = $('scoreboard-container');
  container.innerHTML = spinner();
  try {
    // Fetch NBA CDN (scores), ESPN (broadcasts) and BDL (quarter scores) in parallel
    const [nbaData, espnData, bdlData] = await Promise.allSettled([
      api(`/api/nba/scoreboard?date=${S.date}`),
      api(`/api/espn/scoreboard?date=${S.date}`),
      api(`/api/bdl/games?date=${S.date}`),
    ]);

    // Build ESPN enrichment map keyed by home team abbreviation
    S.espnByTri = {};
    if (espnData.status === 'fulfilled') {
      (espnData.value.events || []).forEach(ev => {
        const comp = ev.competitions?.[0];
        if (!comp) return;
        const homeComp = comp.competitors?.find(c => c.homeAway === 'home');
        const homeTri  = homeComp?.team?.abbreviation || '';
        const broadcast = comp.broadcasts?.[0]?.names?.[0] || '';
        const venue     = comp.venue?.fullName || '';
        const espnId    = ev.id || '';
        if (homeTri) S.espnByTri[homeTri] = { broadcast, venue, espnId };
      });
    }

    // Build BDL quarter-scores map keyed by home team abbreviation
    S.bdlByTri = {};
    if (bdlData.status === 'fulfilled') {
      (bdlData.value.data || []).forEach(g => {
        const tri = g.home_team?.abbreviation || '';
        if (tri) S.bdlByTri[tri] = g;
      });
    }

    const games = nbaData.status === 'fulfilled' ? extractGames(nbaData.value) : [];
    renderScoreboard(games, container);
    $('update-label').textContent = 'Updated ' + new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    container.innerHTML = empty('🏀', `Could not load games: ${e.message}`);
  }
}

function extractGames(data) {
  // NBA CDN format: data.scoreboard.games
  if (data.scoreboard?.games) return data.scoreboard.games;
  // ESPN scoreboard format (historical): data.events[]
  if (data.events) {
    return data.events.map(ev => {
      const comp     = ev.competitions?.[0] || {};
      const homeComp = comp.competitors?.find(c => c.homeAway === 'home') || {};
      const awayComp = comp.competitors?.find(c => c.homeAway === 'away') || {};
      const st       = comp.status?.type || {};
      const gameStatus = st.completed ? 3 : (st.name?.includes('IN_PROGRESS') ? 2 : 1);
      return {
        gameId        : ev.id,
        gameStatus,
        gameStatusText: st.shortDetail || st.description || '',
        gameEt        : ev.date ? new Date(ev.date).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '',
        arenaName     : comp.venue?.fullName || '',
        homeTeam: {
          teamTricode: homeComp.team?.abbreviation || '',
          score      : homeComp.score != null ? +homeComp.score : '',
          wins: null, losses: null,
        },
        awayTeam: {
          teamTricode: awayComp.team?.abbreviation || '',
          score      : awayComp.score != null ? +awayComp.score : '',
          wins: null, losses: null,
        },
      };
    });
  }
  return data.games || [];
}

function renderScoreboard(games, container) {
  if (!games.length) {
    container.innerHTML = empty('📅', 'No games scheduled for this date.');
    $('live-ind').classList.add('hidden');
    return;
  }

  let hasLive = false;
  container.innerHTML = '';

  games.forEach(g => {
    const gameId   = g.gameId || g.gameID;
    const status   = g.gameStatus || 1;  // 1=pre, 2=live, 3=final
    const statusTxt = g.gameStatusText || '';
    const home     = g.homeTeam || {};
    const away     = g.awayTeam || {};
    const hScore   = home.score ?? '';
    const aScore   = away.score ?? '';
    const hTri     = home.teamTricode || home.teamAbbreviation || '';
    const aTri     = away.teamTricode || away.teamAbbreviation || '';
    const hRec     = home.wins != null ? `${home.wins}-${home.losses}` : '';
    const aRec     = away.wins != null ? `${away.wins}-${away.losses}` : '';
    const isLive   = status === 2;
    const isFinal  = status === 3;
    if (isLive) hasLive = true;

    const hWin = isFinal && hScore > aScore;
    const aWin = isFinal && aScore > hScore;

    const statusHtml = isLive
      ? `<span class="game-status gs-live">● ${statusTxt || 'LIVE'}</span>`
      : isFinal
        ? `<span class="game-status gs-final">FINAL</span>`
        : `<span class="game-status gs-pre">${statusTxt || 'Scheduled'}</span>`;

    const hLogoUrl = logoUrl(hTri);
    const aLogoUrl = logoUrl(aTri);

    // ESPN enrichment for this game (matched by home tricode)
    const espn      = S.espnByTri[hTri] || {};
    const broadcast = espn.broadcast || '';
    const venue     = espn.venue     || g.arenaName || '';
    const espnId    = espn.espnId    || '';

    const card = document.createElement('div');
    card.className = `game-card${isLive ? ' is-live' : ''}`;
    card.innerHTML = `
      <div class="game-header">
        ${statusHtml}
        <span class="game-time">${g.gameEt || g.gameDateTimeEst || ''}</span>
      </div>
      <div class="team-row">
        <div class="team-info">
          <img class="team-logo" src="${aLogoUrl}" alt="${aTri}" onerror="this.style.display='none'">
          <div>
            <div class="team-tri">${aTri}</div>
            ${aRec ? `<div class="team-rec">${aRec}</div>` : ''}
          </div>
        </div>
        <span class="team-score${aWin ? ' winning' : ''}">${aScore !== '' ? aScore : '–'}</span>
      </div>
      <div class="team-row">
        <div class="team-info">
          <img class="team-logo" src="${hLogoUrl}" alt="${hTri}" onerror="this.style.display='none'">
          <div>
            <div class="team-tri">${hTri}</div>
            ${hRec ? `<div class="team-rec">${hRec}</div>` : ''}
          </div>
        </div>
        <span class="team-score${hWin ? ' winning' : ''}">${hScore !== '' ? hScore : '–'}</span>
      </div>
      <div class="game-footer">
        <span>${venue}</span>
        ${broadcast ? `<span class="broadcast-badge">📺 ${broadcast}</span>` : ''}
      </div>
    `;
    const bdlGame = S.bdlByTri[hTri] || null;
    card.addEventListener('click', () => openBoxScore(gameId, hTri, aTri, hScore, aScore, statusTxt, espnId, bdlGame));
    container.appendChild(card);
  });

  $('live-ind').classList.toggle('hidden', !hasLive);
}

// ─── BOX SCORE MODAL ──────────────────────────────────────────────────────────
let boxActiveTeam = 'home';

async function openBoxScore(gameId, hTri, aTri, hScore, aScore, statusTxt, espnId = '', bdlGame = null) {
  showModal(spinner());
  try {
    const [boxData, espnData] = await Promise.allSettled([
      api(`/api/nba/boxscore/${gameId}`),
      espnId ? api(`/api/espn/game/${espnId}`) : Promise.resolve(null),
    ]);

    const box  = boxData.status === 'fulfilled' ? (boxData.value.game || boxData.value) : {};
    const home = box.homeTeam || {};
    const away = box.awayTeam || {};
    const espn = espnData.status === 'fulfilled' ? espnData.value : null;

    boxActiveTeam = 'home';
    renderBoxModal(home, away, hTri, aTri, hScore, aScore, statusTxt, espn, bdlGame);
  } catch (e) {
    showModal(empty('🏀', `Box score not available: ${e.message}`));
  }
}

function renderBoxModal(home, away, hTri, aTri, hScore, aScore, statusTxt, espn, bdlGame) {
  const hLogoUrl = logoUrl(hTri);
  const aLogoUrl = logoUrl(aTri);
  const hName = home.teamName || home.teamCity || hTri;
  const aName = away.teamName || away.teamCity || aTri;

  // Build injury section from ESPN
  const injHtml = buildInjurySection(espn);

  // Build quarter scores table from BDL
  const qHtml = buildQuarterTable(bdlGame, aTri, hTri);

  const html = `
    <div class="game-summary">
      <div class="summary-team">
        <img class="summary-logo" src="${aLogoUrl}" alt="${aTri}" onerror="this.style.display='none'">
        <div class="summary-name">${aName}</div>
      </div>
      <div class="summary-center">
        <div class="summary-score">${aScore} – ${hScore}</div>
        <div class="summary-meta">${statusTxt}</div>
      </div>
      <div class="summary-team">
        <img class="summary-logo" src="${hLogoUrl}" alt="${hTri}" onerror="this.style.display='none'">
        <div class="summary-name">${hName}</div>
      </div>
    </div>
    ${qHtml}
    ${injHtml}
    <div class="box-tabs" style="margin-top:16px">
      <button class="box-tab active" id="tab-away-btn" onclick="switchBoxTab('away')">${aTri}</button>
      <button class="box-tab"        id="tab-home-btn" onclick="switchBoxTab('home')">${hTri}</button>
    </div>
    <div id="box-table-wrap">${buildBoxTable(away)}</div>
  `;

  showModal(html);
  $('modal-body')._home = home;
  $('modal-body')._away = away;
  $('modal-body')._hTri = hTri;
  $('modal-body')._aTri = aTri;
}

function buildQuarterTable(bdlGame, aTri, hTri) {
  if (!bdlGame) return '';
  // BDL v1 structure: period scores are in periods[] array or direct fields
  // Try both formats
  const awayPeriods = bdlGame.scores?.away_team_quarters
    || (bdlGame.away_team_quarters ? [bdlGame.away_team_quarters[0], bdlGame.away_team_quarters[1], bdlGame.away_team_quarters[2], bdlGame.away_team_quarters[3]] : null);
  const homePeriods = bdlGame.scores?.home_team_quarters
    || (bdlGame.home_team_quarters ? [bdlGame.home_team_quarters[0], bdlGame.home_team_quarters[1], bdlGame.home_team_quarters[2], bdlGame.home_team_quarters[3]] : null);

  // BDL v1 actual format: periods is an array of {period, away_score, home_score}
  const periods = bdlGame.periods || [];

  let rows = '';
  let aTotal = 0, hTotal = 0;

  if (periods.length) {
    const labels = ['Q1','Q2','Q3','Q4','OT1','OT2'];
    const periodCols = periods.map((p, i) => {
      const label = labels[i] || `OT${i-3}`;
      const a = p.away_score ?? 0;
      const h = p.home_score ?? 0;
      aTotal += a;
      hTotal += h;
      const aWin = a > h ? ' class="winning-q"' : '';
      const hWin = h > a ? ' class="winning-q"' : '';
      return { label, a, h, aWin, hWin };
    });

    const headerCells = periodCols.map(c => `<th>${c.label}</th>`).join('') + '<th class="total-col">T</th>';
    const awayRow = periodCols.map(c => `<td${c.aWin}>${c.a}</td>`).join('') + `<td class="total-col">${aTotal}</td>`;
    const homeRow = periodCols.map(c => `<td${c.hWin}>${c.h}</td>`).join('') + `<td class="total-col">${hTotal}</td>`;

    rows = `
      <thead><tr><th>Team</th>${headerCells}</tr></thead>
      <tbody>
        <tr><td class="qt-team">${aTri}</td>${awayRow}</tr>
        <tr><td class="qt-team">${hTri}</td>${homeRow}</tr>
      </tbody>`;
  } else if (awayPeriods && homePeriods) {
    const labels = ['Q1','Q2','Q3','Q4'];
    awayPeriods.forEach(v => aTotal += (v || 0));
    homePeriods.forEach(v => hTotal += (v || 0));
    const headerCells = labels.map(l => `<th>${l}</th>`).join('') + '<th class="total-col">T</th>';
    const awayRow = awayPeriods.map((v, i) => {
      const win = v > homePeriods[i] ? ' class="winning-q"' : '';
      return `<td${win}>${v ?? 0}</td>`;
    }).join('') + `<td class="total-col">${aTotal}</td>`;
    const homeRow = homePeriods.map((v, i) => {
      const win = v > awayPeriods[i] ? ' class="winning-q"' : '';
      return `<td${win}>${v ?? 0}</td>`;
    }).join('') + `<td class="total-col">${hTotal}</td>`;
    rows = `
      <thead><tr><th>Team</th>${headerCells}</tr></thead>
      <tbody>
        <tr><td class="qt-team">${aTri}</td>${awayRow}</tr>
        <tr><td class="qt-team">${hTri}</td>${homeRow}</tr>
      </tbody>`;
  } else {
    return '';
  }

  return `<div class="quarter-wrap"><table class="quarter-table">${rows}</table></div>`;
}

function buildInjurySection(espn) {
  if (!espn?.injuries?.length) return '';
  const teams = espn.injuries.filter(t => t.injuries?.length);
  if (!teams.length) return '';

  const injClass = s => {
    const st = (s || '').toLowerCase();
    if (st.includes('out'))        return 'inj-out';
    if (st.includes('day-to-day')) return 'inj-dtd';
    if (st.includes('probable'))   return 'inj-prob';
    return 'inj-dtd';
  };

  return `<div class="injury-section">
    <h4>🤕 Injury Report</h4>
    <div class="injury-cols">
      ${teams.slice(0, 2).map(t => `
        <div>
          <div class="injury-team-name">${t.team?.displayName || ''}</div>
          ${t.injuries.map(inj => `
            <div class="injury-player">
              <span>${inj.athlete?.displayName || ''}</span>
              <span class="injury-tag ${injClass(inj.status)}">${inj.status || ''}</span>
            </div>`).join('')}
        </div>`).join('')}
    </div>
  </div>`;
}

window.switchBoxTab = function(team) {
  const mb = $('modal-body');
  boxActiveTeam = team;
  document.querySelectorAll('.box-tab').forEach(b => b.classList.remove('active'));
  $(`tab-${team}-btn`).classList.add('active');
  const data = team === 'home' ? mb._home : mb._away;
  $('box-table-wrap').innerHTML = buildBoxTable(data);
};

function buildBoxTable(team) {
  const players = team.players || [];
  if (!players.length) return '<p style="color:var(--muted);padding:16px">No player data available.</p>';

  const rows = players.map(p => {
    const s   = p.statistics || {};
    const pts = s.points ?? '–';
    const reb = s.reboundsTotal ?? '–';
    const ast = s.assists ?? '–';
    const stl = s.steals ?? '–';
    const blk = s.blocks ?? '–';
    const min = s.minutesCalculated ? s.minutesCalculated.replace('PT','').replace('M','') + '' : (s.minutes || '–');
    const fgm = s.fieldGoalsMade ?? '–';
    const fga = s.fieldGoalsAttempted ?? '–';
    const tp  = s.threePointersMade ?? '–';
    const tpa = s.threePointersAttempted ?? '–';
    const name = (p.nameI || `${p.firstName?.[0]||''}. ${p.familyName||p.lastName||''}`).trim();
    const ptsHi = typeof pts === 'number' && pts >= 20 ? ' pts-hi' : '';
    return `<tr>
      <td>${name}</td>
      <td>${min}</td>
      <td class="${ptsHi}">${pts}</td>
      <td>${reb}</td>
      <td>${ast}</td>
      <td>${stl}</td>
      <td>${blk}</td>
      <td>${fgm}/${fga}</td>
      <td>${tp}/${tpa}</td>
    </tr>`;
  }).join('');

  return `<table class="box-table">
    <thead><tr>
      <th>Player</th><th>MIN</th><th>PTS</th><th>REB</th>
      <th>AST</th><th>STL</th><th>BLK</th><th>FG</th><th>3P</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

// ─── STANDINGS ────────────────────────────────────────────────────────────────
async function loadStandings() {
  const container = $('standings-container');
  container.innerHTML = spinner();
  try {
    const data = await api('/api/nba/standings');
    S.standingsData = data;
    showConf(S.confView);
  } catch (e) {
    container.innerHTML = empty('🏆', `Could not load standings: ${e.message}`);
  }
}

window.showConf = function(conf) {
  S.confView = conf;
  document.querySelectorAll('.conf-btn').forEach(b => b.classList.toggle('active', b.textContent.includes(conf)));
  if (!S.standingsData) return;

  const container = $('standings-container');
  // ESPN v2 format: data.children = [{name:'Eastern Conference', standings:{entries:[...]}}]
  const confName = conf === 'East' ? 'Eastern Conference' : 'Western Conference';
  const confData = S.standingsData.children?.find(c => c.name === confName);
  const entries  = confData?.standings?.entries || [];
  if (!entries.length) { container.innerHTML = empty('🏆', 'No standings data.'); return; }

  const getStat = (entry, name) => {
    const s = entry.stats?.find(x => x.name === name || x.abbreviation === name);
    return s ? (s.displayValue || s.value) : '–';
  };

  // Sort by wins desc (ESPN already sorts, but ensure it)
  container.innerHTML = `
    <table class="standings-table">
      <thead><tr>
        <th>#</th><th>Team</th><th>W</th><th>L</th>
        <th>PCT</th><th>GB</th><th>HOME</th><th>ROAD</th><th>L10</th><th>STRK</th>
      </tr></thead>
      <tbody>
        ${entries.map((e, i) => {
          const t    = e.team || {};
          const tri  = t.abbreviation || '';
          const name = t.shortDisplayName || t.name || '';
          const w    = getStat(e, 'wins');
          const l    = getStat(e, 'losses');
          const pct  = getStat(e, 'winPercent');
          const gb   = getStat(e, 'gamesBehind');
          const home = getStat(e, 'Home');
          const road = getStat(e, 'Road');
          const l10  = getStat(e, 'Last Ten Games');
          const strk = getStat(e, 'streak');
          const playoffSep = i === 5 ? ' class="playoff-sep"' : '';
          return `<tr${playoffSep}>
            <td class="rank-cell">${i + 1}</td>
            <td class="team-name-cell">${tri} ${name}</td>
            <td>${w}</td><td>${l}</td>
            <td class="pct-cell">${pct}</td>
            <td>${gb}</td><td>${home}</td><td>${road}</td><td>${l10}</td><td>${strk}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;
};

// ─── LEADERS ──────────────────────────────────────────────────────────────────
window.setLeaderStat = function(btn, stat) {
  document.querySelectorAll('.stat-pill').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  loadLeaders(stat);
};

async function loadLeaders(stat) {
  S.leaderStat = stat;
  const container = $('leaders-container');
  container.innerHTML = spinner();
  try {
    const data = await api(`/api/nba/leaders?stat=${stat}`);
    renderLeaders(data, container);
  } catch (e) {
    container.innerHTML = empty('🔥', `Could not load leaders: ${e.message}`);
  }
}

function renderLeaders(leaders, container) {
  // ESPN format: array of {rank, name, team, teamAbbr, headshot, value}
  if (!Array.isArray(leaders) || !leaders.length) {
    container.innerHTML = empty('🔥', 'No leaders data.');
    return;
  }
  const fallback = `data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 40 40%22><circle cx=%2220%22 cy=%2214%22 r=%228%22 fill=%22%23444%22/><ellipse cx=%2220%22 cy=%2230%22 rx=%2212%22 ry=%226%22 fill=%22%23444%22/></svg>`;
  container.innerHTML = '<div class="leaders-list">' +
    leaders.map(p => {
      const img = p.headshot || fallback;
      return `<div class="leader-row">
        <span class="leader-rank${p.rank <= 3 ? ' top' : ''}">${p.rank}</span>
        <img class="leader-img" src="${img}" alt="${p.name}" onerror="this.src='${fallback}'">
        <div>
          <div class="leader-name">${p.name}</div>
          <div class="leader-team">${p.teamAbbr || p.team || ''}</div>
        </div>
        <span class="leader-val">${p.value}</span>
      </div>`;
    }).join('') +
  '</div>';
}

// ─── TEAMS TAB ────────────────────────────────────────────────────────────────
async function loadTeams() {
  const container = $('teams-container');
  if (container.dataset.loaded) return;
  container.innerHTML = spinner();
  try {
    const data  = await api('/api/espn/teams');
    const teams = data.sports?.[0]?.leagues?.[0]?.teams || [];
    container.innerHTML = '';
    teams.forEach(({ team: t }) => {
      const logo   = t.logos?.[0]?.href || '';
      const color  = t.color ? '#' + t.color : 'var(--accent)';
      const record = t.record?.items?.[0]?.summary || '';
      const card   = document.createElement('div');
      card.className = 'team-card';
      card.style.borderTopColor = color;
      card.innerHTML = `
        ${logo ? `<img src="${logo}" alt="${t.displayName}" onerror="this.style.display='none'">` : ''}
        <div class="team-card-name">${t.displayName}</div>
        ${record ? `<div class="team-card-record">${record}</div>` : ''}
      `;
      card.addEventListener('click', () => openTeamModal(t.id, t.displayName, t.abbreviation || ''));
      container.appendChild(card);
    });
    container.dataset.loaded = '1';
  } catch (e) {
    container.innerHTML = empty('🏟️', `Could not load teams: ${e.message}`);
  }
}

async function openTeamModal(teamId, teamName, tricode = '') {
  showModal(spinner());
  try {
    const [espnData, scheduleData] = await Promise.allSettled([
      api(`/api/espn/team/${teamId}`),
      api(`/api/espn/team/${teamId}/schedule`),
    ]);

    const data    = espnData.status === 'fulfilled' ? espnData.value : {};
    const team    = data.team   || {};
    const roster  = data.roster || {};
    const logo    = team.logos?.[0]?.href || '';
    const venue   = team.franchise?.venue?.fullName || '';
    const record  = team.record?.items?.[0]?.summary || '';
    const players = roster.athletes || [];
    const fallbackSvg = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 52 52'><circle cx='26' cy='18' r='10' fill='%23444'/><ellipse cx='26' cy='40' rx='15' ry='9' fill='%23444'/></svg>`;

    const schedEvents = scheduleData.status === 'fulfilled' ? (scheduleData.value.events || []) : [];
    const gamelogHtml = buildTeamGamelog(schedEvents, tricode);

    showModal(`
      <div class="team-modal-header">
        ${logo ? `<img class="team-modal-logo" src="${logo}" alt="${teamName}">` : ''}
        <div class="team-modal-info">
          <h2>${team.displayName || teamName}</h2>
          <p>${[team.location, venue].filter(Boolean).join(' · ')}</p>
          ${record ? `<div class="team-modal-record">${record}</div>` : ''}
        </div>
      </div>
      ${gamelogHtml}
      <div class="roster-section">
        <h4>Roster (${players.length})</h4>
        <div class="roster-grid">
          ${players.map(p => {
            const headshot = p.headshot?.href || fallbackSvg;
            const pos  = p.position?.abbreviation || '';
            const ht   = p.displayHeight || '';
            const wt   = p.displayWeight ? p.displayWeight + ' lbs' : '';
            const exp  = p.experience?.years != null ? (p.experience.years === 0 ? 'Rookie' : `Yr ${p.experience.years}`) : '';
            return `<div class="roster-card">
              <img src="${headshot}" alt="${p.displayName}" onerror="this.src='${fallbackSvg}'">
              <div class="roster-name">${p.displayName}</div>
              <div class="roster-pos">${pos}</div>
              <div class="roster-meta">${[ht, wt].filter(Boolean).join(' · ')}</div>
              ${p.jersey ? `<span class="roster-jersey">#${p.jersey}</span>` : ''}
              ${exp ? `<div class="roster-meta" style="margin-top:3px">${exp}</div>` : ''}
            </div>`;
          }).join('')}
        </div>
      </div>
    `);
  } catch (e) {
    showModal(empty('🏟️', `Could not load team: ${e.message}`));
  }
}

function buildTeamGamelog(events, tricode) {
  // Filter to completed games only, take last 10
  const finished = (events || [])
    .filter(ev => ev.competitions?.[0]?.status?.type?.completed)
    .slice(-10).reverse();
  if (!finished.length) return '';

  const rows = finished.map(ev => {
    const comp = ev.competitions?.[0] || {};
    const teamComp = comp.competitors?.find(c => c.team?.abbreviation === tricode);
    const oppComp  = comp.competitors?.find(c => c.team?.abbreviation !== tricode);
    if (!teamComp || !oppComp) return '';
    const dateRaw = ev.date ? ev.date.slice(0, 10) : '';
    const oppTri  = oppComp.team?.abbreviation || '';
    const isHome  = teamComp.homeAway === 'home';
    const matchup = `${isHome ? 'vs' : '@'} ${oppTri}`;
    const pts     = parseInt(teamComp.score?.value ?? teamComp.score, 10);
    const opp     = parseInt(oppComp.score?.value ?? oppComp.score, 10);
    const wl      = !isNaN(pts) && !isNaN(opp) ? (pts > opp ? 'W' : 'L') : '–';
    const diff    = !isNaN(pts) && !isNaN(opp) ? pts - opp : null;
    const pmClass = diff !== null ? (diff > 0 ? 'pm-pos' : 'pm-neg') : '';
    const pmTxt   = diff !== null ? (diff > 0 ? `+${diff}` : `${diff}`) : '–';
    return `<tr>
      <td>${dateRaw}</td>
      <td>${matchup}</td>
      <td class="${wl==='W'?'wl-win':'wl-loss'}">${wl}</td>
      <td>${isNaN(pts)?'–':pts}</td>
      <td>${isNaN(opp)?'–':opp}</td>
      <td class="${pmClass}">${pmTxt}</td>
    </tr>`;
  }).filter(Boolean).join('');

  if (!rows) return '';
  return `
    <div class="modal-section-title">Last ${finished.length} Games</div>
    <div class="table-scroll">
      <table class="career-table">
        <thead><tr>
          <th>Date</th><th>Matchup</th><th>W/L</th>
          <th>PTS</th><th>OPP</th><th>+/-</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

// ─── NEWS TAB ─────────────────────────────────────────────────────────────────
async function loadNews() {
  const container = $('news-container');
  if (container.dataset.loaded) return;
  container.innerHTML = spinner();
  try {
    const data     = await api('/api/espn/news');
    const articles = data.articles || [];
    if (!articles.length) {
      container.innerHTML = empty('📰', 'No news available.');
      return;
    }
    container.innerHTML = '';
    articles.forEach(a => {
      const img     = a.images?.[0]?.url || '';
      const link    = a.links?.web?.href || '#';
      const date    = a.published ? new Date(a.published).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      const card    = document.createElement('a');
      card.className = 'news-card';
      card.href      = link;
      card.target    = '_blank';
      card.rel       = 'noopener noreferrer';
      card.innerHTML = `
        ${img ? `<img class="news-card-img" src="${img}" alt="${a.headline}" onerror="this.style.display='none'">` : ''}
        <div class="news-card-body">
          <div class="news-card-title">${a.headline || ''}</div>
          <div class="news-card-desc">${a.description || ''}</div>
          <div class="news-card-footer">
            <span class="news-card-date">${date}</span>
            <span class="news-card-link">Read on ESPN →</span>
          </div>
        </div>
      `;
      container.appendChild(card);
    });
    container.dataset.loaded = '1';
  } catch (e) {
    container.innerHTML = empty('📰', `Could not load news: ${e.message}`);
  }
}

// ─── PLAYERS TAB ──────────────────────────────────────────────────────────────
let playerSearchTimer = null;
let playerIndexCache  = null;  // all active players, cached after first load

function initPlayers() {
  const input = $('player-search-input');
  if (input.dataset.init) return;
  input.dataset.init = '1';
  // Pre-load index in background so first search is instant
  loadPlayerIndex();
  input.addEventListener('input', () => {
    clearTimeout(playerSearchTimer);
    playerSearchTimer = setTimeout(() => searchPlayers(input.value.trim()), 300);
  });
}

async function loadPlayerIndex() {
  if (playerIndexCache) return playerIndexCache;
  try {
    const data = await api('/api/nba/playerindex');
    // ESPN roster format: { players: [{id, firstName, lastName, teamAbbr, ...}] }
    playerIndexCache = (data.players || []);
    return playerIndexCache;
  } catch (_) { return null; }
}

async function searchPlayers(query) {
  const container  = $('players-container');
  const spinnerEl  = $('player-search-spinner');
  if (query.length < 2) { container.innerHTML = ''; return; }
  spinnerEl.classList.remove('hidden');
  try {
    const index = await loadPlayerIndex();
    if (!index) throw new Error('Player index unavailable');
    const q   = query.toLowerCase();
    const hits = index.filter(p =>
      `${p.firstName} ${p.lastName}`.toLowerCase().includes(q)
    ).slice(0, 30);
    renderPlayerCards(hits, container);
  } catch (e) {
    container.innerHTML = empty('🔍', `Search failed: ${e.message}`);
  } finally {
    spinnerEl.classList.add('hidden');
  }
}

function renderPlayerCards(players, container) {
  if (!players.length) {
    container.innerHTML = empty('🔍', 'No players found. Try a different name.');
    return;
  }
  container.innerHTML = players.map(p => {
    const name   = `${p.firstName} ${p.lastName}`;
    const team   = p.teamName ? `${p.teamCity} ${p.teamName}` : 'Free Agent';
    const imgUrl = p.headshot || playerImg(p.id);
    const statsHtml = '';
    return `<div class="player-card" onclick="openPlayerModal(${p.id})">
      <img class="player-card-avatar" src="${imgUrl}" alt="${name}"
           onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22><circle cx=%2232%22 cy=%2222%22 r=%2212%22 fill=%22%23444%22/><ellipse cx=%2232%22 cy=%2250%22 rx=%2218%22 ry=%2210%22 fill=%22%23444%22/></svg>'">
      <div class="player-card-name">${name}</div>
      <div class="player-card-team">${team}</div>
      <div class="player-card-meta">${p.pos}${p.country ? ' · ' + p.country : ''}</div>
      ${statsHtml}
    </div>`;
  }).join('');
}

window.openPlayerModal = async function(espnId) {
  showModal(spinner());
  try {
    const profileData = await api(`/api/nba/playerprofile/${espnId}`);
    // ESPN core athlete format
    const p        = profileData;
    const name     = p.displayName || `Player ${espnId}`;
    const teamAbbr = p.team?.abbreviation || '';
    const teamName = p.team?.displayName  || 'Free Agent';
    const pos      = p.position?.displayName || p.position?.abbreviation || '';
    const jersey   = p.jersey ? '#' + p.jersey : '';
    const ht       = p.displayHeight || '';
    const wt       = p.displayWeight || '';
    const college  = p.college?.name || '';
    const country  = p.birthPlace?.country || '';
    const born     = p.dateOfBirth ? p.dateOfBirth.slice(0, 10) : '';
    const exp      = p.experience?.years != null
      ? (p.experience.years === 0 ? 'Rookie' : `${p.experience.years} yrs`) : '';
    const draftY   = p.draft?.year;
    const draftR   = p.draft?.round;
    const draftPk  = p.draft?.selection;
    const draft    = draftY ? `${draftY} · Rd ${draftR || '–'}, Pick ${draftPk || '–'}` : 'Undrafted';
    const headshot = p.headshot?.href || '';
    const logoHtml = teamAbbr ? `<img class="player-modal-logo" src="${logoUrl(teamAbbr)}" alt="${teamAbbr}" onerror="this.style.display='none'">` : '';
    const fallback = `data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 80 80%22><circle cx=%2240%22 cy=%2228%22 r=%2216%22 fill=%22%23555%22/><ellipse cx=%2240%22 cy=%2262%22 rx=%2222%22 ry=%2213%22 fill=%22%23555%22/></svg>`;

    showModal(`
      <div class="player-modal-header">
        <img class="player-modal-avatar" src="${headshot || fallback}" alt="${name}"
             onerror="this.src='${fallback}'">
        <div class="player-modal-info">
          <h2>${name} ${jersey ? `<span class="player-modal-jersey">${jersey}</span>` : ''}</h2>
          <div class="player-modal-team">${logoHtml} ${teamName}</div>
          <div class="player-modal-pos">${pos}</div>
        </div>
      </div>
      <div class="player-modal-stats">
        ${[['Height', ht], ['Weight', wt], ['Born', born], ['Experience', exp],
           ['Country', country], ['College', college], ['Draft', draft]]
          .filter(([,v]) => v).map(([label, val]) => `
            <div class="player-stat-row">
              <span class="player-stat-label">${label}</span>
              <span class="player-stat-val">${val}</span>
            </div>`).join('')}
      </div>
    `);
  } catch (e) {
    showModal(empty('🔍', `Could not load player: ${e.message}`));
  }
};


// ─── MODAL CLOSE ─────────────────────────────────────────────────────────────
$('modal-close').addEventListener('click', closeModal);
$('modal-backdrop').addEventListener('click', closeModal);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

// ─── SSE LIVE UPDATES ─────────────────────────────────────────────────────────
function connectSSE() {
  const es = new EventSource('/api/events');
  S.sseSource = es;
  es.onmessage = e => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'scoreboard' && S.activeTab === 'scoreboard') {
        const today = new Date().toISOString().slice(0, 10);
        if (S.date === today) {
          const games = extractGames(msg.data);
          renderScoreboard(games, $('scoreboard-container'));
          $('update-label').textContent = 'Live · ' + new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        }
      }
    } catch (_) {}
  };
  es.onerror = () => { es.close(); S.sseSource = null; setTimeout(connectSSE, 15000); };
}

// ─── INIT ─────────────────────────────────────────────────────────────────────
$('date-label').textContent = fmtDate(S.date);
loadScoreboard();
connectSSE();
