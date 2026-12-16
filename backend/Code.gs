/**
 * Nutrition dashboard backend.
 * Reads: month tabs like "October 2026" (food log),
 * and "Weight Log". New month tabs are picked up automatically.
 */
const CONFIG = {
  SHEET_ID: PropertiesService.getScriptProperties().getProperty('SHEET_ID'),
  WEIGHT_TAB: 'Weight Log',
  // Secret key required in the URL (the web app is public so it can be embedded):
  TOKEN: PropertiesService.getScriptProperties().getProperty('API_TOKEN'),
  // Defaults only. Change them from the cog on the dashboard (saved settings win).
  // The calorie target is calculated from the macros: 4 kcal/g protein and carbs, 9 kcal/g fat.
  DEFICIT: 500,    // daily deficit target (baseline = calorie target + deficit)
  // Targets saved in the cog before dated history existed are treated as starting on this date:
  SAVED_SETTINGS_FROM: '2026-12-13',
  // Daily macro targets (grams):
  TARGETS: { protein: 200, carbs: 185, fat: 65 },
  HEALTH_TAB: 'Health',
  BP_TAB: 'Blood Pressure',
  // Workout schedule: leave both blank if it is a tab in this same spreadsheet (auto-detected).
  WORKOUT_SHEET_ID: '', // only if the schedule is in a different spreadsheet (ID from its URL)
  WORKOUT_TAB: '',      // optional exact tab name (e.g. 'Workouts'); blank = auto-detect
  STEP_GOAL: 8000 // daily step goal
};

function doGet() { return json_({ok:false,error:'Use POST'}); }
function json_(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (!CONFIG.TOKEN || req.token !== CONFIG.TOKEN) return json_({ok:false,error:'Not authorized'});
    let data;
    if (req.action === 'getData') data = getData();
    else if (req.action === 'getWorkoutData') data = getWorkoutData_();
    else if (req.action === 'saveWorkoutResult') data = saveWorkoutResult_(req.value);
    else if (req.action === 'saveSettings') data = saveSettings(req.value);
    else if (req.action === 'deleteSettingsEntry') data = deleteSettingsEntry(req.value);
    else return json_({ok:false,error:'Unknown action'});
    return json_({ok:true,data:data === undefined ? null : data});
  } catch (err) { return json_({ok:false,error:'Request failed: '+err.message}); }
}

function num_(v) {
  const n = parseFloat(String(v).replace(/,/g, ''));
  return isNaN(n) ? 0 : n;
}

function day_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  return String(v || '').trim().slice(0, 10);
}

