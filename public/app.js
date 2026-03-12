/* ═══════════════════════════════════════════════════════════════════════════
   BetStats  –  Frontend  (365scores + sport5.co.il)
   Real-time via SSE  |  Search  |  Player/Team details  |  Betting insights
═══════════════════════════════════════════════════════════════════════════ */

// ─── SPORT ICONS ─────────────────────────────────────────────────────────────
const SPORT = {
  1:'⚽', 2:'🏀', 3:'🎾', 4:'🏒', 5:'🏈', 6:'⚾', 7:'🏐',
  8:'🏉', 9:'🏎', 10:'🏊', 11:'🥊', 12:'⛳', 13:'🏇', 14:'🏊',
  17:'🏓', 19:'🥊', 24:'🏏', default:'🏆'
};
const sportIcon = id => SPORT[id] || SPORT.default;

// ─── 365SCORES CDN image helpers ─────────────────────────────────────────────
function teamImg(id, ver)        { return id ? `/api/img/team/${id}/${ver||1}`        : null; }
function playerImg(id, ver)      { return id ? `/api/img/player/${id}/${ver||1}`      : null; }
function competitionImg(id, ver) { return id ? `/api/img/competition/${id}/${ver||1}` : null; }

function imgTag(src, alt, cls = 'team-logo', phClass = 'team-logo-ph', phContent = '') {
  if (!src) return `<div class="${phClass}">${phContent || alt?.[0] || '?'}</div>`;
  return `<img class="${cls}" src="${src}" alt="${alt}" loading="lazy"
    onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">
    <div class="${phClass}" style="display:none">${phContent || alt?.[0] || '?'}</div>`;
}

// ─── STATE ────────────────────────────────────────────────────────────────────
const S = {
  date:        new Date(),
  tab:         'games',
  sportFilter: '',
  liveOnly:    false,
  gamesData:   null,
  standingsId: null,
  statsId:     null,
  statTypeId:  '2',
  liveSseOk:   false,
  lastUpdate:  null,
};

// ─── LEAGUES ─────────────────────────────────────────────────────────────────
const LEAGUES = [
  { id:572, name:'Premier League',       flag:'🏴󠁧󠁢󠁥󠁮󠁧󠁿', imgVer:1 },
  { id:573, name:'La Liga',              flag:'🇪🇸', imgVer:1 },
  { id:574, name:'Bundesliga',           flag:'🇩🇪', imgVer:1 },
  { id:575, name:'Serie A',              flag:'🇮🇹', imgVer:1 },
  { id:576, name:'Ligue 1',              flag:'🇫🇷', imgVer:1 },
  { id:4,   name:'ליגת העל',              flag:'🇮🇱', imgVer:1 },
  { id:7,   name:'Eredivisie',           flag:'🇳🇱', imgVer:1 },
  { id:222, name:'Primeira Liga',        flag:'🇵🇹', imgVer:1 },
  { id:5,   name:'UEFA Champions League',flag:'⭐', imgVer:1 },
  { id:6,   name:'UEFA Europa League',   flag:'🟠', imgVer:1 },
];

