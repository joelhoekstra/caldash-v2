'use strict';
const ENDPOINT='https://script.google.com/macros/s/AKfycbzjnsLTWRSTmaGGdMbbCLzt30RbV19kLw9-cwlMSu9nRygzW66gIbDZfb0S2hgZK6MG/exec';
const NS='caldash-workouts:';
const $=id=>document.getElementById(id);
const read=(k,fallback)=>{try{return JSON.parse(localStorage.getItem(NS+k))??fallback}catch{return fallback}};
const write=(k,v)=>{try{localStorage.setItem(NS+k,JSON.stringify(v));return true}catch{return false}};
const erase=k=>{try{localStorage.removeItem(NS+k)}catch{}};
const clone=x=>JSON.parse(JSON.stringify(x));
const rev=()=>crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const localToday=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const formatDate=d=>new Date(d+'T12:00:00').toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
const norm=s=>String(s||'').trim().toLowerCase();
const node=(tag,cls,txt)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(txt!==undefined)el.textContent=txt;return el};
let token=read('token',''), cache=read('cache',null), drafts=read('drafts',{}), date='', active=null;
let busy=false, saving=false, supportsSync=false, localOK=true, message='', requestCounter=0, timerEnd=Number(read('timer',0))||0, timerInterval;
let focusedLift='', timerLift=String(read('timer-lift','')), timerReady=false, autoRest=read('auto-rest',false)===true;
const restPrefs=read('rest-prefs',{})||{}, restOptions=[60,90,120,180,300];
let historyRows=[],historyFocus=null;
function planList(){return cache?.workouts||[]}
function results(){return cache?.results||[]}
function currentServer(d){return results().find(x=>x.d===d)}
function planFor(d){return planList().find(x=>x.d===d)}
function currentToday(){return cache?.today||localToday()}
function persist(){localOK=write('drafts',drafts);return localOK}
function cacheStore(){if(!write('cache',cache))message='Workout data loaded, but device storage is unavailable.'}
async function call(action,value,t=token){
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),26000);
  try{
    const r=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({action,value,token:t}),credentials:'omit',cache:'no-store',signal:ctrl.signal});
    if(!r.ok)throw Error('Server HTTP '+r.status);
    const j=await r.json();if(!j.ok)throw Error(j.error||'Request failed');return j.data;
  }finally{clearTimeout(timer)}
}
function parsePrescription(t){
  const text=String(t||'').trim();
  const m=text.match(/^(?:(\d+(?:\.\d+)?\s*(?:lbs?|kg))\s+)?(\d+)\s*[x×]\s*(\d+(?:\s*[-–]\s*\d+)?(?:\s*(?:s|sec|seconds|min))?)(?:\s*(?:per side|each))?$/i);
  const count=m?Math.min(40,Math.max(1,Number(m[2]))):1;
  return Array.from({length:count},()=>({weight:m?.[1]||'',reps:m?.[3]||'',done:false}));
}
function normalize(p){
  if(!p)return [];
  if(Array.isArray(p.ex))return p.ex.map(e=>({name:String(e.name||''),type:e.type||'',sets:String(e.sets||''),warm:String(e.warm||''),notes:String(e.notes||'')}));
  const list=(raw,type)=>String(raw||'').split(',').map(x=>x.trim()).filter(Boolean).map(s=>{
    const m=s.match(/^(.*?)\s+((?:\d+(?:\.\d+)?\s*(?:lbs?|kg)\s+)?\d+\s*[x×]\s*[\d-]+)$/i);
    const name=m?m[1]:s;
    return {name,type,sets:m?m[2]:'',warm:(p.warm||[]).filter(w=>norm(w).startsWith(norm(name)+' ' )||norm(w).startsWith(norm(name)+'(')).join(', '),notes:''};
  });
  return [...list(p.main,'Main'),...list(p.acc,'Accessory')];
}
function fresh(d){
  const server=currentServer(d), plan=planFor(d);
  if(server)return {...clone(server),baseRevision:server.revision,dirty:false};
  if(!plan)return null;
  return {d,session:plan.session||plan.type||'Workout',notes:'',baseRevision:'',revision:'',dirty:false,ex:normalize(plan).map(e=>({name:e.name,prescription:e.sets,notes:'',sets:parsePrescription(e.sets)}))};
}
function selectDate(d){if(d!==date)focusedLift='';date=d;active=drafts[d]||fresh(d);render()}
function markDirty(){if(!active)return;active.dirty=true;active.revision=rev();drafts[date]=active;persist();renderStatus();renderProgress()}
function renderStatus(){
  $('banner').textContent=message;
  const remote=currentServer(date);
  const conflict=active?.dirty&&remote?.revision&&active.baseRevision!==remote.revision&&active.revision!==remote.revision;
  $('compare').hidden=!conflict;
  $('save').disabled=saving||!active||!active.dirty||!supportsSync||!!conflict;
  $('save').textContent=saving?'Saving…':'Save workout to sheet';
  $('save-state').textContent=!active?'':!localOK?'Device storage failed — save online before leaving.':conflict?'A newer sheet version exists. Your draft is still on this device.':active.dirty?(supportsSync?'Draft saved on this device · not yet synced':'Draft saved on this device · sync unavailable'):active.revision?'Saved to sheet':'Changes will be saved on this device as you log.';
}
function renderProgress(){
  if(!active)return;
  const all=active.ex.flatMap(e=>e.sets), done=all.filter(s=>s.done).length, pct=all.length?Math.round(done*100/all.length):0;
  $('progress-label').textContent=done+' of '+all.length+' working sets';
  $('progress-pct').textContent=pct+'%';$('progress-bar').style.width=pct+'%';
  document.querySelectorAll('[data-ex-index]').forEach(el=>{const e=active.ex[Number(el.dataset.exIndex)];if(!e)return;const n=e.sets.filter(s=>s.done).length;el.querySelector('.checkcount').textContent=n+'/'+e.sets.length;el.classList.toggle('done',e.sets.length>0&&n===e.sets.length)});
}
function historyText(e){
  return e.sets.filter(s=>s.done).map(s=>[s.weight,s.reps].filter(Boolean).join(' × ')||'Completed').join(' · ');
}
// History is based only on confirmed logged sets, never on uncompleted prescriptions.
function priorLiftHistory(name,before=date){
  return [...results()].filter(r=>r.d<before).sort((a,b)=>b.d.localeCompare(a.d)).flatMap(r=>{
    const matches=(r.ex||[]).filter(e=>norm(e.name)===norm(name)&&Array.isArray(e.sets)&&e.sets.some(s=>s.done));
    return matches.map(ex=>({d:r.d,session:r.session||'Workout',ex}));
  });
}
function openLiftHistory(name,trigger){
  historyFocus=trigger;historyRows=priorLiftHistory(name);
  $('lift-history-title').textContent=name;
  const filter=$('history-session');filter.replaceChildren();
  const all=node('option','','All sessions');all.value='';filter.append(all);
  [...new Set(historyRows.map(r=>r.session))].sort().forEach(session=>{const opt=node('option','',session);opt.value=session;filter.append(opt)});
  $('history-count').value=['5','10','20'].includes(String(read('history-count',5)))?String(read('history-count',5)):'5';
  renderLiftHistory();$('lift-history').showModal();
}
function renderLiftHistory(){
  const filter=$('history-session').value, limit=Number($('history-count').value)||5;
  const all=historyRows.filter(r=>!filter||r.session===filter), rows=all.slice(0,limit);
  $('history-summary').textContent=rows.length?'Showing '+rows.length+' of '+all.length+' earlier logged '+(all.length===1?'session':'sessions')+' · before '+formatDate(date):'No completed sets logged for this lift before '+formatDate(date)+'.';
  const list=$('lift-history-list');list.replaceChildren();
  rows.forEach(({d,session,ex})=>{
    const done=ex.sets.filter(s=>s.done);
    const row=node('article','history-entry'), header=node('div','history-entry-head');
    header.append(node('strong','',new Date(d+'T12:00:00').toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})),node('span','status',session));
    row.append(header,node('div','history-actual',historyText(ex)));
    if(ex.prescription)row.append(node('p','subtle','Planned: '+ex.prescription));
    if(done.length!==ex.sets.length)row.append(node('p','subtle',done.length+' of '+ex.sets.length+' working sets completed'));
    if(ex.notes){const notes=node('details','history-notes');notes.append(node('summary','','Exercise notes'),node('p','subtle',ex.notes));row.append(notes)}
    list.append(row);
  });
}
function setLiftContext(name){focusedLift=name||'';renderTimer()}
function preferredRest(name){const v=Number(restPrefs[norm(name)]);return restOptions.includes(v)?v:120}
const expanded=new Set();
function renderExercises(){
  const root=$('exercises');root.replaceChildren();
  if(!active){root.append(node('div','panel','No workout scheduled for this date.'));return}
  const plan=normalize(planFor(date));
  active.ex.forEach((e,i)=>{
    const card=node('details','exercise panel');card.dataset.exIndex=i;const key=date+'|'+i;
    card.open=expanded.has(key)||!active.ex.slice(0,i).some(x=>x.sets.some(s=>!s.done))&&e.sets.some(s=>!s.done);
    card.addEventListener('toggle',()=>{if(card.open)expanded.add(key);else expanded.delete(key)});
    const info=plan[i]?.name===e.name?plan[i]:plan.find(p=>p.name===e.name);
    const summary=node('summary');const title=node('div');title.append(node('div','eyebrow',info?.type||'Exercise'),node('h3','',e.name));
    const history=node('button','lift-history-btn','◷');history.type='button';history.title='View exercise history';history.setAttribute('aria-label','History: '+e.name);
    history.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();openLiftHistory(e.name,history)});
    summary.addEventListener('click',ev=>{if(!history.contains(ev.target))setLiftContext(e.name)});
    summary.append(title,history,node('span','checkcount',''));card.append(summary);
    if(e.prescription)card.append(node('p','prescription','Planned: '+e.prescription));
    if(info?.warm)card.append(node('p','subtle','Warm-up: '+info.warm));
    if(info?.notes)card.append(node('p','subtle','Coach: '+info.notes));
    const header=node('div','set-grid set-head');['SET','WEIGHT','REPS / TIME','DONE',''].forEach(t=>header.append(node('span','',t)));card.append(header);
    e.sets.forEach((s,j)=>{
      const row=node('div','set-grid');row.append(node('span','set-num',String(j+1)));
      for(const [field,placeholder,max] of [['weight','BW / lb',60],['reps','reps / sec',100]]){
        const inp=node('input');inp.type='text';inp.value=s[field];inp.placeholder=placeholder;inp.maxLength=max;inp.setAttribute('aria-label',e.name+' set '+(j+1)+' '+field);
        inp.addEventListener('focus',()=>setLiftContext(e.name));inp.addEventListener('input',()=>{s[field]=inp.value;markDirty()});row.append(inp);
      }
      const check=node('button','setcheck',s.done?'✓':'○');check.setAttribute('aria-pressed',String(s.done));check.setAttribute('aria-label',e.name+' set '+(j+1)+' completed');check.onclick=()=>{setLiftContext(e.name);s.done=!s.done;check.textContent=s.done?'✓':'○';check.setAttribute('aria-pressed',String(s.done));markDirty();if(s.done&&autoRest&&date===currentToday())startTimer(preferredRest(e.name),e.name)};row.append(check);
      const remove=node('button','remove','×');remove.setAttribute('aria-label','Remove '+e.name+' set '+(j+1));remove.disabled=e.sets.length===1;remove.onclick=()=>{if((s.done||s.weight||s.reps)&&!window.confirm('Remove this set and its values?'))return;e.sets.splice(j,1);markDirty();renderExercises();renderProgress()};row.append(remove);card.append(row);
    });
    const add=node('button','addset','+ Add working set');add.disabled=e.sets.length>=40;add.onclick=()=>{const last=e.sets.at(-1);e.sets.push({weight:last?.weight||'',reps:last?.reps||'',done:false});expanded.add(key);markDirty();renderExercises();renderProgress()};card.append(add);
    const label=node('label','field-label','Exercise notes');const notes=node('textarea');notes.rows=2;notes.maxLength=2000;notes.placeholder='Actual performance, difficulty, technique…';notes.value=e.notes;notes.id='notes-'+i;label.htmlFor=notes.id;notes.onfocus=()=>setLiftContext(e.name);notes.oninput=()=>{e.notes=notes.value;markDirty()};card.append(label,notes);root.append(card);
  });
}
function renderHistory(){
  const list=$('history-list');list.replaceChildren();
  const items=[...results()].sort((a,b)=>b.d.localeCompare(a.d)).slice(0,8);
  if(!items.length){list.append(node('p','subtle','No synced workouts yet.'));return}
  items.forEach(r=>{const b=node('button');const a=node('span','',r.session+' · '+r.d);const s=node('span','status',r.status||'Saved');b.append(a,s);b.onclick=()=>selectDate(r.d);list.append(b)});
}
function render(){
  $('app').hidden=!token;$('login').hidden=!!token;
  if(!token)return;
  $('date').value=date;$('daylabel').textContent=formatDate(date);$('session').textContent=active?.session||'Rest / no workout';
  $('session-panel').hidden=!active;$('savebar').hidden=!active;
  $('session-notes').value=active?.notes||'';
  if(!active?.ex?.some(e=>e.name===focusedLift))focusedLift=active?.ex?.find(e=>e.sets.some(s=>!s.done))?.name||active?.ex?.[0]?.name||'';
  renderExercises();renderProgress();renderTimer();
  if(!active){$('progress-label').textContent='No working sets';$('progress-pct').textContent='';$('progress-bar').style.width='0'}
  renderHistory();renderStatus();
}
async function refresh(t=token,login=false){
  if(busy)return;busy=true;const id=++requestCounter;$('refresh').disabled=true;
  try{
    let data;
    try{data=await call('getWorkoutData',undefined,t);supportsSync=true}
    catch(e){if(e.message!=='Unknown action')throw e;const old=await call('getData',undefined,t);if(old.workoutErr)throw Error(old.workoutErr);data={today:old.today,workouts:old.workouts||[],results:cache?.results||[]};supportsSync=false}
    if(id!==requestCounter)return;
    token=t;write('token',token);cache=data;message=supportsSync?'Connected · training data refreshed':'Read-only connection · backend update needed to sync workouts.';
    if(!date||login)date=planFor(currentToday())?currentToday():(planList().find(p=>p.d>=currentToday())?.d||currentToday());
    for(const d of Object.keys(drafts)){const r=currentServer(d);if(r&&r.revision===drafts[d].revision){delete drafts[d];persist()}}
    cacheStore();selectDate(date);
  }catch(e){
    if(id!==requestCounter)return;
    if(login){$('login-error').textContent=e.message==='Not authorized'?'Incorrect API token.':e.message;return}
    supportsSync=false;message=e.message==='Not authorized'?'Token rejected. Update it in connection settings. Drafts remain on this device.':'Connection unavailable · using saved workout data. '+(e.name==='AbortError'?'Request timed out.':'');
    renderStatus();
  }finally{busy=false;$('refresh').disabled=false}
}
async function save(){
  if(!active?.dirty||!supportsSync||saving)return;
  const payload=clone(active), savedDate=date;
  saving=true;renderStatus();
  try{
    const r=await call('saveWorkoutResult',payload);
    if(!cache)cache={today:currentToday(),workouts:[],results:[]};
    cache.results=results().filter(x=>x.d!==savedDate).concat(r);cacheStore();
    const local=drafts[savedDate];
    if(local?.revision===payload.revision){delete drafts[savedDate]}
    else if(local){local.baseRevision=r.revision}
    persist();
    message='Workout saved to Google Sheets.';
    if(date===savedDate)selectDate(date);else renderHistory();
  }catch(e){
    message='Not synced: '+(e.name==='AbortError'?'Request timed out. Refresh before retrying.':e.message);
    if(e.message.includes('CONFLICT'))await refresh();
  }finally{saving=false;renderStatus()}
}
function navigate(dir){
  const dates=[...new Set([...planList().map(x=>x.d),...results().map(x=>x.d),...Object.keys(drafts)])].sort();
  const target=dir>0?dates.find(d=>d>date):dates.filter(d=>d<date).at(-1);
  if(target)selectDate(target);
  else{const d=new Date(date+'T12:00:00');d.setDate(d.getDate()+dir);selectDate([d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'))}
}
function renderTimer(){
  const left=Math.max(0,Math.ceil((timerEnd-Date.now())/1000));
  if(!left&&timerEnd){timerEnd=0;timerReady=true;erase('timer');clearInterval(timerInterval)}
  $('timer').textContent=timerEnd?String(Math.floor(left/60))+':'+String(left%60).padStart(2,'0'):timerReady?'Ready':'—';
  $('timer-dock').classList.toggle('timer-running',!!timerEnd);
  $('timer-dock').classList.toggle('timer-ready',timerReady);
  $('timer-lift').textContent=(timerEnd||timerReady?timerLift:focusedLift)||'Choose a duration';
  $('auto-timer').setAttribute('aria-pressed',String(autoRest));
  for(const b of document.querySelectorAll('[data-rest]'))b.classList.toggle('preferred',!!focusedLift&&Number(b.dataset.rest)===preferredRest(focusedLift));
}
function startTimer(seconds,lift=focusedLift){
  if(!restOptions.includes(seconds))return;
  timerLift=lift||'';timerReady=false;timerEnd=Date.now()+seconds*1000;
  if(timerLift){restPrefs[norm(timerLift)]=seconds;write('rest-prefs',restPrefs)}
  write('timer',timerEnd);write('timer-lift',timerLift);clearInterval(timerInterval);renderTimer();timerInterval=setInterval(renderTimer,250);
}
function stopTimer(){timerEnd=0;timerReady=false;timerLift='';erase('timer');erase('timer-lift');clearInterval(timerInterval);renderTimer()}
$('login-form').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;$('login-error').textContent='';try{await refresh($('token').value.trim(),true)}finally{b.disabled=false}};
$('refresh').onclick=()=>{if(token)refresh();else $('token').focus()};
$('settings').onclick=()=>{if(token)$('connection').showModal();else $('token').focus()};
$('close-dialog').onclick=()=>$('connection').close();
$('signout').onclick=()=>{if(saving||busy){message='Wait for the current request before signing out.';renderStatus();return}erase('token');erase('cache');cache=null;token='';date='';supportsSync=false;focusedLift='';stopTimer();$('connection').close();$('token').value='';$('login-error').textContent='';render()};
$('date').onchange=e=>{if(e.target.value)selectDate(e.target.value)};
$('prev').onclick=()=>navigate(-1);$('next').onclick=()=>navigate(1);$('today').onclick=()=>selectDate(currentToday());
$('session-notes').oninput=e=>{if(active){active.notes=e.target.value;markDirty()}};
$('save').onclick=save;
$('compare').onclick=()=>{const s=currentServer(date);if(!s)return;$('conflict-text').textContent='SHEET VERSION\n'+s.ex.map(e=>e.name+': '+historyText(e)+(e.notes?'\n'+e.notes:'')).join('\n')+'\nSession notes: '+s.notes+'\n\nYOUR DRAFT\n'+active.ex.map(e=>e.name+': '+historyText(e)+(e.notes?'\n'+e.notes:'')).join('\n')+'\nSession notes: '+active.notes;$('conflict').showModal()};
$('cancel-conflict').onclick=()=>$('conflict').close();
$('use-server').onclick=()=>{if(!confirm('Discard your local draft and use the sheet version?'))return;delete drafts[date];persist();$('conflict').close();selectDate(date)};
$('replace-server').onclick=()=>{if(!confirm('Replace the saved result for this date with your draft?'))return;active.baseRevision=currentServer(date)?.revision||'';markDirty();$('conflict').close();save()};
document.querySelectorAll('[data-rest]').forEach(b=>b.onclick=()=>startTimer(Number(b.dataset.rest)));
$('stop-timer').onclick=stopTimer;
$('auto-timer').onclick=()=>{autoRest=!autoRest;write('auto-rest',autoRest);renderTimer()};
$('close-lift-history').onclick=()=>$('lift-history').close();
$('lift-history').addEventListener('close',()=>{if(historyFocus?.isConnected)historyFocus.focus();historyFocus=null});
$('history-count').onchange=()=>{write('history-count',Number($('history-count').value));renderLiftHistory()};
$('history-session').onchange=renderLiftHistory;
document.addEventListener('visibilitychange',()=>{if(!document.hidden)renderTimer()});
window.addEventListener('pageshow',renderTimer);
window.addEventListener('online',()=>{if(token)refresh()});
window.addEventListener('offline',()=>{message='Offline · drafts stay on this device.';supportsSync=false;renderStatus()});
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(console.warn);
renderTimer();if(timerEnd)timerInterval=setInterval(renderTimer,250);
if(token){date=currentToday();selectDate(date);refresh()}else render();