function getData() {
  const ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
  const tz = ss.getSpreadsheetTimeZone();

  // Goal and baseline come from CONFIG (no Summary tab needed)
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const hist = getHistory_();
  const st = settingsFor_(hist, today);
  const goal = st.calories, baseline = st.baseline;

  // Food log: every tab named like "October 2026". Columns are found by header name
  // (so columns can be added or reordered); falls back to the original A-I positions.
  const entries = [];
  ss.getSheets().forEach(sh => {
    if (!/^[A-Za-z]+ \d{4}$/.test(sh.getName())) return;
    const rows = sh.getDataRange().getValues();
    if (!rows.length) return;
    const head = rows[0].map(h => typeof h === 'string' ? h.toLowerCase() : '');
    const ix = (re, fb) => { const k = head.findIndex(h => re.test(h)); return k < 0 ? fb : k; };
    const fatCol = head.findIndex(h => /fat/.test(h) && !/sat|trans|poly|mono/.test(h));
    const col = {
      d: ix(/date/, 0), cat: ix(/categ|meal/, 1), food: ix(/food|descr/, 2), kcal: ix(/calor|kcal/, 3),
      p: ix(/protein/, 4), c: ix(/carb/, 5), f: fatCol < 0 ? 6 : fatCol, photo: ix(/photo|link/, 7), notes: ix(/note/, 8)
    };
    const val = (row, k) => k >= 0 ? num_(row[k]) : 0;
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const d = day_(row[col.d], tz);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || row[col.kcal] === '') continue;
      const photo = String(row[col.photo] || '');
      entries.push({
        d: d, cat: String(row[col.cat]), food: String(row[col.food]),
        kcal: val(row, col.kcal), p: val(row, col.p), c: val(row, col.c), f: val(row, col.f),
        photo: /^https?:/.test(photo) ? photo : '', notes: String(row[col.notes] || '')
      });
    }
  });

  // Weight log
  const weights = [];
  const wsh = ss.getSheetByName(CONFIG.WEIGHT_TAB);
  if (wsh) {
    const rows = wsh.getDataRange().getValues();
    for (let r = 1; r < rows.length; r++) {
      const d = day_(rows[r][0], tz), w = num_(rows[r][2]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && w > 0) weights.push({ d: d, w: w, notes: String(rows[r][4] || '') });
    }
    weights.sort((a, b) => a.d < b.d ? -1 : 1);
  }

  // Steps from the "Health" tab (synced by Meta Muse). Columns are found by header
  // name ("Date", "Steps"); falls back to columns A and B.
  const health = [];
  const hsh = ss.getSheetByName(CONFIG.HEALTH_TAB);
  if (hsh) {
    const rows = hsh.getDataRange().getValues();
    const head = (rows[0] || []).map(h => String(h).toLowerCase());
    let dc = head.findIndex(h => h.indexOf('date') >= 0), sc = head.findIndex(h => h.indexOf('step') >= 0);
    if (dc < 0) dc = 0;
    if (sc < 0) sc = 1;
    for (let r = 1; r < rows.length; r++) {
      const d = day_(rows[r][dc], tz);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) health.push({ d: d, steps: num_(rows[r][sc]) });
    }
  }

  // Blood pressure readings (columns found by header: Date, Time, Systolic, Diastolic, Pulse)
  const bp = [];
  const bsh = ss.getSheetByName(CONFIG.BP_TAB);
  if (bsh) {
    const rng = bsh.getDataRange(), rows = rng.getValues(), disp = rng.getDisplayValues();
    const head = (rows[0] || []).map(h => String(h).toLowerCase());
    const col = (re, fb) => { const i = head.findIndex(h => re.test(h)); return i < 0 ? fb : i; };
    const dc = col(/date/, 0), tc = col(/time/, 1), sc = col(/sys/, 2), ic = col(/dia/, 3), pc = col(/pulse|heart|bpm/, 4);
    for (let r = 1; r < rows.length; r++) {
      const d = day_(rows[r][dc], tz), sys = num_(rows[r][sc]), dia = num_(rows[r][ic]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && sys > 0 && dia > 0) {
        bp.push({ d: d, t: String(disp[r][tc] || '').trim(), s: sys, di: dia, pulse: num_(rows[r][pc]) });
      }
    }
  }

  let workouts = [], workoutErr = '';
  try { workouts = readWorkouts_(ss, tz); } catch (e) { workoutErr = String(e && e.message || e); }

  return {
    today: today,
    history: hist.map(withCalc_), defaults: defaults_(),
    goal: goal, baseline: baseline, deficitTarget: st.deficit,
    targets: { protein: st.protein, carbs: st.carbs, fat: st.fat }, settings: st,
    entries: entries, weights: weights,
    health: health, stepGoal: st.steps,
    bp: bp, workouts: workouts, workoutErr: workoutErr
  };
}

// ---- Settings: a dated history, so changing targets never rewrites past days ----
// Each saved entry applies from its "from" date onward. A day is judged against the
// latest entry whose date is on or before that day.
const LIMITS_ = { deficit: [-1500, 3000], protein: [0, 600], carbs: [0, 1000], fat: [0, 400], steps: [0, 100000] };
const EPOCH_ = '1970-01-01';

function defaults_() {
  return { deficit: CONFIG.DEFICIT, protein: CONFIG.TARGETS.protein, carbs: CONFIG.TARGETS.carbs, fat: CONFIG.TARGETS.fat, steps: CONFIG.STEP_GOAL };
}

// Returns the five validated numbers from o, or null if any is missing or out of range.
function clean_(o) {
  const out = {};
  const ok = Object.keys(LIMITS_).every(k => {
    const v = o ? o[k] : null;
    if (typeof v !== 'number' || !isFinite(v) || v < LIMITS_[k][0] || v > LIMITS_[k][1]) return false;
    out[k] = v; return true;
  });
  return ok ? out : null;
}

