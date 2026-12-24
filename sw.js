/* Service worker: keeps the app and downloaded chapters on the device. */
var SHELL = 'mahadaraty-shell-v5';
var AUDIO = 'audio-v1';

var SHELL_FILES = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './packs/index.json',
  './packs/research-methods/manifest.json',
  './packs/research-methods/chapters/ch01/meta.json',
  './packs/research-methods/chapters/ch01/lecture.md',
  './packs/research-methods/chapters/ch02/meta.json',
  './packs/research-methods/chapters/ch02/lecture.md',
  './packs/research-methods/chapters/ch03/meta.json',
  './packs/research-methods/chapters/ch03/lecture.md',
  './packs/research-methods/chapters/ch04/meta.json',
  './packs/research-methods/chapters/ch04/lecture.md',
  './packs/research-methods/chapters/ch05/meta.json',
  './packs/research-methods/chapters/ch05/lecture.md'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL).then(function (cache) {
      return Promise.all(SHELL_FILES.map(function (url) {
        return cache.add(url).catch(function () { });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== SHELL && k !== AUDIO) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  var isAudio = req.destination === 'audio' || /\.(mp3|m4a|wav|ogg)$/i.test(url.pathname);

  if (isAudio) {
    event.respondWith(
      caches.open(AUDIO).then(function (cache) {
        return cache.match(req).then(function (hit) {
          if (!hit) return fetch(req);
          return serveFromCache(req, hit);
        });
      })
    );
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (resp) {
          if (resp && resp.ok) {
            var copy = resp.clone();
            caches.open(SHELL).then(function (cache) { cache.put(req, copy); });
          }
          return resp;
        }).catch(function () {
          return caches.match('./index.html');
        });
      })
    );
    return;
  }

  /* pack data is network-first so a newly added chapter shows up on the next
     visit; the cache keeps it working offline. */
  if (url.pathname.indexOf('/packs/') >= 0) {
    event.respondWith(
      fetch(req).then(function (resp) {
        if (resp && resp.ok) {
          var copy = resp.clone();
          caches.open(SHELL).then(function (cache) { cache.put(req, copy); });
        }
        return resp;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match('./index.html');
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (resp) {
        if (resp && resp.ok) {
          var copy = resp.clone();
          caches.open(SHELL).then(function (cache) { cache.put(req, copy); });
        }
        return resp;
      }).catch(function () { return caches.match('./index.html'); });
    })
  );
});


/* Seeking needs byte ranges. A cached chapter has to answer a Range request
   with 206 and the right slice, or the player jumps back to the start. */
function serveFromCache(request, cached) {
  var range = request.headers.get('range');
  if (!range) {
    return cached.blob().then(function (blob) {
      return new Response(blob, {
        status: 200,
        headers: {
          'Content-Type': cached.headers.get('Content-Type') || 'audio/mpeg',
          'Content-Length': String(blob.size),
          'Accept-Ranges': 'bytes'
        }
      });
    });
  }
  var m = /bytes=(\d*)-(\d*)/.exec(range);
  return cached.blob().then(function (blob) {
    var start = m && m[1] ? parseInt(m[1], 10) : 0;
    var end = m && m[2] ? parseInt(m[2], 10) : blob.size - 1;
    if (isNaN(start) || start < 0) start = 0;
    if (isNaN(end) || end >= blob.size) end = blob.size - 1;
    if (start > end) { start = 0; end = blob.size - 1; }
    var chunk = blob.slice(start, end + 1);
    return new Response(chunk, {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Content-Type': cached.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Range': 'bytes ' + start + '-' + end + '/' + blob.size,
        'Content-Length': String(chunk.size),
        'Accept-Ranges': 'bytes'
      }
    });
  });
}
