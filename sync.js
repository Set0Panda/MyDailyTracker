// Cloud sync through Supabase (same idea as the Habit Tracker): save on the phone first, upload when signed in,
// merge by "last changed" time per day, live updates between devices. Uses S, save(), store() from index.html.
(function(){
const CFG=window.RT_CONFIG||{};
const btn=document.getElementById('syncbtn');
let sb=null,user=null,chan=null,timer=null,busy=false,again=false,state='off',lastErr='';
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

if(!CFG.SUPABASE_URL||!CFG.SUPABASE_ANON_KEY||typeof supabase==='undefined'){btn.style.display='none';return}
sb=supabase.createClient(CFG.SUPABASE_URL,CFG.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,storageKey:'routine-auth'}});

function setState(s,err){state=s;lastErr=err||'';
  btn.textContent=s==='off'?'☁️ Sync':s==='busy'?'☁️ …':s==='err'?'☁️ ⚠':'☁️ ✓';
  btn.title=s==='err'?lastErr:''}
function rerender(){const on=document.querySelector('nav button.on');if(on)on.click();
  if(typeof applySize==='function')applySize()}

// ---------- merge ----------
const painKey=p=>p.d+'|'+p.ex+'|'+(p.note||'');
function payload(){
  const days={};
  new Set([...Object.keys(S.days),...Object.keys(S.meals)]).forEach(k=>{days[k]={u:S.u.days[k]||0,d:S.days[k]||null,m:S.meals[k]||null}});
  return{v:1,plan:{u:S.u.plan||0,base:S.base,cfg:S.cfg,paused:S.paused,ropeStart:S.ropeStart,list:S.list},days,pain:S.pain};
}
// returns {changedLocal, needPush}
function merge(r){
  let changedLocal=false,needPush=false;
  if(!r||typeof r!=='object'||r.v!==1)return{changedLocal,needPush:true};
  const rp=r.plan||{};
  if((rp.u||0)>(S.u.plan||0)){S.base=rp.base;S.cfg=Object.assign({step:5,wallSecs:30,wallSets:3,ropeStep:30,auto:true},rp.cfg||{});S.paused=rp.paused||{};S.ropeStart=rp.ropeStart||null;if(Array.isArray(rp.list))S.list=rp.list;S.u.plan=rp.u;S.h.plan=planStr();changedLocal=true}
  else if((S.u.plan||0)>(rp.u||0))needPush=true;
  const rd=r.days||{};
  Object.keys(rd).forEach(k=>{
    const x=rd[k],lu=S.u.days[k]||0,has=(k in S.days)||(k in S.meals);
    if(!has||(x.u||0)>lu){
      if(x.d)S.days[k]=x.d;else delete S.days[k];
      if(x.m&&x.m.length)S.meals[k]=x.m;else delete S.meals[k];
      S.u.days[k]=x.u||0;S.h.days[k]=dayStr(k);changedLocal=true;
    }else if(lu>(x.u||0))needPush=true;
  });
  new Set([...Object.keys(S.days),...Object.keys(S.meals)]).forEach(k=>{if(!(k in rd))needPush=true});
  const have=new Set(S.pain.map(painKey));
  (r.pain||[]).forEach(p=>{if(!have.has(painKey(p))){S.pain.push(p);changedLocal=true}});
  S.pain.sort((a,b)=>b.d<a.d?-1:b.d>a.d?1:0);
  const rk=new Set((r.pain||[]).map(painKey));if(S.pain.some(p=>!rk.has(painKey(p))))needPush=true;
  return{changedLocal,needPush};
}

// ---------- sync ----------
async function sync(){
  if(!user)return;
  if(busy){again=true;return}
  busy=true;setState('busy');
  try{
    const {data,error}=await sb.from('routine_data').select('data').eq('user_id',user.id).maybeSingle();
    if(error)throw error;
    const m=merge(data&&data.data);
    if(m.changedLocal){store();rerender()}
    if(m.needPush||!data){
      const up=await sb.from('routine_data').upsert({user_id:user.id,data:payload(),updated_at:new Date().toISOString()});
      if(up.error)throw up.error;
    }
    setState('ok');
  }catch(e){setState('err',String(e&&e.message||e))}
  busy=false;
  if(again){again=false;sync()}
}
window.rtOnSave=()=>{if(!user)return;clearTimeout(timer);timer=setTimeout(sync,1500)};

