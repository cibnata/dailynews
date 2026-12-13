// Cache only public video-page code and the Firebase CDN SDK; never cache
// Firestore/auth responses, YouTube media, or the daily news page.
const CACHE='dailynews-video-offline-v1';
const files=['video-learning.html','video-cloud.js','firebase-video-config.js'].map(x=>new URL(x,self.registration.scope).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(files);await self.skipWaiting()})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('dailynews-video-offline-')&&k!==CACHE)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const u=new URL(event.request.url);
  const href=u.origin+u.pathname;
  const isPage=files[0]===href;
  const isStatic=files.includes(href);
  const isSDK=u.origin==='https://www.gstatic.com'&&u.pathname.startsWith('/firebasejs/13.4.0/')&&event.request.destination==='script';
  if(!isStatic&&!isSDK)return;
  event.respondWith((async()=>{
    const c=await caches.open(CACHE);
    const key=isPage?files[0]:event.request;
    try{const r=await fetch(event.request);if(r.ok)await c.put(key,r.clone());return r}
    catch(e){const cached=await c.match(key);if(cached)return cached;throw e}
  })());
});
