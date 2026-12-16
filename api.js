/* Configuration stays on this device, never in GitHub. */
window.CalAPI = (() => {
 const prefix='caldash-v2:';
 const get=k=>localStorage.getItem(prefix+k);
 const set=(k,v)=>localStorage.setItem(prefix+k,v);
 const params=new URLSearchParams(location.hash.slice(1));
 if(params.has('endpoint') && params.has('token')) {
   const url=new URL(params.get('endpoint'));
   if(url.origin!=='https://script.google.com' || !url.pathname.endsWith('/exec')) throw Error('Invalid Apps Script endpoint');
   localStorage.removeItem(prefix+'cache');
   set('endpoint',url.href); set('token',params.get('token'));
   history.replaceState(null,'',location.pathname+location.search);
 }
 return {
  async call(action,value) {
   if(!get('endpoint') || !get('token')) throw Error('Not configured. Open setup.html first.');
   const response=await fetch(get('endpoint'),{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({action,value,token:get('token')}),credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(25000)});
   if(!response.ok) throw Error('Server HTTP '+response.status);
   const result=await response.json();
   if(!result.ok) throw Error(result.error||'Request failed');
   return result.data;
  },
  cache(data){try{set('cache',JSON.stringify({data,at:Date.now()}));}catch(e){console.warn('Cache unavailable',e);}},
  cached(){try{return JSON.parse(get('cache'));}catch(e){return null;}}
 };
})();