function withCalc_(e) {
  const c = 4 * e.protein + 4 * e.carbs + 9 * e.fat; // calorie target always matches the macros
  return Object.assign({}, e, { calories: c, baseline: c + e.deficit });
}

function settingsFor_(hist, d) {
  let r = hist[0];
  hist.forEach(h => { if (h.from <= d) r = h; });
  return withCalc_(r);
}

function getHistory_() {
  const props = PropertiesService.getScriptProperties();
  let hist = null;
  try { hist = JSON.parse(props.getProperty('settingsHistory') || 'null'); } catch (e) {}
  if (Array.isArray(hist)) {
    hist = hist.filter(h => h && /^\d{4}-\d{2}-\d{2}$/.test(h.from) && clean_(h)).sort((a, b) => a.from < b.from ? -1 : 1);
    if (hist.length) return hist;
  }
  // First run: the targets in CONFIG apply from the start; anything saved in the cog
  // before history existed applies from CONFIG.SAVED_SETTINGS_FROM.
  const base = clean_(defaults_());
  hist = [Object.assign({ from: EPOCH_ }, base)];
  let legacy = null;
  try { legacy = clean_(Object.assign(defaults_(), JSON.parse(props.getProperty('settings') || '{}'))); } catch (e) {}
  if (legacy && JSON.stringify(legacy) !== JSON.stringify(base)) hist.push(Object.assign({ from: CONFIG.SAVED_SETTINGS_FROM }, legacy));
  props.setProperty('settingsHistory', JSON.stringify(hist));
  return hist;
}

function saveSettings(input) {
  const e = {};
  Object.keys(LIMITS_).forEach(k => {
    const raw = input ? input[k] : null;
    const v = (raw === '' || raw === null || raw === undefined) ? NaN : Math.round(Number(raw));
    if (!isFinite(v) || v < LIMITS_[k][0] || v > LIMITS_[k][1]) {
      throw new Error('Check the value for ' + k + ' (allowed ' + LIMITS_[k][0] + ' to ' + LIMITS_[k][1] + ')');
    }
    e[k] = v;
  });
  let from = String(input && input.effectiveFrom || '').trim();
  if (!from) from = Utilities.formatDate(new Date(), SpreadsheetApp.openById(CONFIG.SHEET_ID).getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from <= EPOCH_) throw new Error('Pick a valid effective date');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const hist = getHistory_().filter(h => h.from !== from);
    hist.push(Object.assign({ from: from }, e));
    hist.sort((a, b) => a.from < b.from ? -1 : 1);
    PropertiesService.getScriptProperties().setProperty('settingsHistory', JSON.stringify(hist));
    return hist.map(withCalc_);
  } finally { lock.releaseLock(); }
}

function deleteSettingsEntry(from) {
  if (from === EPOCH_) throw new Error('The starting targets cannot be removed');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const hist = getHistory_().filter(h => h.from !== from);
    PropertiesService.getScriptProperties().setProperty('settingsHistory', JSON.stringify(hist));
    return hist.map(withCalc_);
  } finally { lock.releaseLock(); }
}