// ─── UTILS ───────────────────────────────────────────────────────────────────
const pad = n => String(n).padStart(2,'0');
const fmtDate = d => `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`;
const fmtLabel = d => {
  const t=new Date(), y=new Date(t); y.setDate(t.getDate()-1);
  const tm=new Date(t); tm.setDate(t.getDate()+1);
  const same=(a,b)=>a.toDateString()===b.toDateString();
  if(same(d,t)) return 'היום';
  if(same(d,y)) return 'אתמול';
  if(same(d,tm)) return 'מחר';
  return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`;
};

async function api(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function toast(msg, ms=3000) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), ms);
}
function setUpdateLabel(txt) {
  const el = document.getElementById('update-label');
  if (el) el.textContent = txt;
}

// ─── INIT ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Tab nav
  document.querySelectorAll('.tab').forEach(b =>
    b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // Date nav
  document.getElementById('btn-prev').addEventListener('click', () => shiftDate(-1));
  document.getElementById('btn-next').addEventListener('click', () => shiftDate(+1));
  document.getElementById('btn-today').addEventListener('click', () => {
    S.date = new Date(); updateDateLabel(); loadGames();
  });
  document.getElementById('btn-refresh').addEventListener('click', () => {
    if (S.tab==='games') loadGames();
    else if (S.tab==='standings') loadStandings();
    else if (S.tab==='stats') loadStats();
    else if (S.tab==='news') loadNews();
  });

  // Filters
  document.getElementById('sport-filter').addEventListener('change', e => { S.sportFilter=e.target.value; renderGames(); });
  document.getElementById('live-only').addEventListener('change', e => { S.liveOnly=e.target.checked; renderGames(); });
  document.getElementById('league-select').addEventListener('change', e => { S.standingsId=e.target.value; loadStandings(); });
  document.getElementById('stats-league-select').addEventListener('change', e => { S.statsId=e.target.value; loadStats(); });
  document.getElementById('stat-type-select').addEventListener('change', e => { S.statTypeId=e.target.value; loadStats(); });

  // Modal close
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', closeModal);
  document.addEventListener('keydown', e => { if(e.key==='Escape') closeModal(); });

  // Search
  initSearch();

  // Leagues
  populateLeagues();

  // First load
  updateDateLabel();
  loadGames();

  // SSE
  startSSE();
});

function shiftDate(d) {
  S.date.setDate(S.date.getDate()+d);
  updateDateLabel();
  if (S.tab==='games') loadGames();
}
function updateDateLabel() {
  document.getElementById('date-label').textContent = fmtLabel(S.date);
}
function populateLeagues() {
  const opts = LEAGUES.map(l=>`<option value="${l.id}">${l.flag} ${l.name}</option>`).join('');
  document.getElementById('league-select').innerHTML = opts;
  document.getElementById('stats-league-select').innerHTML = opts;
  S.standingsId = LEAGUES[0].id;
  S.statsId     = LEAGUES[0].id;
}

// ─── SSE real-time ────────────────────────────────────────────────────────────
function startSSE() {
  if (!window.EventSource) return;
  const es = new EventSource('/api/events');
  es.onopen = () => {
    S.liveSseOk = true;
    document.getElementById('live-ind').classList.remove('hidden');
  };
  es.onmessage = e => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'allGames' && S.tab === 'games') {
        S.gamesData = { games: msg.games };
        renderGames();
        S.lastUpdate = new Date();
        setUpdateLabel(`⚡ עודכן כרגע · ${msg.games.filter(g=>g.statusGroup===2).length} משחקים חיים`);
      }
      if (msg.type === 'liveUpdate' && msg.games.length > 0) {
        toast(`🔴 ${msg.games.length} משחקים בשידור חי`, 4000);
      }
    } catch(_) {}
  };
  es.onerror = () => {
    S.liveSseOk = false;
    document.getElementById('live-ind').classList.add('hidden');
  };
}

// ─── TAB SWITCHING ────────────────────────────────────────────────────────────
function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab===tab));
  document.querySelectorAll('.tab-content').forEach(s => s.classList.toggle('active', s.id===`tab-${tab}`));
  S.tab = tab;
  if (tab==='games')     loadGames();
  if (tab==='standings') loadStandings();
  if (tab==='stats')     loadStats();
  if (tab==='news')      loadNews();
}

// ─── GAMES ────────────────────────────────────────────────────────────────────
async function loadGames(silent=false) {
  const c = document.getElementById('games-container');
  if (!silent) c.innerHTML = '<div class="skeleton-block"></div>';
  setUpdateLabel('⏳ טוען משחקים…');
  try {
    const d = fmtDate(S.date);
    const data = await api(`/api/games?date=${encodeURIComponent(d)}`);
    S.gamesData = data;
    S.lastUpdate = new Date();
    const live = (data.games||[]).filter(g=>g.statusGroup===2).length;
    setUpdateLabel(`✅ עודכן ${pad(S.lastUpdate.getHours())}:${pad(S.lastUpdate.getMinutes())} · ${live} חיים`);
    if (live>0) document.getElementById('live-ind').classList.remove('hidden');
    renderGames();
  } catch(e) {
    c.innerHTML = `<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת משחקים<br><small>${e.message}</small></div>`;
    setUpdateLabel('❌ שגיאה');
  }
}

function renderGames() {
  const c = document.getElementById('games-container');
  if (!S.gamesData) return;
  let games = S.gamesData.games || [];
  if (!games.length) { c.innerHTML='<div class="empty-state"><span class="emoji">🏟️</span>אין משחקים בתאריך זה.</div>'; return; }
  if (S.sportFilter) games = games.filter(g=>String(g.sportId)===S.sportFilter);
  if (S.liveOnly)    games = games.filter(g=>g.statusGroup===2);
  if (!games.length) { c.innerHTML='<div class="empty-state"><span class="emoji">🔍</span>אין משחקים לפי הסינון שנבחר.</div>'; return; }

  // Group by competition
  const groups = {};
  games.forEach(g => {
    const k = g.competitionDisplayName || g.competition?.name || 'אחר';
    if (!groups[k]) groups[k] = { games:[], sportId:g.sportId, compId:g.competition?.id, compImgVer:g.competition?.imageVersion };
    groups[k].games.push(g);
  });

  c.innerHTML = Object.entries(groups).map(([name, grp]) => {
    const icon = sportIcon(grp.sportId);
    const logo = grp.compId ? `<img class="comp-logo" src="${competitionImg(grp.compId, grp.compImgVer)}" alt="${name}" loading="lazy" onerror="this.style.display='none'">` : `<span class="comp-logo-placeholder">${icon}</span>`;
    return `
      <div class="competition-group">
        <div class="competition-header">
          ${logo}
          <span class="competition-name">${name}</span>
          <span style="margin-right:auto;font-size:11px;color:var(--text-muted)">${grp.games.length} משחקים</span>
        </div>
        ${grp.games.map(renderGameCard).join('')}
      </div>`;
  }).join('');
}

function renderGameCard(g) {
  const home = g.homeCompetitor, away = g.awayCompetitor;
  const isLive = g.statusGroup===2, isDone = g.statusGroup===4;

  const hLogo = home?.imageVersion ? teamImg(home.id, home.imageVersion) : null;
  const aLogo = away?.imageVersion ? teamImg(away.id, away.imageVersion) : null;

  const hLogoHtml = imgTag(hLogo, home?.name||'H', 'team-logo', 'team-logo-ph', (home?.name||'H')[0]);
  const aLogoHtml = imgTag(aLogo, away?.name||'A', 'team-logo', 'team-logo-ph', (away?.name||'A')[0]);

  let scoreHtml;
  if (isLive || isDone) {
    scoreHtml = `<div class="score-block">
      <span class="score">${home?.score??'-'}</span>
      <span class="score-sep">:</span>
      <span class="score">${away?.score??'-'}</span>
    </div>`;
  } else {
    const t = g.startTime ? new Date(g.startTime) : null;
    const ts = t ? `${pad(t.getHours())}:${pad(t.getMinutes())}` : '--:--';
    scoreHtml = `<div class="score-block"><span class="score-time">${ts}</span></div>`;
  }

  const statusHtml = isLive
    ? `<div class="game-status live-badge">🔴 ${g.shortStatusText||'חי'}</div>`
    : isDone
    ? `<div class="game-status">✅ ${g.shortStatusText||'סיים'}</div>`
    : `<div class="game-status">${g.shortStatusText||''}</div>`;

  const pills = buildPills(g);

  return `
    <div class="game-card${isLive?' live':''}"
      onclick="openGameModal(${g.id},${home?.id||0},${away?.id||0},'${esc(home?.name||'')}','${esc(away?.name||'')}',${home?.imageVersion||1},${away?.imageVersion||1})"
    >
      <div class="game-top">
        ${statusHtml}
        <div class="game-teams">
          <div class="team-block">${hLogoHtml}<span class="team-name">${home?.name||'ביתי'}</span></div>
          ${scoreHtml}
          <div class="team-block away">${aLogoHtml}<span class="team-name">${away?.name||'אורח'}</span></div>
        </div>
      </div>
      ${pills?`<div class="game-insights">${pills}</div>`:''}
    </div>`;
}

function buildPills(g) {
  const pills=[];
  if (g.statusGroup===2) pills.push(`<span class="insight-pill pill-red">🔴 LIVE</span>`);
  if (g.statusGroup===4) pills.push(`<span class="insight-pill pill-green">✅ סיים</span>`);
  if (g.gameRound)       pills.push(`<span class="insight-pill pill-gray">סיבוב ${g.gameRound}</span>`);
  if (!pills.length)     pills.push(`<span class="insight-pill pill-gray">לחץ לסטטיסטיקות ↓</span>`);
  return pills.join('');
}

function esc(s) { return (s||'').replace(/'/g,"\\'").replace(/"/g,'\\"'); }

// ─── GAME MODAL ───────────────────────────────────────────────────────────────
async function openGameModal(gameId, homeId, awayId, homeName, awayName, homeVer, awayVer) {
  const modal = document.getElementById('modal');
  const body  = document.getElementById('modal-body');
  modal.classList.remove('hidden');
  body.innerHTML = '<div class="skeleton-block" style="height:360px"></div>';

  try {
    const [statsR, h2hR] = await Promise.allSettled([
      api(`/api/game/stats?gameId=${gameId}`),
      (homeId&&awayId) ? api(`/api/h2h?homeId=${homeId}&awayId=${awayId}`) : Promise.resolve(null)
    ]);
    const stats = statsR.status==='fulfilled' ? statsR.value : null;
    const h2h   = h2hR.status==='fulfilled'   ? h2hR.value   : null;
    body.innerHTML = buildGameModal(stats, h2h, {homeId,awayId,homeName,awayName,homeVer,awayVer});
  } catch(e) {
    body.innerHTML = `<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת נתוני המשחק<br><small>${e.message}</small></div>`;
  }
}
function closeModal() { document.getElementById('modal').classList.add('hidden'); }

function buildGameModal(stats, h2h, meta) {
  const game = stats?.game;
  const home = game?.homeCompetitor;
  const away = game?.awayCompetitor;
  const isLive = game?.statusGroup===2, isDone = game?.statusGroup===4;

  const hLogo = home?.imageVersion ? teamImg(home.id, home.imageVersion) : teamImg(meta.homeId, meta.homeVer);
  const aLogo = away?.imageVersion ? teamImg(away.id, away.imageVersion) : teamImg(meta.awayId, meta.awayVer);
  const hName = home?.name || meta.homeName;
  const aName = away?.name || meta.awayName;
  const hScore = home?.score ?? (isDone||isLive ? '-' : null);
  const aScore = away?.score ?? (isDone||isLive ? '-' : null);

  let html = `
    <div class="modal-match-header">
      <div class="modal-teams">
        <div class="modal-team">
          <img class="modal-team-logo" src="${hLogo||''}" alt="${hName}" loading="lazy"
            onerror="this.src='';this.style.display='none'">
          <div class="modal-team-name">${hName}</div>
        </div>
        <div class="modal-score">
          ${hScore!==null ? `${hScore}<small> : </small>${aScore}` : '<small style="font-size:16px">טרם החל</small>'}
        </div>
        <div class="modal-team">
          <img class="modal-team-logo" src="${aLogo||''}" alt="${aName}" loading="lazy"
            onerror="this.src='';this.style.display='none'">
          <div class="modal-team-name">${aName}</div>
        </div>
      </div>
      <div class="modal-status">${isLive?`🔴 ${game?.shortStatusText||'חי'}`:isDone?'תוצאה סופית':game?.shortStatusText||''}</div>
    </div>`;

  // ── Stat bars ──────────────────────────────────────────────────────────────
  if (stats?.stats?.length) {
    const rows = stats.stats.map(s => {
      const hv = parseFloat(s.homeValue)||0;
      const av = parseFloat(s.awayValue)||0;
      const tot = hv+av||1;
      const hp = Math.round((hv/tot)*100);
      const ap = 100-hp;
      return `
        <div class="stat-row">
          <div class="stat-val home">${s.homeValue??hv}</div>
          <div class="stat-bars-wrap" style="flex:1">
            <div class="stat-bar-h" style="flex:${hp}"></div>
            <div class="stat-label">${s.name||''}</div>
            <div class="stat-bar-a" style="flex:${ap}"></div>
          </div>
          <div class="stat-val away">${s.awayValue??av}</div>
        </div>`;
    }).join('');
    html += `<div class="stat-bar-section"><h4>סטטיסטיקות המשחק</h4>${rows}</div>`;
  }

  // ── Betting insights ───────────────────────────────────────────────────────
  html += buildBettingInsights(h2h, hName, aName);

  // ── H2H ───────────────────────────────────────────────────────────────────
  if (h2h) html += buildH2H(h2h, hName, aName);

  return html;
}

function buildBettingInsights(h2h, hName, aName) {
  const games = h2h?.games || [];
  if (!games.length) return '';

  let hw=0, dr=0, aw=0, totalGoals=0, btts=0, over25=0;
  games.forEach(g => {
    const hs=g.homeCompetitor?.score??0, as=g.awayCompetitor?.score??0, tot=hs+as;
    totalGoals+=tot;
    if(hs>as) hw++; else if(hs===as) dr++; else aw++;
    if(hs>0&&as>0) btts++;
    if(tot>2) over25++;
  });
  const n=games.length;
  const avgG  = (totalGoals/n).toFixed(1);
  const bttsPct  = Math.round((btts/n)*100);
  const o25Pct   = Math.round((over25/n)*100);

  const chip = (val, label, cls='') => `
    <div class="insight-card ${cls}">
      <div class="ic-value">${val}</div>
      <div class="ic-label">${label}</div>
    </div>`;

  const chips = [
    chip(`${hw}/${dr}/${aw}`, `${hName} / תיקו / ${aName}<br>פגישות ישירות`),
    chip(avgG, 'ממוצע שערים<br>לפגישה ישירה', parseFloat(avgG)>=2.5?'':'warn'),
    chip(`${bttsPct}%`, 'שתי הקבוצות מכניסות<br>(BTTS)', bttsPct>=60?'':bttsPct>=40?'warn':'low'),
    chip(`${o25Pct}%`, 'מעל 2.5 שערים<br>בפגישות ישירות', o25Pct>=60?'':o25Pct>=40?'warn':'low'),
    chip(`${Math.round((hw/n)*100)}%`, `% ניצחון ביתי<br>${hName}`, hw/n>=0.5?'':hw/n>=0.35?'warn':'low'),
    chip(`${Math.round((aw/n)*100)}%`, `% ניצחון אורח<br>${aName}`, aw/n>=0.5?'':aw/n>=0.35?'warn':'low'),
  ].join('');

  return `
    <div class="insights-section">
      <h4>📊 ניתוח ותובנות הימורים (${n} פגישות ישירות)</h4>
      <div class="insights-grid">${chips}</div>
      <p style="font-size:11px;color:var(--text-muted);margin-top:10px">* נתונים היסטוריים בלבד. אין בכך המלצה פיננסית.</p>
    </div>`;
}

function buildH2H(h2h, hName, aName) {
  const games = (h2h?.games||[]).slice(0,8);
  if (!games.length) return '';
  let hw=0,dr=0,aw=0;
  games.forEach(g=>{const h=g.homeCompetitor?.score??0,a=g.awayCompetitor?.score??0;h>a?hw++:h===a?dr++:aw++;});
  const tot=hw+dr+aw||1;
  const rows = games.map(g=>{
    const hs=g.homeCompetitor?.score??'?', as=g.awayCompetitor?.score??'?';
    const dt = g.startTime ? new Date(g.startTime).toLocaleDateString('he-IL',{day:'2-digit',month:'2-digit',year:'2-digit'}) : '';
    return `<div class="h2h-row">
      <span class="h2h-date">${dt}</span>
      <span class="h2h-hn">${g.homeCompetitor?.name||hName}</span>
      <span class="h2h-sc">${hs}:${as}</span>
      <span class="h2h-an">${g.awayCompetitor?.name||aName}</span>
    </div>`;
  }).join('');
  return `
    <div class="h2h-section">
      <h4>🤝 עימותים ישירים (H2H) – ${games.length} אחרונים</h4>
      <div class="h2h-bar">
        <div class="h2h-home" style="flex:${hw}"></div>
        <div class="h2h-draw" style="flex:${dr}"></div>
        <div class="h2h-away" style="flex:${aw}"></div>
      </div>
      <div class="h2h-labels">
        <span class="hl">ביתי: ${hw} נצחונות</span>
        <span class="hd">תיקו: ${dr}</span>
        <span class="ha">אורח: ${aw} נצחונות</span>
      </div>
      <div class="h2h-games" style="margin-top:12px">${rows}</div>
    </div>`;
}

// ─── PLAYER MODAL ─────────────────────────────────────────────────────────────
async function openPlayerModal(playerId, playerName, imageVersion) {
  const modal = document.getElementById('modal');
  const body  = document.getElementById('modal-body');
  modal.classList.remove('hidden');
  body.innerHTML = '<div class="skeleton-block" style="height:280px"></div>';

  try {
    const data = await api(`/api/player?playerId=${playerId}`);
    body.innerHTML = buildPlayerModal(data, { playerId, playerName, imageVersion });
  } catch(e) {
    body.innerHTML = `<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת פרטי שחקן<br><small>${e.message}</small></div>`;
  }
}

function buildPlayerModal(data, meta) {
  const p = data?.athlete || data?.player || data;
  const name     = p?.name        || meta.playerName;
  const position = p?.position?.name || '';
  const team     = p?.competitor?.name || p?.team?.name || '';
  const country  = p?.country?.name    || '';
  const age      = p?.age || (p?.dateOfBirth ? `${new Date().getFullYear()-new Date(p.dateOfBirth).getFullYear()} שנים` : '');
  const imgVer   = p?.imageVersion || meta.imageVersion;
  const photo    = playerImg(p?.id || meta.playerId, imgVer);

  // Season stats chips
  const sStats = p?.statistics || p?.seasonStats || [];
  const statsHtml = sStats.length
    ? sStats.slice(0,6).map(s=>`
        <div class="stat-chip">
          <div class="sc-val">${s.value??0}</div>
          <div class="sc-lbl">${s.name||s.type||''}</div>
        </div>`).join('')
    : '';

  return `
    <div class="player-modal-header">
      <img class="player-modal-photo" src="${photo}" alt="${name}" loading="lazy" onerror="this.src='';this.style.background='var(--bg4)'">
      <div class="player-modal-info">
        <div class="player-modal-name">${name}</div>
        <div class="player-modal-meta">
          ${position ? `<span class="player-meta-tag">🏃 ${position}</span>` : ''}
          ${team     ? `<span class="player-meta-tag">🏟 ${team}</span>`     : ''}
          ${country  ? `<span class="player-meta-tag">🌍 ${country}</span>`  : ''}
          ${age      ? `<span class="player-meta-tag">📅 ${age}</span>`      : ''}
        </div>
      </div>
    </div>
    ${statsHtml ? `<div class="stat-chips">${statsHtml}</div>` : '<p style="color:var(--text-muted);font-size:13px">לא נמצאו סטטיסטיקות עונה זמינות.</p>'}
    <p style="font-size:11px;color:var(--text-muted);margin-top:14px">מקור: 365scores.com</p>`;
}

// ─── STANDINGS ────────────────────────────────────────────────────────────────
async function loadStandings() {
  const id = S.standingsId || document.getElementById('league-select').value;
  if (!id) return;
  S.standingsId = id;
  const c = document.getElementById('standings-container');
  c.innerHTML = '<div class="skeleton-block"></div>';
  setUpdateLabel('⏳ טוען טבלה…');
  try {
    const data = await api(`/api/standings?competitionId=${id}`);
    renderStandings(data);
    setUpdateLabel('✅ טבלה עודכנה');
  } catch(e) {
    c.innerHTML = `<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת הטבלה<br><small>${e.message}</small></div>`;
  }
}

function renderStandings(data) {
  const c = document.getElementById('standings-container');
  const rows = data?.standings?.[0]?.rows || data?.tables?.[0]?.rows || [];
  if (!rows.length) { c.innerHTML='<div class="empty-state"><span class="emoji">📊</span>אין נתוני טבלה זמינים.</div>'; return; }

  const totalRows = rows.length;
  const trs = rows.map((r,i) => {
    const pos  = r.position || (i+1);
    const team = r.competitor || r.team || {};
    const logo = team.imageVersion ? teamImg(team.id, team.imageVersion) : null;
    const gd   = r.goalDiff ?? r.goalsDifference ?? 0;
    const form = (r.form||'').split('').slice(-5);
    const dots = form.map(f=>`<div class="mini-dot ${f}"></div>`).join('');
    let posCls = '';
    if (pos<=4) posCls='cl'; else if (pos<=6) posCls='el'; else if (pos>=totalRows-2) posCls='rel';
    return `
      <tr>
        <td class="st-pos ${posCls}">${pos}</td>
        <td><div class="st-team">
          ${logo?`<img class="mini-logo" src="${logo}" alt="${team.name}" loading="lazy">`:`<div class="mini-logo" style="display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700">${(team.name||'?')[0]}</div>`}
          ${team.name||r.name||''}
        </div></td>
        <td>${r.played??r.games??0}</td>
        <td>${r.wins??r.win??0}</td>
        <td>${r.draws??r.draw??0}</td>
        <td>${r.losses??r.loss??0}</td>
        <td>${r.goalsFor??r.gf??0}:${r.goalsAgainst??r.ga??0}</td>
        <td class="st-gd ${gd>0?'pos':gd<0?'neg':''}">${gd>0?'+':''}${gd}</td>
        <td><strong>${r.points??r.pts??0}</strong></td>
        <td><div class="st-form">${dots}</div></td>
      </tr>`;
  }).join('');

  c.innerHTML = `
    <table class="standings-table">
      <thead><tr>
        <th>#</th><th style="text-align:right">קבוצה</th>
        <th title="משחקים">מ'</th><th title="ניצחונות">נ'</th>
        <th title="תיקו">ת'</th><th title="הפסדים">ה'</th>
        <th title="שערים">שערים</th><th>+/-</th>
        <th title="נקודות">נק'</th><th title="פורמה">פורמה</th>
      </tr></thead>
      <tbody>${trs}</tbody>
    </table>
    <div style="display:flex;gap:18px;margin-top:12px;font-size:12px;color:var(--text-muted)">
      <span><span style="color:var(--blue);font-weight:700">■</span> ליגת האלופות</span>
      <span><span style="color:var(--yellow);font-weight:700">■</span> ליגה האירופית</span>
      <span><span style="color:var(--red);font-weight:700">■</span> ירידה</span>
    </div>`;
}

// ─── STATS ────────────────────────────────────────────────────────────────────
async function loadStats() {
  const id     = S.statsId || document.getElementById('stats-league-select').value;
  const typeId = S.statTypeId || '2';
  if (!id) return;
  S.statsId = id; S.statTypeId = typeId;
  const c = document.getElementById('stats-container');
  c.innerHTML = '<div class="skeleton-block"></div>';
  setUpdateLabel('⏳ טוען סטטיסטיקות…');
  try {
    const [scorersData, standingsData] = await Promise.allSettled([
      api(`/api/topscorers?competitionId=${id}&statTypeId=${typeId}`),
      api(`/api/standings?competitionId=${id}`)
    ]);
    const scorers   = scorersData.status==='fulfilled'   ? scorersData.value   : null;
    const standings = standingsData.status==='fulfilled' ? standingsData.value : null;
    c.innerHTML = `<div class="stats-grid">${buildScorers(scorers,typeId)}${buildTeamStats(standings)}</div>`;
    setUpdateLabel('✅ סטטיסטיקות עודכנו');
  } catch(e) {
    c.innerHTML = `<div class="error-state"><span class="emoji">❌</span>שגיאה<br><small>${e.message}</small></div>`;
  }
}

const STAT_LABELS = { '2':'⚽ שערים', '1':'🎯 בישולים', '3':'🟨 כרטיסים צהובים', '4':'🟥 כרטיסים אדומים' };

function buildScorers(data, typeId) {
  const players = data?.stats || data?.topStats || data?.athletes || [];
  if (!players.length) return `<div class="stats-card"><h3>${STAT_LABELS[typeId]||'סטטיסטיקות'}</h3><div class="empty-state" style="padding:20px">אין נתונים</div></div>`;

  const rows = players.slice(0,15).map((p,i) => {
    const name  = p.name || p.athlete?.name || '–';
    const team  = p.team?.name || p.competitor?.name || '';
    const val   = p.value || p.goals || p.statistics?.goals || 0;
    const pid   = p.id || p.athlete?.id;
    const pver  = p.imageVersion || p.athlete?.imageVersion || 1;
    const photo = playerImg(pid, pver);
    return `
      <div class="scorer-row" style="cursor:pointer" onclick="openPlayerModal(${pid},'${esc(name)}',${pver})">
        <span class="scorer-rank">${i+1}</span>
        ${imgTag(photo, name, 'player-thumb', 'player-thumb-ph', '🧑')}
        <div style="flex:1;min-width:0">
          <div class="scorer-name">${name}</div>
          <div class="scorer-team">${team}</div>
        </div>
        <span class="scorer-value">${val}</span>
      </div>`;
  }).join('');

  return `<div class="stats-card"><h3>${STAT_LABELS[typeId]||'סטטיסטיקות'}</h3>${rows}</div>`;
}

function buildTeamStats(data) {
  const rows = (data?.standings?.[0]?.rows||[])
    .filter(r=>(r.goalsFor||r.gf))
    .sort((a,b)=>(b.goalsFor??b.gf??0)-(a.goalsFor??a.gf??0))
    .slice(0,12);
  if (!rows.length) return `<div class="stats-card"><h3>📈 ניתוח קבוצות</h3><div class="empty-state" style="padding:20px">אין נתונים</div></div>`;

  const maxG = Math.max(...rows.map(r=>r.goalsFor??r.gf??0), 1);
  const items = rows.map((r,i) => {
    const team   = r.competitor || r.team || {};
    const gf     = r.goalsFor??r.gf??0;
    const ga     = r.goalsAgainst??r.ga??0;
    const played = r.played??r.games??1;
    const avgGF  = (gf/played).toFixed(1);
    const logo   = team.imageVersion ? teamImg(team.id, team.imageVersion) : null;
    const pct    = Math.round((gf/maxG)*100);
    return `
      <div class="team-bar-row">
        <div class="tbr-top">
          <span style="color:var(--text-muted);font-size:11px;min-width:18px">${i+1}</span>
          ${logo?`<img class="mini-logo" src="${logo}" alt="${team.name}" loading="lazy">`:`<div class="mini-logo" style="display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700">${(team.name||'?')[0]}</div>`}
          <span style="flex:1;font-size:13px;font-weight:600">${team.name||r.name||''}</span>
          <span style="color:var(--green);font-weight:700;font-size:14px">${gf}</span>
          <span style="color:var(--text-muted);font-size:11px">(-${ga})</span>
          <span style="color:var(--text-muted);font-size:11px;margin-right:6px">${avgGF}/מש'</span>
        </div>
        <div class="tbr-bar"><div class="tbr-fill" style="width:${pct}%"></div></div>
      </div>`;
  }).join('');

  return `<div class="stats-card"><h3>📈 שערים לפי קבוצה</h3>
    <div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">ירוק = שערים שנכנסו · אפור = ספוגו · ממוין לפי שערים</div>
    ${items}</div>`;
}

// ─── NEWS ─────────────────────────────────────────────────────────────────────
async function loadNews() {
  const c = document.getElementById('news-container');
  c.innerHTML = '<div class="skeleton-block"></div>';
  setUpdateLabel('⏳ טוען חדשות…');
  try {
    const data = await api('/api/news');
    const arts = data?.articles || [];
    if (!arts.length) {
      c.innerHTML='<div class="empty-state"><span class="emoji">📰</span>לא נמצאו חדשות כרגע.</div>';
      return;
    }
    c.innerHTML = `
      <div class="news-grid">
        ${arts.map(a=>`
          <a class="news-card" href="${a.link}" target="_blank" rel="noopener noreferrer">
            ${a.image
              ? `<img class="news-img" src="${a.image}" alt="${a.title}" loading="lazy" onerror="this.nextElementSibling.style.display='flex';this.remove()"><div class="news-img-ph" style="display:none">⚽</div>`
              : `<div class="news-img-ph">⚽</div>`}
            <div class="news-body">
              ${a.category?`<div class="news-cat">${a.category}</div>`:''}
              <div class="news-title">${a.title}</div>
              <div class="news-foot">sport5.co.il</div>
            </div>
          </a>`).join('')}
      </div>
      <p style="font-size:12px;color:var(--text-muted);margin-top:14px;text-align:center">
        מקור: <a href="https://www.sport5.co.il" target="_blank" rel="noopener" style="color:var(--accent)">sport5.co.il</a>
        · מתעדכן כל 5 דקות
      </p>`;
    setUpdateLabel('✅ חדשות עודכנו');
  } catch(e) {
    c.innerHTML=`<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת חדשות<br><small>${e.message}</small></div>`;
  }
}

// ─── SEARCH ───────────────────────────────────────────────────────────────────
let searchTimer = null;

function initSearch() {
  const inp  = document.getElementById('search-input');
  const clr  = document.getElementById('search-clear');
  const res  = document.getElementById('search-results');

  inp.addEventListener('input', () => {
    const q = inp.value.trim();
    clr.classList.toggle('hidden', !q);
    if (!q) { res.classList.add('hidden'); return; }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => doSearch(q), 320);
  });

  clr.addEventListener('click', () => {
    inp.value=''; clr.classList.add('hidden');
    res.classList.add('hidden');
    inp.focus();
  });

  // Close when clicking outside
  document.addEventListener('click', e => {
    if (!document.getElementById('search-wrap').contains(e.target))
      res.classList.add('hidden');
  });

  inp.addEventListener('focus', () => {
    if (inp.value.trim()) res.classList.remove('hidden');
  });
}

async function doSearch(q) {
  const res = document.getElementById('search-results');
  res.classList.remove('hidden');
  res.innerHTML = '<div class="search-loading">מחפש…</div>';
  try {
    const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
    renderSearchResults(data.results || []);
  } catch(e) {
    res.innerHTML = `<div class="search-no-result">שגיאה בחיפוש: ${e.message}</div>`;
  }
}

function renderSearchResults(results) {
  const res = document.getElementById('search-results');
  if (!results.length) { res.innerHTML='<div class="search-no-result">לא נמצאו תוצאות.</div>'; return; }

  const teams  = results.filter(r=>r.type==='team');
  const players= results.filter(r=>r.type==='player');
  const comps  = results.filter(r=>r.type==='competition');

  let html = '';

  if (teams.length) {
    html += `<div class="search-section-title">⚽ קבוצות</div>`;
    html += teams.map(t => {
      const img = teamImg(t.id, t.imageVersion);
      return `<div class="search-item" onclick="closeSearch();loadTeamFromSearch(${t.id},'${esc(t.name)}')">
        ${imgTag(img, t.name, 'si-photo', 'si-placeholder', '⚽')}
        <div class="si-info">
          <div class="si-name">${t.name}</div>
          <div class="si-sub">${t.country||''} ${sportIcon(t.sportId)}</div>
        </div>
        <span class="si-badge badge-team">קבוצה</span>
      </div>`;
    }).join('');
  }

  if (players.length) {
    html += `<div class="search-section-title">🏃 שחקנים</div>`;
    html += players.map(p => {
      const img = playerImg(p.id, p.imageVersion);
      return `<div class="search-item" onclick="closeSearch();openPlayerModal(${p.id},'${esc(p.name)}',${p.imageVersion||1})">
        ${imgTag(img, p.name, 'si-photo', 'si-placeholder', '🧑')}
        <div class="si-info">
          <div class="si-name">${p.name}</div>
          <div class="si-sub">${p.team||''} · ${p.position||''}</div>
        </div>
        <span class="si-badge badge-player">שחקן</span>
      </div>`;
    }).join('');
  }

  if (comps.length) {
    html += `<div class="search-section-title">🏆 ליגות / תחרויות</div>`;
    html += comps.map(c => {
      const img = competitionImg(c.id, c.imageVersion);
      return `<div class="search-item" onclick="closeSearch();loadCompFromSearch(${c.id},'${esc(c.name)}')">
        ${imgTag(img, c.name, 'si-photo', 'si-placeholder', '🏆')}
        <div class="si-info">
          <div class="si-name">${c.name}</div>
          <div class="si-sub">${c.country||''} ${sportIcon(c.sportId)}</div>
        </div>
        <span class="si-badge badge-competition">ליגה</span>
      </div>`;
    }).join('');
  }

  res.innerHTML = html;
}

function closeSearch() {
  document.getElementById('search-results').classList.add('hidden');
  document.getElementById('search-input').value = '';
  document.getElementById('search-clear').classList.add('hidden');
}

function loadTeamFromSearch(teamId, teamName) {
  toast(`🔍 טוען קבוצה: ${teamName}`);
  // Switch to standings tab and preload the relevant league, or show toast
  switchTab('standings');
}

function loadCompFromSearch(compId, compName) {
  // Switch to standings and select this competition
  S.standingsId = compId;
  document.getElementById('league-select').value = compId;
  switchTab('standings');
  loadStandings();
}
