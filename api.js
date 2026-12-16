/* Configuration stays on this device, never in GitHub. */
window.CalAPI = (() => {
 const prefix='caldash-v2:';
 const get=k=>localStorage.getItem(prefix+k);
 const set=(k,v)=>localStorage.setItem(prefix+k,v);
 const endpoint='https://script.google.com/macros/s/AKfycbzjnsLTWRSTmaGGdMbbCLzt30RbV19kLw9-cwlMSu9nRygzW66gIbDZfb0S2hgZK6MG/exec';
 if(get('endpoint') && get('endpoint')!==endpoint){localStorage.removeItem(prefix+'token');localStorage.removeItem(prefix+'cache');}
 localStorage.removeItem(prefix+'endpoint');
 async function request(action,value,token){
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({action,value,token}),credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(25000)});
   if(!response.ok) throw Error('Server HTTP '+response.status);
   const result=await response.json();
   if(!result.ok) throw Error(result.error||'Request failed');
   return result.data;
 }
 return {
  configured(){return !!get('token');},
  async login(token){const data=await request('getData',undefined,token);set('token',token);this.cache(data);},
  logout(){for(const k of ['endpoint','token','cache'])localStorage.removeItem(prefix+k);location.replace('./setup.html');},
  async call(action,value) {
   if(!get('token')) throw Error('Sign in first.');
   try{return await request(action,value,get('token'));}catch(e){if(e.message==='Not authorized')this.logout();throw e;}
  },
  cache(data){try{set('cache',JSON.stringify({data,at:Date.now()}));}catch(e){console.warn('Cache unavailable',e);}},
  cached(){try{return JSON.parse(get('cache'));}catch(e){return null;}}
 };
})();