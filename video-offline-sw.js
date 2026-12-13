// Cache only public video page code and Firebase CDN SDK. Never cache private responses.
const CACHE='dailynews-video-offline-v2';
const VERSION='20261213-fb1';
const paths=['video-learning.html','video-cloud.js','firebase-video-config.js'].map(x=>new URL(x,self.registration.scope).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const c=await caches.open(CACHE);
  for(const [i,url] of paths.entries()){
    const versioned=url+'?v='+VERSION;
    const response=await fetch(versioned,{cache:'reload'});
    if(!response.ok)throw Error('Video page cache setup failed');
    await c.put(i===0?url:versioned,response);
  }
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith('dailynews-video-offline-')&&k!==CACHE)await caches.delete(k);
  await self.clients.claim()
})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const u=new URL(event.request.url),href=u.origin+u.pathname;
  const isPage=paths[0]===href,isStatic=paths.includes(href);
  const isSDK=u.origin==='https://www.gstatic.com'&&u.pathname.startsWith('/firebasejs/13.4.0/')&&event.request.destination==='script';
  if(!isStatic&&!isSDK)return;
  event.respondWith((async()=>{
    const c=await caches.open(CACHE),key=isPage?paths[0]:event.request;
    try{const r=await fetch(event.request,isStatic?{cache:'no-cache'}:undefined);if(r.ok)await c.put(key,r.clone());return r}
    catch(e){const cached=await c.match(key);if(cached)return cached;throw e}
  })());
});
