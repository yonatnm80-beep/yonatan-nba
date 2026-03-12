/* ═══════════════════════════════════════════════════════════════════════════
   BetStats  –  Frontend
   Games:     365scores API  (447+ live games per day, all sports)
   Standings: ESPN public API (all major leagues, no auth needed)
   Search:    365scores search
   News:      sport5.co.il scraper
═══════════════════════════════════════════════════════════════════════════ */

// ─── LEAGUES (ESPN code → display info) ──────────────────────────────────────
const LEAGUES = [
  { id:'soccer/eng.1',       name:'Premier League',          flag:'🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
  { id:'soccer/esp.1',       name:'La Liga',                 flag:'🇪🇸' },
  { id:'soccer/ger.1',       name:'Bundesliga',              flag:'🇩🇪' },
  { id:'soccer/ita.1',       name:'Serie A',                 flag:'🇮🇹' },
  { id:'soccer/fra.1',       name:'Ligue 1',                 flag:'🇫🇷' },
  { id:'soccer/uefa.champions', name:'Champions League',     flag:'⭐' },
  { id:'soccer/uefa.europa', name:'Europa League',           flag:'🟠' },
  { id:'soccer/ned.1',       name:'Eredivisie',              flag:'🇳🇱' },
  { id:'soccer/por.1',       name:'Primeira Liga',           flag:'🇵🇹' },
  { id:'soccer/isr.1',       name:'ליגת העל',                 flag:'🇮🇱' },
  { id:'basketball/nba',     name:'NBA',                     flag:'🏀' },
];

// ─── SPORT ICONS ─────────────────────────────────────────────────────────────
const SPORT_ICON = { 1:'⚽',2:'🏀',3:'🎾',4:'🏒',5:'🏈',6:'⚾',7:'⚾',8:'🏐',default:'🏆' };
const sportIcon  = id => SPORT_ICON[id] || SPORT_ICON.default;

// ─── IMAGE HELPERS (365scores CDN) ───────────────────────────────────────────
const teamImg  = (id,ver) => id ? `/api/img/team/${id}/${ver||1}`        : null;
const playerImg= (id,ver) => id ? `/api/img/player/${id}/${ver||1}`      : null;
const compImg  = (id,ver) => id ? `/api/img/competition/${id}/${ver||1}` : null;

function imgHtml(src, alt, cls, phClass, phContent='') {
  const ph = `<div class="${phClass}" style="display:none">${phContent||alt?.[0]||'?'}</div>`;
  if (!src) return `<div class="${phClass}">${phContent||alt?.[0]||'?'}</div>`;
  return `<img class="${cls}" src="${src}" alt="${alt}" loading="lazy"
    onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">${ph}`;
}

// ─── STATE ────────────────────────────────────────────────────────────────────
const S = {
  date: new Date(),
  tab:  'games',
  sportFilter: '',
  liveOnly:    false,
  gamesData:   null,
  leagueId:    LEAGUES[0].id,
  statsLeagueId: LEAGUES[0].id,
  statTypeId:  'goals',
  lastUpdate:  null,
};

// ─── UTILS ───────────────────────────────────────────────────────────────────
const pad = n => String(n).padStart(2,'0');
const fmtDateParam  = d => `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`;
const fmtDateLabel  = d => {
  const t=new Date(),y=new Date(t),tm=new Date(t);
  y.setDate(t.getDate()-1); tm.setDate(t.getDate()+1);
  const same=(a,b)=>a.toDateString()===b.toDateString();
  if(same(d,t))  return 'היום';
  if(same(d,y))  return 'אתמול';
  if(same(d,tm)) return 'מחר';
  return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`;
};
const esc = s => (s||'').replace(/'/g,"\\'").replace(/"/g,'\\"');

async function api(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function setStatus(txt) {
  const el = document.getElementById('update-label');
  if (el) el.textContent = txt;
}

function toast(msg, ms=3000) {
  const el = document.getElementById('toast');
  el.textContent=msg; el.classList.remove('hidden');
  setTimeout(()=>el.classList.add('hidden'), ms);
}

// ─── INIT ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Tab buttons
  document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>switchTab(b.dataset.tab)));

  // Date nav
  document.getElementById('btn-prev').addEventListener('click',  ()=>shiftDate(-1));
  document.getElementById('btn-next').addEventListener('click',  ()=>shiftDate(+1));
  document.getElementById('btn-today').addEventListener('click', ()=>{ S.date=new Date(); updateDateLabel(); loadGames(); });
  document.getElementById('btn-refresh').addEventListener('click',()=>{ if(S.tab==='games') loadGames(); else if(S.tab==='standings') loadStandings(); else if(S.tab==='stats') loadStats(); else loadNews(); });

  // Filters
  document.getElementById('sport-filter').addEventListener('change', e=>{ S.sportFilter=e.target.value; renderGames(); });
  document.getElementById('live-only').addEventListener('change',    e=>{ S.liveOnly=e.target.checked;  renderGames(); });
  document.getElementById('league-select').addEventListener('change',      e=>{ S.leagueId=e.target.value;      loadStandings(); });
  document.getElementById('stats-league-select').addEventListener('change',e=>{ S.statsLeagueId=e.target.value; loadStats(); });
  document.getElementById('stat-type-select').addEventListener('change',   e=>{ S.statTypeId=e.target.value;    loadStats(); });

  // Modal
  document.getElementById('modal-close').addEventListener('click',  closeModal);
  document.getElementById('modal-backdrop').addEventListener('click',closeModal);
  document.addEventListener('keydown', e=>{ if(e.key==='Escape') closeModal(); });

  // Populate league selects
  const opts = LEAGUES.map(l=>`<option value="${l.id}">${l.flag} ${l.name}</option>`).join('');
  document.getElementById('league-select').innerHTML = opts;
  document.getElementById('stats-league-select').innerHTML = opts;

  initSearch();
  updateDateLabel();
  loadGames();
  startSSE();
});

function shiftDate(d) { S.date.setDate(S.date.getDate()+d); updateDateLabel(); if(S.tab==='games') loadGames(); }
function updateDateLabel() { document.getElementById('date-label').textContent = fmtDateLabel(S.date); }

// ─── SSE ─────────────────────────────────────────────────────────────────────
function startSSE() {
  if (!window.EventSource) return;
  const es = new EventSource('/api/events');
  es.onopen = ()=>document.getElementById('live-ind').classList.remove('hidden');
  es.onerror= ()=>document.getElementById('live-ind').classList.add('hidden');
  es.onmessage = e => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type==='allGames' && S.tab==='games') {
        S.gamesData = { ...S.gamesData, games: msg.games };
        renderGames();
        const live = msg.games.filter(g=>g.statusGroup===2).length;
        setStatus(`⚡ עדכון אוטומטי · ${live} משחקים חיים`);
        if (live>0) toast(`🔴 ${live} משחקים חיים כרגע`);
      }
    } catch(_) {}
  };
}

// ─── TAB SWITCHING ────────────────────────────────────────────────────────────
function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active', b.dataset.tab===tab));
  document.querySelectorAll('.tab-content').forEach(s=>s.classList.toggle('active', s.id===`tab-${tab}`));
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
  setStatus('⏳ טוען משחקים…');
  try {
    const d = fmtDateParam(S.date);
    const data = await api(`/api/games?date=${encodeURIComponent(d)}`);
    S.gamesData = data;
    S.lastUpdate = new Date();
    const live = (data.games||[]).filter(g=>g.statusGroup===2).length;
    setStatus(`✅ עודכן ${pad(S.lastUpdate.getHours())}:${pad(S.lastUpdate.getMinutes())} · ${(data.games||[]).length} משחקים · ${live} חיים`);
    if (live>0) document.getElementById('live-ind').classList.remove('hidden');
    renderGames();
  } catch(e) {
    c.innerHTML=`<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת משחקים<br><small>${e.message}</small></div>`;
    setStatus('❌ שגיאה');
  }
}

function renderGames() {
  const c = document.getElementById('games-container');
  if (!S.gamesData) return;
  let games = S.gamesData.games || [];

  if (!games.length) { c.innerHTML='<div class="empty-state"><span class="emoji">🏟️</span>אין משחקים בתאריך זה.</div>'; return; }
  if (S.sportFilter) games = games.filter(g=>String(g.sportId)===S.sportFilter);
  if (S.liveOnly)    games = games.filter(g=>g.statusGroup===2);
  if (!games.length) { c.innerHTML='<div class="empty-state"><span class="emoji">🔍</span>אין משחקים לפי הסינון.</div>'; return; }

  // group by competition
  const groups = {};
  games.forEach(g=>{
    const k = g.competitionDisplayName || g.competition?.name || 'אחר';
    if (!groups[k]) groups[k]={ games:[], sportId:g.sportId, compId:g.competitionId, compVer:g.competition?.imageVersion };
    groups[k].games.push(g);
  });

  c.innerHTML = Object.entries(groups).map(([name,grp])=>{
    const icon = sportIcon(grp.sportId);
    const logo = grp.compId
      ? `<img class="comp-logo" src="${compImg(grp.compId, grp.compVer)}" alt="${name}" loading="lazy" onerror="this.style.display='none'">`
      : `<span class="comp-logo-placeholder">${icon}</span>`;
    return `<div class="competition-group">
      <div class="competition-header">
        ${logo}
        <span class="competition-name">${name}</span>
        <span style="margin-right:auto;font-size:11px;color:var(--text-muted)">${grp.games.length}</span>
      </div>
      ${grp.games.map(renderGameCard).join('')}
    </div>`;
  }).join('');
}

function renderGameCard(g) {
  const home=g.homeCompetitor, away=g.awayCompetitor;
  const isLive=g.statusGroup===2, isDone=g.statusGroup===4;

  const hLogo = imgHtml(teamImg(home?.id,home?.imageVersion), home?.name||'H', 'team-logo','team-logo-ph', (home?.name||'H')[0]);
  const aLogo = imgHtml(teamImg(away?.id,away?.imageVersion), away?.name||'A', 'team-logo','team-logo-ph', (away?.name||'A')[0]);

  let scoreHtml;
  if (isLive||isDone) {
    scoreHtml=`<div class="score-block"><span class="score">${home?.score??'-'}</span><span class="score-sep">:</span><span class="score">${away?.score??'-'}</span></div>`;
  } else {
    const t=g.startTime?new Date(g.startTime):null;
    scoreHtml=`<div class="score-block"><span class="score-time">${t?`${pad(t.getHours())}:${pad(t.getMinutes())}`:'--:--'}</span></div>`;
  }

  const statusHtml = isLive
    ? `<div class="game-status live-badge">🔴 ${g.shortStatusText||'חי'}</div>`
    : isDone ? `<div class="game-status">✅ ${g.shortStatusText||'סיים'}</div>`
    : `<div class="game-status">${g.shortStatusText||''}</div>`;

  // Quick pills
  const pills=[];
  if(isLive)  pills.push(`<span class="insight-pill pill-red">🔴 LIVE</span>`);
  if(isDone)  pills.push(`<span class="insight-pill pill-green">✅ ${home?.score}:${away?.score}</span>`);
  if(g.gameRound) pills.push(`<span class="insight-pill pill-gray">סיבוב ${g.gameRound}</span>`);
  if(g.hasStats) pills.push(`<span class="insight-pill pill-blue">📊 סטטיסטיקות</span>`);
  if(!pills.length) pills.push(`<span class="insight-pill pill-gray">לחץ לפרטים</span>`);

  return `<div class="game-card${isLive?' live':''}"
    onclick="openGameModal(${g.id},'${esc(home?.name||'')}','${esc(away?.name||'')}',${home?.id||0},${away?.id||0},${home?.imageVersion||1},${away?.imageVersion||1})">
    <div class="game-top">
      ${statusHtml}
      <div class="game-teams">
        <div class="team-block">${hLogo}<span class="team-name">${home?.name||'ביתי'}</span></div>
        ${scoreHtml}
        <div class="team-block away">${aLogo}<span class="team-name">${away?.name||'אורח'}</span></div>
      </div>
    </div>
    <div class="game-insights">${pills.join('')}</div>
  </div>`;
}

// ─── GAME MODAL ───────────────────────────────────────────────────────────────
async function openGameModal(gameId, homeName, awayName, homeId, awayId, homeVer, awayVer) {
  const modal=document.getElementById('modal'), body=document.getElementById('modal-body');
  modal.classList.remove('hidden');
  body.innerHTML='<div class="skeleton-block" style="height:320px"></div>';
  try {
    const data = await api(`/api/game?gameId=${gameId}`);
    body.innerHTML = buildGameModal(data.game, {homeName,awayName,homeId,awayId,homeVer,awayVer});
  } catch(e) {
    body.innerHTML=`<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת פרטי המשחק<br><small>${e.message}</small></div>`;
  }
}

function closeModal() { document.getElementById('modal').classList.add('hidden'); }

function buildGameModal(g, meta) {
  if (!g) return `<div class="error-state"><span class="emoji">⚠️</span>לא נמצאו נתוני משחק</div>`;

  const home = g.homeCompetitor, away = g.awayCompetitor;
  const isLive=g.statusGroup===2, isDone=g.statusGroup===4;
  const hName=home?.name||meta.homeName, aName=away?.name||meta.awayName;
  const hLogo=teamImg(home?.id||meta.homeId, home?.imageVersion||meta.homeVer);
  const aLogo=teamImg(away?.id||meta.awayId, away?.imageVersion||meta.awayVer);

  // Header
  let html=`<div class="modal-match-header">
    <div class="modal-teams">
      <div class="modal-team">
        <img class="modal-team-logo" src="${hLogo}" alt="${hName}" onerror="this.src='';this.style.background='var(--bg4)'">
        <div class="modal-team-name">${hName}</div>
      </div>
      <div class="modal-score">
        ${(isDone||isLive)?`${home?.score??'-'}<small> : </small>${away?.score??'-'}`:'<small style="font-size:16px">טרם החל</small>'}
      </div>
      <div class="modal-team">
        <img class="modal-team-logo" src="${aLogo}" alt="${aName}" onerror="this.src='';this.style.background='var(--bg4)'">
        <div class="modal-team-name">${aName}</div>
      </div>
    </div>
    <div class="modal-status">${isLive?`🔴 ${g.shortStatusText||'חי'}`:isDone?'תוצאה סופית':g.shortStatusText||''}</div>
  </div>`;

  // Halftime / stages
  const stages = (g.stages||[]).filter(s=>s.id!==1);
  if (stages.length && isDone) {
    const stagePills = stages.map(s=>`<span class="insight-pill pill-gray">${s.shortName}: ${s.homeCompetitorScore??0}:${s.awayCompetitorScore??0}</span>`).join('');
    html+=`<div style="margin-bottom:18px"><div class="game-insights">${stagePills}</div></div>`;
  }

  // Goal / card events
  const events = g.events||[];
  if (events.length) {
    const homeEvents = events.filter(e=>e.competitorId===home?.id);
    const awayEvents = events.filter(e=>e.competitorId===away?.id);
    const memberMap  = {};
    (g.members||[]).forEach(m=>memberMap[m.id]=m.name);

    const eventTypeIcon = et => {
      if(!et) return '⚽';
      if(et.id===1) return et.subTypeId===2?'🅿️':'⚽';
      if(et.id===2) return '🅾️'; // own goal
      if(et.id===3) return '🟨'; // yellow card
      if(et.id===4) return '🟥'; // red card
      if(et.id===5) return '🔄'; // substitution
      return '📌';
    };

    const renderEvents = evts => evts.map(e=>`
      <div style="display:flex;align-items:center;gap:6px;padding:5px 0;border-bottom:1px solid var(--border);font-size:12px">
        <span style="color:var(--text-muted);min-width:32px">${e.gameTimeDisplay||''}</span>
        <span>${eventTypeIcon(e.eventType)}</span>
        <span style="font-weight:600">${memberMap[e.playerId]||''}</span>
        ${e.eventType?.subTypeName&&e.eventType.subTypeName!=='Field Goal'?`<span style="color:var(--text-muted)">(${e.eventType.subTypeName})</span>`:''}
      </div>`).join('');

    html+=`<div class="stat-bar-section"><h4>אירועי המשחק</h4>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div>
          <div style="font-weight:700;font-size:12px;color:var(--blue);margin-bottom:8px">${hName}</div>
          ${homeEvents.length?renderEvents(homeEvents):'<div style="color:var(--text-muted);font-size:12px">אין אירועים</div>'}
        </div>
        <div>
          <div style="font-weight:700;font-size:12px;color:var(--red);margin-bottom:8px">${aName}</div>
          ${awayEvents.length?renderEvents(awayEvents):'<div style="color:var(--text-muted);font-size:12px">אין אירועים</div>'}
        </div>
      </div>
    </div>`;
  } else if (isDone || isLive) {
    html+=`<div style="padding:16px;background:var(--bg3);border-radius:var(--radius);text-align:center;color:var(--text-muted);font-size:13px;margin-bottom:18px">אין נתוני אירועים זמינים למשחק זה</div>`;
  }

  // Betting context based on score / stage
  if (isDone) {
    const total   = (home?.score??0)+(away?.score??0);
    const chips   = [];
    chips.push({val:total,  lbl:'סה"כ שערים',    cls: total>2?'':'warn' });
    chips.push({val:home?.score>0&&away?.score>0?'כן':'לא', lbl:'שתי קבוצות הכניסו', cls: home?.score>0&&away?.score>0?'':''  });
    chips.push({val:stages.find(s=>s.id===7)?`${stages.find(s=>s.id===7).homeCompetitorScore}:${stages.find(s=>s.id===7).awayCompetitorScore}`:'—', lbl:'תוצאה בהפסקה',cls:''});

    html+=`<div class="insights-section"><h4>📊 ניתוח המשחק</h4>
      <div class="insights-grid">
        ${chips.map(c=>`<div class="insight-card ${c.cls}"><div class="ic-value">${c.val}</div><div class="ic-label">${c.lbl}</div></div>`).join('')}
      </div></div>`;
  }

  // Venue
  if (g.venue?.name) {
    html+=`<div style="font-size:12px;color:var(--text-muted);margin-top:14px">📍 ${g.venue.name}${g.venue.cityName?', '+g.venue.cityName:''}</div>`;
  }

  return html;
}

// ─── STANDINGS (ESPN) ─────────────────────────────────────────────────────────
async function loadStandings() {
  const id = S.leagueId || LEAGUES[0].id;
  const c  = document.getElementById('standings-container');
  c.innerHTML='<div class="skeleton-block"></div>';
  setStatus('⏳ טוען טבלה…');
  try {
    const data = await api(`/api/standings?league=${encodeURIComponent(id)}`);
    renderStandings(data);
    setStatus('✅ טבלה עודכנה');
  } catch(e) {
    c.innerHTML=`<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת הטבלה<br><small>${e.message}</small></div>`;
  }
}

function renderStandings(data) {
  const c = document.getElementById('standings-container');
  // ESPN structure: data.children[0].standings.entries
  const entries = data?.children?.[0]?.standings?.entries || data?.standings?.entries || [];

  if (!entries.length) { c.innerHTML='<div class="empty-state"><span class="emoji">📊</span>אין נתוני טבלה זמינים.</div>'; return; }

  const totalRows = entries.length;
  const rows = entries.map((entry, i) => {
    const team = entry.team||{};
    const stats= {};
    (entry.stats||[]).forEach(s=>stats[s.name]=s.value);
    const pos   = stats.rank ?? (i+1);
    const played= stats.gamesPlayed ?? 0;
    const wins  = stats.wins  ?? 0;
    const draws = stats.ties  ?? 0;
    const losses= stats.losses?? 0;
    const gf    = stats.pointsFor ?? 0;
    const ga    = stats.pointsAgainst ?? 0;
    const gd    = stats.pointDifferential ?? (gf-ga);
    const pts   = stats.points ?? 0;
    const gdStr = gd>0?`+${gd}`:String(gd);

    // Form dots — ESPN doesn't provide form, show badge instead
    const note   = entry.note;
    const noteColor = note?.color ? `background:${note.color}22;color:${note.color}` : '';
    const noteBadge = note?.description ? `<span style="font-size:10px;padding:2px 6px;border-radius:10px;${noteColor}">${note.description}</span>` : '';

    let posCls='';
    if(pos<=4) posCls='cl'; else if(pos<=6) posCls='el'; else if(pos>totalRows-3) posCls='rel';

    // ESPN logo URLs are direct
    const logoUrl = team.logos?.[0]?.href || '';

    return `<tr>
      <td class="st-pos ${posCls}">${pos}</td>
      <td><div class="st-team">
        ${logoUrl?`<img class="mini-logo" src="${logoUrl}" alt="${team.displayName}" loading="lazy">`:`<div class="mini-logo" style="display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700">${(team.displayName||'?')[0]}</div>`}
        <div>
          <div>${team.displayName||''}</div>
          <div style="font-size:10px">${noteBadge}</div>
        </div>
      </div></td>
      <td>${played}</td><td>${wins}</td><td>${draws}</td><td>${losses}</td>
      <td>${gf}:${ga}</td>
      <td class="st-gd ${gd>0?'pos':gd<0?'neg':''}">${gdStr}</td>
      <td><strong>${pts}</strong></td>
    </tr>`;
  }).join('');

  c.innerHTML=`
    <table class="standings-table">
      <thead><tr>
        <th>#</th><th style="text-align:right">קבוצה</th>
        <th>מ'</th><th>נ'</th><th>ת'</th><th>ה'</th>
        <th>שערים</th><th>+/-</th><th>נק'</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="display:flex;gap:18px;margin-top:12px;font-size:12px;color:var(--text-muted)">
      <span><span style="color:var(--blue);font-weight:700">■</span> ליגת האלופות</span>
      <span><span style="color:var(--yellow);font-weight:700">■</span> ליגה האירופית</span>
      <span><span style="color:var(--red);font-weight:700">■</span> ירידה</span>
    </div>`;
}

// ─── STATS ────────────────────────────────────────────────────────────────────
async function loadStats() {
  const id   = S.statsLeagueId || LEAGUES[0].id;
  const type = S.statTypeId    || 'goals';
  const c    = document.getElementById('stats-container');
  c.innerHTML='<div class="skeleton-block"></div>';
  setStatus('⏳ טוען סטטיסטיקות…');
  try {
    const [standingsData, leadersData] = await Promise.allSettled([
      api(`/api/standings?league=${encodeURIComponent(id)}`),
      api(`/api/leaders?league=${encodeURIComponent(id)}`)
    ]);
    const standings = standingsData.status==='fulfilled' ? standingsData.value : null;
    const leaders   = leadersData.status==='fulfilled'   ? leadersData.value   : null;
    c.innerHTML=`<div class="stats-grid">${buildLeaders(leaders, type)}${buildTeamStats(standings)}</div>`;
    setStatus('✅ סטטיסטיקות עודכנו');
  } catch(e) {
    c.innerHTML=`<div class="error-state"><span class="emoji">❌</span>שגיאה<br><small>${e.message}</small></div>`;
  }
}

const STAT_LABEL = { goals:'⚽ מלכי שערים', assists:'🎯 בישולים', yellowCards:'🟨 כרטיסים צהובים', redCards:'🟥 כרטיסים אדומים' };

function buildLeaders(data, type) {
  const title = STAT_LABEL[type]||'סטטיסטיקות שחקנים';

  // ESPN leaders structure
  let players = [];
  if (data?.categories) {
    const cat = data.categories.find(c=>c.name?.toLowerCase().includes(type.toLowerCase())) || data.categories[0];
    players = cat?.leaders || [];
  } else if (data?.fallback && data?.standings) {
    // Fallback: extract top scoring teams instead
    return buildTeamStats(data.standings, title);
  }

  if (!players.length) {
    return `<div class="stats-card">
      <h3>${title}</h3>
      <div class="empty-state" style="padding:20px;font-size:13px">
        <span class="emoji" style="font-size:32px">📊</span>
        נתוני שחקנים אינם זמינים לליגה זו ב-ESPN.<br>
        <small style="color:var(--text-muted)">נסה ליגה אחרת.</small>
      </div>
    </div>`;
  }

  const rows = players.slice(0,15).map((p,i)=>{
    const athlete = p.athlete||{};
    const team    = p.team||{};
    const val     = p.value??p.statistics?.[0]?.value??0;
    const photo   = athlete.headshot?.href || `https://a.espncdn.com/i/headshots/soccer/players/full/${athlete.id}.png`;
    return `<div class="scorer-row" style="cursor:pointer" onclick="openPlayerModal365(${athlete.id},'${esc(athlete.displayName||athlete.fullName||'')}')">
      <span class="scorer-rank">${i+1}</span>
      <img class="player-thumb" src="${photo}" alt="${athlete.displayName||''}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">
      <div class="player-thumb-ph" style="display:none">🧑</div>
      <div style="flex:1;min-width:0">
        <div class="scorer-name">${athlete.displayName||athlete.fullName||'–'}</div>
        <div class="scorer-team">${team.displayName||team.abbreviation||''}</div>
      </div>
      <span class="scorer-value">${Math.round(val)}</span>
    </div>`;
  }).join('');

  return `<div class="stats-card"><h3>${title}</h3>${rows}</div>`;
}

