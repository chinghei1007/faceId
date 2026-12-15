const API=import.meta.env.VITE_API_URL||'http://127.0.0.1:8001';
export async function api(path,options={}){const headers=options.body instanceof FormData?{}:{'Content-Type':'application/json'};const res=await fetch(API+path,{...options,headers:{...headers,...(options.headers||{})}});if(!res.ok)throw Error(await res.text()||res.statusText);return res.status===204?null:res.json()}
export {API};