function listen(){
  if(chan){sb.removeChannel(chan);chan=null}
  if(!user)return;
  chan=sb.channel('routine-'+user.id).on('postgres_changes',{event:'*',schema:'public',table:'routine_data',filter:'user_id=eq.'+user.id},()=>sync()).subscribe();
}
async function onUser(u){
  user=u;
  if(!user){setState('off');listen();return}
  // data from a different account must not mix into this one
  if(S.uid&&S.uid!==user.id){const keep={cfg:S.cfg};S.days={};S.meals={};S.pain=[];S.paused={};S.ropeStart=null;S.base=20;S.list=null;migrate();S.u={plan:0,days:{}};S.h={plan:'',days:{}};stamp(true);rerender()}
  S.uid=user.id;store();
  listen();await sync();
}
sb.auth.onAuthStateChange((ev,session)=>{
  if(ev==='PASSWORD_RECOVERY'){setTimeout(()=>passwordModal(),50)}
  if(ev==='SIGNED_IN'||ev==='INITIAL_SESSION'||ev==='SIGNED_OUT'||ev==='USER_UPDATED'){
    const u=session&&session.user||null;if((u&&u.id)!==(user&&user.id))setTimeout(()=>onUser(u),0)}
});
addEventListener('online',()=>sync());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});