function buildTeamStats(data, titleOverride='') {
  const title = titleOverride || '📈 דירוג קבוצות';
  const entries = data?.children?.[0]?.standings?.entries || data?.standings?.entries || [];
  if (!entries.length) return `<div class="stats-card"><h3>${title}</h3><div class="empty-state" style="padding:20px">אין נתונים</div></div>`;

  const sorted = [...entries].sort((a,b)=>{
    const gf = e => (e.stats||[]).find(s=>s.name==='pointsFor')?.value||0;
    return gf(b)-gf(a);
  }).slice(0,12);

  const maxGF = Math.max(...sorted.map(e=>(e.stats||[]).find(s=>s.name==='pointsFor')?.value||0),1);

  const items = sorted.map((entry,i)=>{
    const team = entry.team||{};
    const stats={};
    (entry.stats||[]).forEach(s=>stats[s.name]=s.value);
    const gf = stats.pointsFor ?? 0;
    const ga = stats.pointsAgainst ?? 0;
    const pl = stats.gamesPlayed ?? 1;
    const avg= (gf/pl).toFixed(1);
    const pct= Math.round((gf/maxGF)*100);
    const logo= team.logos?.[0]?.href||'';
    return `<div class="team-bar-row">
      <div class="tbr-top">
        <span style="color:var(--text-muted);font-size:11px;min-width:18px">${i+1}</span>
        ${logo?`<img class="mini-logo" src="${logo}" alt="${team.displayName}" loading="lazy">`:`<div class="mini-logo" style="display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700">${(team.displayName||'?')[0]}</div>`}
        <span style="flex:1;font-size:13px;font-weight:600">${team.displayName||''}</span>
        <span style="color:var(--green);font-weight:700;font-size:14px">${gf}</span>
        <span style="color:var(--text-muted);font-size:11px">(-${ga})</span>
        <span style="color:var(--text-muted);font-size:11px;margin-right:6px">${avg}/מש'</span>
      </div>
      <div class="tbr-bar"><div class="tbr-fill" style="width:${pct}%"></div></div>
    </div>`;
  }).join('');

  return `<div class="stats-card"><h3>${title}</h3>
    <div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">ירוק = שערים שנכנסו · אפור = ספוגו</div>
    ${items}</div>`;
}