// ---- Workout schedule ----
const MONTHS_ = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function parseDate_(v, display, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  const s = String(display || v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  m = s.match(/([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MONTHS_[m[1].toLowerCase()]) {
    return m[3] + '-' + ('0' + MONTHS_[m[1].toLowerCase()]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
  }
  return '';
}

// Finds the header row in the top of a sheet. Returns { row, kind } or null.
//   kind 'ex'  = one row per exercise (Date, Session, Type, Exercise, Sets, Warm-up, Notes)
//   kind 'old' = one row per day (Date, ..., Main Lifts, ...Warm-up columns, Accessories)
function probeWorkoutHeader_(sh) {
  const rows = Math.min(15, sh.getMaxRows()), cols = Math.min(14, sh.getMaxColumns());
  const top = sh.getRange(1, 1, rows, cols).getDisplayValues();
  for (let r = 0; r < top.length; r++) {
    const cells = top[r].map(c => String(c).toLowerCase().trim());
    if (!cells.some(c => c === 'date')) continue;
    if (cells.some(c => c.indexOf('exercise') >= 0)) return { row: r, kind: 'ex' };
    if (cells.some(c => c.indexOf('main lifts') >= 0)) return { row: r, kind: 'old' };
  }
  return null;
}

function readWorkouts_(ss, tz) {
  const wss = CONFIG.WORKOUT_SHEET_ID ? SpreadsheetApp.openById(CONFIG.WORKOUT_SHEET_ID) : ss;
  const cands = CONFIG.WORKOUT_TAB ? [wss.getSheetByName(CONFIG.WORKOUT_TAB)].filter(Boolean) : wss.getSheets();
  let pick = null;
  for (let i = 0; i < cands.length; i++) {
    const h = probeWorkoutHeader_(cands[i]);
    if (!h) continue;
    if (h.kind === 'ex') { pick = { sh: cands[i], h: h }; break; }   // new layout wins
    if (!pick) pick = { sh: cands[i], h: h };
  }
  if (!pick) return [];
  const rng = pick.sh.getDataRange(), vals = rng.getValues(), disp = rng.getDisplayValues();
  const head = disp[pick.h.row].map(c => String(c).toLowerCase().trim());
  const find = re => head.findIndex(c => re.test(c));
  return pick.h.kind === 'ex' ? readExerciseRows_(vals, disp, head, pick.h.row, find, tz)
                              : readDayRows_(vals, disp, head, pick.h.row, find, tz);
}

function readExerciseRows_(vals, disp, head, hr, find, tz) {
  const dc = find(/^date$/), sc = find(/session|workout/), tc = find(/^type$/), ec = find(/exercise/),
        stc = find(/^sets/), wc = find(/warm/), nc = find(/note|instruction/);
  const byDate = {}, order = [];
  let lastD = '';
  for (let r = hr + 1; r < vals.length; r++) {
    const name = String(disp[r][ec] || '').trim();
    if (!name) continue;
    const d = parseDate_(vals[r][dc], disp[r][dc], tz) || lastD;   // blank date = same day as the row above
    if (!d) continue;
    lastD = d;
    if (!byDate[d]) { byDate[d] = { d: d, session: '', ex: [] }; order.push(d); }
    const w = byDate[d];
    const session = sc >= 0 ? String(disp[r][sc] || '').trim() : '';
    if (session && !w.session) w.session = session;
    const type = tc >= 0 ? String(disp[r][tc] || '').trim() : '';
    w.ex.push({
      name: name,
      type: /^acc/i.test(type) ? 'Accessory' : 'Main',
      sets: stc >= 0 ? String(disp[r][stc] || '').trim() : '',
      warm: wc >= 0 ? String(disp[r][wc] || '').trim() : '',
      notes: nc >= 0 ? String(disp[r][nc] || '').trim() : ''
    });
  }
  return order.sort().map(d => byDate[d]);
}

// Older one-row-per-day layout (Starting Strength tab)
function readDayRows_(vals, disp, head, hr, find, tz) {
  const dc = find(/^date$/), kc = find(/^day$/), tc = find(/type/), mc = find(/main lifts/), ac = find(/accessor/);
  const warmCols = [];
  head.forEach((c, i) => { if (/warm/.test(c)) warmCols.push(i); });
  const out = [];
  for (let r = hr + 1; r < vals.length; r++) {
    const d = parseDate_(vals[r][dc], disp[r][dc], tz);
    if (!d) continue;
    out.push({
      d: d,
      day: kc >= 0 ? String(disp[r][kc]).trim() : '',
      type: tc >= 0 ? String(disp[r][tc]).trim() : '',
      main: String(disp[r][mc] || '').trim(),
      warm: warmCols.map(c => String(disp[r][c] || '').trim()).filter(Boolean),
      acc: ac >= 0 ? String(disp[r][ac] || '').trim() : ''
    });
  }
  out.sort((a, b) => a.d < b.d ? -1 : 1);
  return out;
}

// Workout companion: append-only schema, with one explicitly saved result per date.
// This tab never matches the existing workout-plan or nutrition-tab detectors.
const RESULT_TAB_ = 'Workout Results';
const RESULT_HEAD_ = ['Workout date','Session','Actual performance','Session notes','Status','Updated at','Result JSON','Revision'];

function resultSheet_(ss, create) {
  let sh = ss.getSheetByName(RESULT_TAB_);
  if (!sh && create) {
    sh = ss.insertSheet(RESULT_TAB_);
    sh.getRange(1,1,1,RESULT_HEAD_.length).setValues([RESULT_HEAD_]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setColumnWidth(3,420);
    sh.setColumnWidth(4,280);
  }
  if (sh && sh.getRange(1,1,1,RESULT_HEAD_.length).getDisplayValues()[0].some((v,i)=>v!==RESULT_HEAD_[i]))
    throw Error('Workout Results tab already exists with a different schema; nothing was changed.');
  return sh;
}

function resultRows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,RESULT_HEAD_.length).getDisplayValues();
}

function getWorkoutData_() {
  const ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
  const tz = ss.getSpreadsheetTimeZone();
  const results = resultRows_(resultSheet_(ss,false)).filter(r=>r[0]).map(r=>{
    const result = JSON.parse(r[6]);
    return Object.assign(result,{d:r[0],revision:r[7],updated:r[5]});
  });
  return {today:Utilities.formatDate(new Date(),tz,'yyyy-MM-dd'),workouts:readWorkouts_(ss,tz),results:results};
}

function resultText_(v,max) {
  if (typeof v !== 'string' || v.length > max) throw Error('Invalid workout text');
  return v;
}

function safeCell_(v) {
  return /^[\s]*[=+\-@]/.test(v) ? "'" + v : v;
}

function saveWorkoutResult_(v) {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v.d) || isNaN(Date.parse(v.d)) ||
      new Date(v.d+'T00:00:00Z').toISOString().slice(0,10)!==v.d) throw Error('Invalid workout date');
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(v.revision) ||
      typeof v.baseRevision !== 'string' || v.baseRevision.length>80 ||
      !Array.isArray(v.ex) || !v.ex.length || v.ex.length>60) throw Error('Invalid workout result');
  const result = {d:v.d,session:resultText_(v.session,300),notes:resultText_(v.notes,4000),ex:[]};
  result.ex = v.ex.map(e=>{
    if (!e || !Array.isArray(e.sets) || e.sets.length>40) throw Error('Invalid sets');
    return {name:resultText_(e.name,300),prescription:resultText_(e.prescription,1000),notes:resultText_(e.notes,2000),
      sets:e.sets.map(s=>{
        if (!s || typeof s.done!=='boolean') throw Error('Invalid set');
        return {weight:resultText_(s.weight,60),reps:resultText_(s.reps,100),done:s.done};
      })};
  });
  const all = result.ex.flatMap(e=>e.sets);
  result.status = all.length && all.every(s=>s.done) ? 'Complete' : 'Partial';
  const json = JSON.stringify(result);
  if (json.length>45000) throw Error('Workout result is too large');
  const summary = result.ex.map(e=>e.name+' — planned: '+(e.prescription||'not specified')+'\n'+
    e.sets.map((s,i)=>'  '+(i+1)+'. '+(s.weight||'—')+' x '+(s.reps||'—')+' '+(s.done?'[done]':'[not completed]')).join('\n')+
    (e.notes?'\n  Notes: '+e.notes:'')).join('\n\n');
  if (summary.length>45000) throw Error('Workout summary is too large');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
    const sh = resultSheet_(ss,true);
    const rows = resultRows_(sh);
    const matches = rows.map((r,i)=>r[0]===v.d?i:-1).filter(i=>i>=0);
    if (matches.length>1) throw Error('Duplicate result dates exist. Nothing was changed.');
    const idx = matches.length ? matches[0] : -1;
    const oldRev = idx<0?'':rows[idx][7];
    if (oldRev===v.revision) return Object.assign(JSON.parse(rows[idx][6]),{revision:oldRev,updated:rows[idx][5]});
    if (oldRev!==v.baseRevision) throw Error('CONFLICT: a newer workout exists. Refresh and compare before saving.');
    const updated = new Date().toISOString();
    sh.getRange(idx<0?sh.getLastRow()+1:idx+2,1,1,RESULT_HEAD_.length).setNumberFormat('@').setValues([[
      v.d,safeCell_(result.session),safeCell_(summary),safeCell_(result.notes),result.status,updated,json,v.revision
    ]]);
    SpreadsheetApp.flush();
    return Object.assign(result,{revision:v.revision,updated:updated});
  } finally { lock.releaseLock(); }
}
