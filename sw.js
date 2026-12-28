/* Service worker: keeps the app and downloaded chapters on the device.
   Shell files (html/js/css/json) are network-first so a phone can never get
   stuck on an old copy of the app; the cache is the offline fallback. */
var SHELL = 'mahadaraty-shell-v10';
var AUDIO = 'audio-v1';

var AUDIO_FILES = [
  './packs/qbank-research-methods/chapters/q01/audio.mp3',
  './packs/qbank-research-methods/chapters/q02/audio.mp3',
  './packs/qbank-research-methods/chapters/q03/audio.mp3',
  './packs/qbank-research-methods/chapters/q04/audio.mp3',
  './packs/qbank-research-methods/chapters/q05/audio.mp3',
  './packs/qbank-research-methods/chapters/q06/audio.mp3',
  './packs/research-methods/chapters/ch01/audio.mp3',
  './packs/research-methods/chapters/ch02/audio.mp3',
  './packs/research-methods/chapters/ch03/audio.mp3',
  './packs/research-methods/chapters/ch04/audio.mp3',
  './packs/research-methods/chapters/ch05/audio.mp3',
  './packs/research-methods/chapters/ch06/audio.mp3',
  './packs/research-methods/chapters/ch07/audio.mp3'
];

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
  './packs/research-methods/chapters/ch05/lecture.md',
  './packs/research-methods/chapters/ch06/meta.json',
  './packs/research-methods/chapters/ch06/lecture.md',
  './packs/research-methods/chapters/ch07/meta.json',
  './packs/research-methods/chapters/ch07/lecture.md',
  './packs/qbank-research-methods/chapters/q01/meta.json',
  './packs/qbank-research-methods/chapters/q02/meta.json',
  './packs/qbank-research-methods/chapters/q03/meta.json',
  './packs/qbank-research-methods/chapters/q04/meta.json',
  './packs/qbank-research-methods/chapters/q05/meta.json',
  './packs/qbank-research-methods/chapters/q06/meta.json',
  './packs/qbank-research-methods/chapters/q01/lecture.md',
  './packs/qbank-research-methods/chapters/q02/lecture.md',
  './packs/qbank-research-methods/chapters/q03/lecture.md',
  './packs/qbank-research-methods/chapters/q04/lecture.md',
  './packs/qbank-research-methods/chapters/q05/lecture.md',
  './packs/qbank-research-methods/chapters/q06/lecture.md',
  './packs/qbank-research-methods/manifest.json'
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

/* a new version takes over at once, and any open page reloads itself once so
   nobody keeps looking at the old shell */
self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      /* an older shell cache means this is an update, not a first install */
      var updating = keys.some(function (k) {
        return k.indexOf('mahadaraty-shell-') === 0 && k !== SHELL;
      });
      return Promise.all(keys.map(function (k) {
        if (k !== SHELL && k !== AUDIO) return caches.delete(k);
      })).then(function () {
        return self.clients.claim().then(function () {
          if (!updating) return;
          return self.clients.matchAll({ type: 'window' }).then(function (list) {
            list.forEach(function (client) {
              try { client.navigate(client.url); } catch (e) { }
            });
          });
        });
      });
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

function isShell(url, req) {
  if (req.mode === 'navigate') return true;
  if (url.pathname.endsWith('/') || url.pathname.endsWith('.html')) return true;
  if (/\.(js|css|webmanifest|json|md|apk)$/i.test(url.pathname)) return true;
  return false;
}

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

  /* shell and data: always ask the network first, keep the answer for offline */
  if (isShell(url, req)) {
    event.respondWith(
      fetch(req).then(function (resp) {
        if (resp && resp.ok) {
          var copy = resp.clone();
          caches.open(SHELL).then(function (cache) { cache.put(req, copy); });
        }
        return resp;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          if (hit) return hit;
          return caches.match('./index.html');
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

/* الصوت كله محلي: بيتحمّل في الكاش في الخلفية بعد التثبيت، عشان يشتغل من غير نت */
self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(AUDIO).then(function (c) {
      return c.keys().then(function (have) {
        var got = {};
        have.forEach(function (r) { got[new URL(r.url).pathname] = 1; });
        var list = AUDIO_FILES.filter(function (u) {
          return !got[new URL(u, self.registration.scope).pathname];
        });
        var i = 0;
        function next() {
          if (i >= list.length) return Promise.resolve();
          var u = list[i++];
          return fetch(new Request(u, {cache: 'reload'})).then(function (r) {
            if (r && r.ok) return c.put(u, r).catch(function () {});
          }).catch(function () {}).then(next);
        }
        return next();
      });
    })
  );
});