// ---------- captcha (only if the project has it switched on) ----------
let capToken='',capLoading=null;
function capScript(){if(capLoading)return capLoading;
  capLoading=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';s.async=true;s.onload=ok;s.onerror=()=>{capLoading=null;no(new Error('blocked'))};document.head.appendChild(s)});return capLoading}
async function capRender(){
  capToken='';const box=document.getElementById('rt-cap');if(!CFG.CAPTCHA_SITE_KEY||!box)return;
  box.textContent='Loading security check…';
  try{await capScript();box.textContent='';
    window.turnstile.render(box,{sitekey:CFG.CAPTCHA_SITE_KEY,theme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',callback:t=>{capToken=t},'expired-callback':()=>{capToken=''},'timeout-callback':()=>{capToken=''},
      'error-callback':c=>{box.textContent='The security check could not run'+(c?' (code '+c+')':'')+'. Tell the app owner.';return true}});
  }catch(e){box.textContent='Could not load the security check. Check your connection and try again.'}
}
const capNeeded=()=>CFG.CAPTCHA_SITE_KEY&&!capToken;

// ---------- modal ----------
const css=document.createElement('style');css.textContent='.rt-back{position:fixed;inset:0;background:#0007;z-index:100;display:flex;align-items:flex-end;justify-content:center}.rt-box{background:var(--card);color:var(--ink);border-radius:20px 20px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom));width:100%;max-width:560px;max-height:90vh;overflow:auto}.rt-box h2{margin:0 0 8px;font-size:20px}.rt-box input{margin:6px 0}.rt-err{color:var(--warn);font-size:14px;min-height:20px;margin:4px 0}.rt-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}';document.head.appendChild(css);
function modal(html){closeModal();const b=document.createElement('div');b.className='rt-back';b.id='rt-modal';b.innerHTML='<div class="rt-box" role="dialog" aria-modal="true">'+html+'</div>';b.onclick=e=>{if(e.target===b)closeModal()};document.body.appendChild(b)}
function closeModal(){const m=document.getElementById('rt-modal');if(m)m.remove()}
const $=id=>document.getElementById(id);

function accountModal(msg,mode){
  if(user){
    modal('<h2>Your account</h2><p>Signed in as <b>'+esc(user.email)+'</b>.<br>Your routine, meals and progress sync between your devices.</p>'+
      '<div class="note">'+(state==='err'?'Last sync problem: '+esc(lastErr):state==='ok'?'Up to date.':'')+'</div>'+
      '<div class="rt-row"><button class="btn" id="rt-now">Sync now</button><button class="btn alt" id="rt-chg">Change password</button><button class="btn alt" id="rt-out">Sign out</button></div>'+
      '<div class="rt-row"><button class="hurt" id="rt-del">Delete my routine data from the cloud…</button></div>'+
      '<div class="rt-row"><button class="btn" id="rt-x">Close</button></div>');
    $('rt-x').onclick=closeModal;
    $('rt-now').onclick=async()=>{await sync();accountModal()};
    $('rt-chg').onclick=()=>passwordModal();
    $('rt-out').onclick=async()=>{await sb.auth.signOut();closeModal()};
    $('rt-del').onclick=()=>{modal('<h2>Delete cloud data?</h2><p>This deletes your synced routine from the cloud. You will be signed out; the copy on this phone stays. This cannot be undone.</p><div class="rt-row"><button class="btn" id="rt-yes">Delete it</button><button class="btn alt" id="rt-no">Cancel</button></div>');
      $('rt-no').onclick=()=>accountModal();
      $('rt-yes').onclick=async()=>{const r=await sb.from('routine_data').delete().eq('user_id',user.id);if(r.error)return accountModal('Could not delete: '+r.error.message);await sb.auth.signOut();closeModal()}};
    return;
  }
  const up=mode==='up';
  modal('<h2>'+(up?'Create account':'Sign in')+'</h2><p>'+(up?'Make an account to keep your routine safe and use it on more than one device.':'Sign in to sync your routine.')+' Anything already on this phone is uploaded to your account.</p>'+
    '<input id="rt-em" type="text" inputmode="email" autocapitalize="none" autocomplete="email" placeholder="Email" aria-label="Email">'+
    '<input id="rt-pw" type="password" autocomplete="'+(up?'new-password':'current-password')+'" placeholder="Password (6+ characters)" aria-label="Password">'+
    '<div id="rt-cap"></div><div class="rt-err" id="rt-err">'+esc(msg||'')+'</div>'+
    '<div class="rt-row"><button class="btn" id="rt-go">'+(up?'Create account':'Sign in')+'</button><button class="btn alt" id="rt-sw">'+(up?'I have an account':'Create an account')+'</button>'+(up?'':'<button class="btn alt" id="rt-fg">Forgot password</button>')+'<button class="btn alt" id="rt-x">Cancel</button></div>');
  $('rt-x').onclick=closeModal;
  $('rt-sw').onclick=()=>accountModal('',up?'in':'up');
  const go=async()=>{
    const email=$('rt-em').value.trim(),password=$('rt-pw').value;
    if(!email||password.length<6){$('rt-err').textContent='Enter an email and a password of 6+ characters.';return}
    if(capNeeded()){$('rt-err').textContent='Please complete the security check first.';return}
    $('rt-go').disabled=true;$('rt-err').textContent='Working…';
    const captchaToken=capToken||undefined,here=location.origin+location.pathname;
    const r=up?await sb.auth.signUp({email,password,options:{emailRedirectTo:here,captchaToken}}):await sb.auth.signInWithPassword({email,password,options:{captchaToken}});
    if(r.error){accountModal(/captcha/i.test(r.error.message)?'The security check expired or failed. Try again.':r.error.message,mode);return}
    if(up&&!r.data.session){accountModal('Check your email to confirm your account, then come back to this app and sign in.','in');return}
    closeModal();
  };
  $('rt-go').onclick=go;
  $('rt-pw').onkeydown=e=>{if(e.key==='Enter')go()};
  if($('rt-fg'))$('rt-fg').onclick=async()=>{const email=$('rt-em').value.trim();if(!email){$('rt-err').textContent='Type your email first.';return}
    if(capNeeded()){$('rt-err').textContent='Please complete the security check first.';return}
    $('rt-err').textContent='Sending…';
    const r=await sb.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname,captchaToken:capToken||undefined});
    $('rt-err').textContent=r.error?r.error.message:'If that email has an account, a reset link is on its way. Check spam too, and open the newest email.';capRender()};
  capRender();
}
function passwordModal(msg){
  modal('<h2>Set a new password</h2><input id="rt-p1" type="password" autocomplete="new-password" placeholder="New password (6+ characters)" aria-label="New password"><input id="rt-p2" type="password" autocomplete="new-password" placeholder="Repeat it" aria-label="Repeat new password"><div class="rt-err" id="rt-err">'+esc(msg||'')+'</div><div class="rt-row"><button class="btn" id="rt-save">Save password</button><button class="btn alt" id="rt-x">Cancel</button></div>');
  $('rt-x').onclick=closeModal;
  $('rt-save').onclick=async()=>{const a=$('rt-p1').value,b=$('rt-p2').value;
    if(a.length<6)return $('rt-err').textContent='Use 6 or more characters.';
    if(a!==b)return $('rt-err').textContent='The two passwords do not match.';
    const r=await sb.auth.updateUser({password:a});
    if(r.error)return $('rt-err').textContent=r.error.message;
    modal('<h2>Password changed ✅</h2><div class="rt-row"><button class="btn" id="rt-x">OK</button></div>');$('rt-x').onclick=closeModal};
}
btn.onclick=()=>accountModal('','in');
})();