// ─── PLAYER MODAL ─────────────────────────────────────────────────────────────
async function openPlayerModal365(playerId, playerName) {
  const modal=document.getElementById('modal'), body=document.getElementById('modal-body');
  modal.classList.remove('hidden');
  body.innerHTML='<div class="skeleton-block" style="height:250px"></div>';
  try {
    const data = await api(`/api/player?playerId=${playerId}`);
    body.innerHTML = buildPlayerModal365(data, {playerId, playerName});
  } catch(e) {
    body.innerHTML=`<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת פרטי שחקן<br><small>${e.message}</small></div>`;
  }
}

function buildPlayerModal365(data, meta) {
  const p = data?.athlete || data?.player || {};
  const name     = p?.name || meta.playerName;
  const position = p?.position?.name || '';
  const team     = p?.competitor?.name || '';
  const country  = p?.country?.name || '';
  const photo    = playerImg(p?.id||meta.playerId, p?.imageVersion||1);
  const sStats   = p?.statistics || [];

  return `<div class="player-modal-header">
    <img class="player-modal-photo" src="${photo}" alt="${name}" loading="lazy" onerror="this.src='';this.style.background='var(--bg4)'">
    <div class="player-modal-info">
      <div class="player-modal-name">${name}</div>
      <div class="player-modal-meta">
        ${position?`<span class="player-meta-tag">🏃 ${position}</span>`:''}
        ${team    ?`<span class="player-meta-tag">🏟 ${team}</span>`:''}
        ${country ?`<span class="player-meta-tag">🌍 ${country}</span>`:''}
      </div>
    </div>
  </div>
  ${sStats.length
    ? `<div class="stat-chips">${sStats.slice(0,6).map(s=>`<div class="stat-chip"><div class="sc-val">${s.value??0}</div><div class="sc-lbl">${s.name||''}</div></div>`).join('')}</div>`
    : `<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:20px">אין סטטיסטיקות עונה זמינות</p>`}
  <p style="font-size:11px;color:var(--text-muted);margin-top:14px">מקור: 365scores.com</p>`;
}

// ─── NEWS ─────────────────────────────────────────────────────────────────────
async function loadNews() {
  const c = document.getElementById('news-container');
  c.innerHTML='<div class="skeleton-block"></div>';
  setStatus('⏳ טוען חדשות…');
  try {
    const data = await api('/api/news');
    const arts  = data?.articles||[];
    if (!arts.length) { c.innerHTML='<div class="empty-state"><span class="emoji">📰</span>לא נמצאו חדשות.</div>'; return; }
    c.innerHTML=`<div class="news-grid">
      ${arts.map(a=>`<a class="news-card" href="${a.link}" target="_blank" rel="noopener noreferrer">
        ${a.image
          ?`<img class="news-img" src="${a.image}" alt="${a.title}" loading="lazy" onerror="this.nextElementSibling.style.display='flex';this.remove()"><div class="news-img-ph" style="display:none">⚽</div>`
          :`<div class="news-img-ph">⚽</div>`}
        <div class="news-body">
          ${a.category?`<div class="news-cat">${a.category}</div>`:''}
          <div class="news-title">${a.title}</div>
          <div class="news-foot">sport5.co.il</div>
        </div>
      </a>`).join('')}
    </div>
    <p style="font-size:12px;color:var(--text-muted);margin-top:14px;text-align:center">
      מקור: <a href="https://www.sport5.co.il" target="_blank" rel="noopener" style="color:var(--accent)">sport5.co.il</a> · מתעדכן כל 5 דקות
    </p>`;
    setStatus('✅ חדשות עודכנו');
  } catch(e) {
    c.innerHTML=`<div class="error-state"><span class="emoji">❌</span>שגיאה בטעינת חדשות<br><small>${e.message}</small></div>`;
  }
}

// ─── SEARCH ───────────────────────────────────────────────────────────────────
let searchTimer=null;

function initSearch() {
  const inp=document.getElementById('search-input');
  const clr=document.getElementById('search-clear');
  const res=document.getElementById('search-results');

  inp.addEventListener('input',()=>{
    const q=inp.value.trim();
    clr.classList.toggle('hidden',!q);
    if(!q){ res.classList.add('hidden'); return; }
    clearTimeout(searchTimer);
    searchTimer=setTimeout(()=>doSearch(q), 320);
  });
  clr.addEventListener('click',()=>{ inp.value=''; clr.classList.add('hidden'); res.classList.add('hidden'); inp.focus(); });
  document.addEventListener('click', e=>{ if(!document.getElementById('search-wrap').contains(e.target)) res.classList.add('hidden'); });
  inp.addEventListener('focus', ()=>{ if(inp.value.trim()) res.classList.remove('hidden'); });
}

async function doSearch(q) {
  const res=document.getElementById('search-results');
  res.classList.remove('hidden');
  res.innerHTML='<div class="search-loading">מחפש…</div>';
  try {
    const data=await api(`/api/search?q=${encodeURIComponent(q)}`);
    renderSearchResults(data.results||[]);
  } catch(e) { res.innerHTML=`<div class="search-no-result">שגיאה: ${e.message}</div>`; }
}

function renderSearchResults(results) {
  const res=document.getElementById('search-results');
  if(!results.length){ res.innerHTML='<div class="search-no-result">לא נמצאו תוצאות.</div>'; return; }

  const teams  = results.filter(r=>r.type==='team');
  const players= results.filter(r=>r.type==='player');
  const comps  = results.filter(r=>r.type==='competition');
  let html='';

  if(teams.length) {
    html+=`<div class="search-section-title">⚽ קבוצות</div>`;
    html+=teams.map(t=>`<div class="search-item" onclick="closeSearch()">
      ${imgHtml(teamImg(t.id,t.imageVersion), t.name,'si-photo','si-placeholder','⚽')}
      <div class="si-info"><div class="si-name">${t.name}</div><div class="si-sub">${t.country||''} ${sportIcon(t.sportId)}</div></div>
      <span class="si-badge badge-team">קבוצה</span>
    </div>`).join('');
  }
  if(players.length) {
    html+=`<div class="search-section-title">🏃 שחקנים</div>`;
    html+=players.map(p=>`<div class="search-item" onclick="closeSearch();openPlayerModal365(${p.id},'${esc(p.name)}')">
      ${imgHtml(playerImg(p.id,p.imageVersion), p.name,'si-photo','si-placeholder','🧑')}
      <div class="si-info"><div class="si-name">${p.name}</div><div class="si-sub">${p.team||''} · ${p.position||''}</div></div>
      <span class="si-badge badge-player">שחקן</span>
    </div>`).join('');
  }
  if(comps.length) {
    html+=`<div class="search-section-title">🏆 ליגות</div>`;
    html+=comps.map(c=>`<div class="search-item" onclick="closeSearch()">
      ${imgHtml(compImg(c.id,c.imageVersion), c.name,'si-photo','si-placeholder','🏆')}
      <div class="si-info"><div class="si-name">${c.name}</div><div class="si-sub">${c.country||''} ${sportIcon(c.sportId)}</div></div>
      <span class="si-badge badge-competition">ליגה</span>
    </div>`).join('');
  }
  res.innerHTML=html;
}

function closeSearch() {
  document.getElementById('search-results').classList.add('hidden');
  document.getElementById('search-input').value='';
  document.getElementById('search-clear').classList.add('hidden');
}
