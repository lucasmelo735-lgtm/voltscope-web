const CACHE="voltscope-web-0.1.0";
const FILES=["./","./index.html","./style.css","./core.mjs","./serial.mjs","./app.mjs","./manifest.webmanifest","./icon.svg","./LICENSE"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES))));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("voltscope-web-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const url=new URL(event.request.url),scope=new URL(self.registration.scope);
 if(event.request.method!=="GET"||url.origin!==scope.origin||!url.href.startsWith(scope.href))return;
 const allowed=FILES.some(f=>new URL(f,scope).href===url.href);
 if(!allowed&&event.request.mode!=="navigate")return;
 event.respondWith(caches.open(CACHE).then(async cache=>await cache.match(event.request)|| (event.request.mode==="navigate"?await cache.match(new URL("./index.html",scope).href):null)||fetch(event.request)));
});