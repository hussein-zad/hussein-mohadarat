/* محاضراتي — نسخة الويب. كل حاجة محلية: مفيش أي طلب خارج الموقع. */
(function () {
  'use strict';

  var PACKS_ROOT = 'packs/';
  var AUDIO_CACHE = 'audio-v1';
  var SPEEDS = [1, 1.25, 1.5, 0.75];

  var app = document.getElementById('app');
  var audio = new Audio();
  audio.preload = 'metadata';
  audio.setAttribute('playsinline', '');
  audio.style.display = 'none';
  // attached to the page: iOS keeps a detached element from loading metadata
  document.body.appendChild(audio);

  var packs = [];
  var now = null; // { packId, chapter, pack }
  var lastSave = 0;

  /* ---------------- helpers ---------------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clock(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return h > 0 ? h + ':' + p(m) + ':' + p(s) : m + ':' + p(s);
  }

  function normalize(s) {
    return String(s || '')
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .toLowerCase().replace(/\s+/g, ' ');
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.style.opacity = '0'; }, 2200);
    setTimeout(function () { t.remove(); }, 2600);
  }

  /* ---------------- progress ---------------- */

  function allProgress() {
    try { return JSON.parse(localStorage.getItem('progress') || '{}'); } catch (e) { return {}; }
  }

  function entry(packId, chId) {
    var p = allProgress();
    return (p[packId] && p[packId][chId]) || {};
  }

  function savePos(packId, chId, pos, dur) {
    var p = allProgress();
    p[packId] = p[packId] || {};
    p[packId][chId] = { pos: Math.max(0, Math.round(pos)), dur: Math.round(dur || 0) };
    try { localStorage.setItem('progress', JSON.stringify(p)); } catch (e) { }
  }

  function chapterDur(pack, ch) {
    var e = entry(pack.id, ch.id);
    return e.dur || (ch.durationSec ? ch.durationSec : 0);
  }

  function chapterPercent(pack, ch) {
    var e = entry(pack.id, ch.id);
    var dur = chapterDur(pack, ch);
    if (!dur || !e.pos) return 0;
    return Math.min(100, Math.round(e.pos * 100 / dur));
  }

  function chapterDone(pack, ch) {
    var e = entry(pack.id, ch.id), dur = chapterDur(pack, ch);
    return !!(dur && e.pos && e.pos >= dur * 0.95);
  }

  function packPercent(pack) {
    if (!pack.chapters.length) return 0;
    var sum = 0;
    pack.chapters.forEach(function (ch) {
      sum += chapterDone(pack, ch) ? 100 : chapterPercent(pack, ch);
    });
    return Math.round(sum / pack.chapters.length);
  }

  /* ---------------- data ---------------- */

  /* a version on every data call, so an older installed worker can never
     answer these from its cache and hide a new pack */
  var DATA_V = '3';
  function withV(path) {
    return path + (path.indexOf('?') < 0 ? '?' : '&') + 'v=' + DATA_V;
  }

  function fetchJson(path) {
    return fetch(withV(path), { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(r.status + ' ' + path);
      return r.json();
    });
  }

  function loadPacks() {
    if (packs.length) return Promise.resolve(packs);
    return fetchJson(PACKS_ROOT + 'index.json').then(function (ids) {
      return ids.reduce(function (chain, id) {
        return chain.then(function () {
          return fetchJson(PACKS_ROOT + id + '/manifest.json').then(function (m) {
            var pack = {
              id: m.id || id, title: m.title || id, subtitle: m.subtitle || '',
              author: m.author || '', chapters: []
            };
            var list = m.chapters || [];
            return list.reduce(function (c2, cid) {
              return c2.then(function () {
                var base = PACKS_ROOT + id + '/chapters/' + cid + '/';
                return fetchJson(base + 'meta.json').then(function (meta) {
                  pack.chapters.push({
                    id: meta.id || cid,
                    order: meta.order || pack.chapters.length + 1,
                    title: meta.title || cid,
                    subtitle: meta.subtitle || '',
                    audio: meta.audio ? base + meta.audio : null,
                    textPath: base + (meta.text || 'lecture.md'),
                    durationSec: meta.durationSec || 0,
                    terms: meta.terms || [],
                    summary: meta.summary || [],
                    questions: meta.questions || []
                  });
                });
              });
            }, Promise.resolve()).then(function () {
              pack.chapters.sort(function (a, b) { return a.order - b.order; });
              packs.push(pack);
            });
          }).catch(function (e) { console.warn('pack broken', id, e); });
        });
      }, Promise.resolve());
    }).then(function () { return packs; });
  }

  function chapterText(ch) {
    if (ch._text != null) return Promise.resolve(ch._text);
    return fetch(withV(ch.textPath)).then(function (r) {
      if (!r.ok) throw new Error('text');
      return r.text();
    }).then(function (t) { ch._text = t; return t; });
  }

  function findPack(id) {
    for (var i = 0; i < packs.length; i++) if (packs[i].id === id) return packs[i];
    return null;
  }

  function findChapter(pack, id) {
    if (!pack) return null;
    for (var i = 0; i < pack.chapters.length; i++) if (pack.chapters[i].id === id) return pack.chapters[i];
    return null;
  }

  /* ---------------- markdown ---------------- */

  function inline(s) {
    return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  }

  function mdToHtml(md, skipFirstH1) {
    var lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    var out = [], para = [], list = null, skipped = false;

    function flushPara() {
      if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; }
    }
    function flushList() {
      if (list) { out.push('</' + list + '>'); list = null; }
    }

    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) { flushPara(); flushList(); return; }
      if (/^(-{3,}|\*{3,})$/.test(line)) { flushPara(); flushList(); out.push('<hr>'); return; }
      var m;
      if ((m = line.match(/^###\s+(.*)$/))) { flushPara(); flushList(); out.push('<h3>' + inline(m[1]) + '</h3>'); return; }
      if ((m = line.match(/^##\s+(.*)$/))) { flushPara(); flushList(); out.push('<h2>' + inline(m[1]) + '</h2>'); return; }
      if ((m = line.match(/^#\s+(.*)$/))) {
        flushPara(); flushList();
        if (skipFirstH1 && !skipped) { skipped = true; return; }
        out.push('<h1>' + inline(m[1]) + '</h1>'); return;
      }
      if ((m = line.match(/^[-•]\s+(.*)$/))) {
        flushPara();
        if (list !== 'ul') { flushList(); out.push('<ul>'); list = 'ul'; }
        out.push('<li>' + inline(m[1]) + '</li>'); return;
      }
      if ((m = line.match(/^(\d{1,2})\.\s+(.*)$/))) {
        flushPara();
        if (list !== 'ol') { flushList(); out.push('<ol>'); list = 'ol'; }
        out.push('<li>' + inline(m[2]) + '</li>'); return;
      }
      flushList();
      para.push(line);
    });
    flushPara(); flushList();
    return out.join('\n');
  }

  /* ---------------- audio ---------------- */

  function setChapter(pack, ch, autoplay) {
    now = { packId: pack.id, pack: pack, chapter: ch };
    var url = new URL(ch.audio, location.href).href;
    if (audio.dataset.url !== url) {
      audio.dataset.url = url;
      audio.src = ch.audio;
    }
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: ch.title, artist: pack.title, album: pack.subtitle || pack.title,
          artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }]
        });
        navigator.mediaSession.setActionHandler('play', function () { audio.play(); });
        navigator.mediaSession.setActionHandler('pause', function () { audio.pause(); });
        navigator.mediaSession.setActionHandler('seekbackward', function () { skip(-15); });
        navigator.mediaSession.setActionHandler('seekforward', function () { skip(15); });
      } catch (e) { }
    }
    if (autoplay) audio.play().catch(function () { });
  }

  function skip(sec) {
    if (!now) return;
    var target = Math.max(0, Math.min(audio.duration || 0, audio.currentTime + sec));
    audio.currentTime = target;
    savePos(now.packId, now.chapter.id, target, audio.duration || 0);
    paintPlayer();
  }

  audio.addEventListener('timeupdate', function () {
    if (!now) return;
    if (Date.now() - lastSave > 3000) {
      lastSave = Date.now();
      savePos(now.packId, now.chapter.id, audio.currentTime, audio.duration || 0);
    }
    paintPlayer();
  });
  audio.addEventListener('pause', function () {
    if (now) savePos(now.packId, now.chapter.id, audio.currentTime, audio.duration || 0);
    paintPlayer(); paintMini();
  });
  audio.addEventListener('play', function () { paintPlayer(); paintMini(); });
  audio.addEventListener('ended', function () {
    if (now) savePos(now.packId, now.chapter.id, audio.duration || 0, audio.duration || 0);
    paintPlayer();
  });
  window.addEventListener('pagehide', function () {
    if (now) savePos(now.packId, now.chapter.id, audio.currentTime, audio.duration || 0);
  });

  function paintPlayer() {
    var seek = document.getElementById('seek');
    if (!seek || !now) return;
    var dur = audio.duration || chapterDur(now.pack, now.chapter) || 0;
    if (!seek.dataset.dragging) seek.value = dur ? (audio.currentTime / dur) * 1000 : 0;
    var cur = document.getElementById('cur'), tot = document.getElementById('tot');
    if (cur) cur.textContent = clock(audio.currentTime);
    if (tot) tot.textContent = clock(dur);
    var btn = document.getElementById('playBtn');
    if (btn) btn.textContent = audio.paused ? '▶' : '❚❚';
  }

  function paintMini() {
    var old = document.querySelector('.mini');
    if (old) old.remove();
    if (!now || audio.paused) return;
    if (/\/play$/.test(location.hash)) return;
    var bar = document.createElement('div');
    bar.className = 'mini';
    bar.innerHTML = '<button aria-label="إيقاف مؤقت">❚❚</button>' +
      '<span class="t">' + esc(now.chapter.title) + '</span>' +
      '<button aria-label="فتح المشغل">▸</button>';
    bar.querySelectorAll('button')[0].onclick = function (e) { e.stopPropagation(); audio.pause(); };
    bar.onclick = function () { location.hash = '#/pack/' + now.packId + '/ch/' + now.chapter.id + '/play'; };
    document.body.appendChild(bar);
  }

  /* ---------------- offline audio ---------------- */

  function audioUrl(ch) { return new URL(ch.audio, location.href).href; }

  function isDownloaded(ch) {
    if (!('caches' in window)) return Promise.resolve(false);
    return caches.open(AUDIO_CACHE).then(function (c) { return c.match(audioUrl(ch)); })
      .then(function (r) { return !!r; }).catch(function () { return false; });
  }

  function downloadChapter(ch, onProgress) {
    if (!('caches' in window)) return Promise.reject(new Error('no cache'));
    var url = audioUrl(ch);
    return caches.open(AUDIO_CACHE).then(function (cache) {
      return cache.match(url).then(function (hit) {
        if (hit) return true;
        return fetch(url).then(function (resp) {
          if (!resp.ok) throw new Error('audio ' + resp.status);
          var total = parseInt(resp.headers.get('content-length') || '0', 10);
          var reader = resp.body.getReader();
          var chunks = [], got = 0;
          function pump() {
            return reader.read().then(function (r) {
              if (r.done) {
                var blob = new Blob(chunks, { type: 'audio/mpeg' });
                return cache.put(url, new Response(blob, {
                  headers: {
                    'Content-Type': 'audio/mpeg',
                    'Content-Length': String(blob.size),
                    'Accept-Ranges': 'bytes'
                  }
                })).then(function () { return true; });
              }
              chunks.push(r.value);
              got += r.value.length;
              if (onProgress) onProgress(total ? Math.round(got * 100 / total) : 0);
              return pump();
            });
          }
          return pump();
        });
      });
    });
  }

  /* ---------------- views ---------------- */

  function header(title, sub, backHash, isHome) {
    return '<div class="top' + (isHome ? ' home' : '') + '">' +
      (backHash ? '<div class="row"><button class="back" data-back="' + backHash + '" aria-label="رجوع">→</button>' +
        '<h2>' + esc(title) + '</h2></div>'
        : '<h1>' + esc(title) + '</h1>') +
      (sub ? '<p class="sub"' + (backHash ? ' style="margin-inline-start:50px"' : '') + '>' + esc(sub) + '</p>' : '') +
      '</div>';
  }

  /* one card for a chapter, shared by the home list and the subject page */
  function chapterCard(pack, ch, num) {
    var pct = chapterPercent(pack, ch);
    var done = chapterDone(pack, ch);
    var dur = chapterDur(pack, ch);
    return '<a class="card" href="#/pack/' + encodeURIComponent(pack.id) + '/ch/' + encodeURIComponent(ch.id) + '">' +
      '<div class="meta" style="margin-top:0"><span class="grow" style="font-size:13px;color:#B98A2E;font-weight:700">' + num + '</span>' +
      '<span style="font-size:12px;color:#8A9793">' + (ch.audio ? clock(dur) : 'نص') + '</span></div>' +
      '<h3 style="margin-top:6px">' + esc(ch.title) + '</h3>' +
      '<div class="meta"><span class="grow">' + (done ? '' : '<bdi>' + pct + '%</bdi>') + '</span>' +
      '<span class="pct' + (done ? ' done' : '') + '">' + (done ? 'خلصت' : '') + '</span></div>' +
      '<div class="bar' + (done ? ' done' : '') + '"><i style="width:' + (done ? 100 : pct) + '%"></i></div>' +
      '</a>';
  }

  function renderHome() {
    app.innerHTML = header('محاضراتي', 'محاضرات الدبلوم — تسمعها وتقراها في أي وقت', null, true) +
      '<div class="wrap" id="homeBody"><p class="note">بيفتح…</p></div>';
    paintMini();
    loadPacks().then(function (list) {
      var body = document.getElementById('homeBody');
      if (!body) return;
      var rows = [];
      list.forEach(function (p) {
        p.chapters.forEach(function (ch) { rows.push({ pack: p, ch: ch }); });
      });
      if (!rows.length) {
        body.innerHTML = '<div class="empty"><h3>مفيش محاضرات</h3><p>حزمة المادة مش موجودة في الموقع.</p></div>';
        return;
      }
      var multi = list.length > 1;
      body.innerHTML = rows.map(function (x, i) {
        var label = '';
        if (multi && (i === 0 || rows[i - 1].pack !== x.pack)) {
          label = '<div style="margin:22px 0 10px;padding:12px 16px;border-radius:16px;background:linear-gradient(135deg,#1E5B54,#14524A);color:#fff;box-shadow:0 2px 8px rgba(11,58,40,.18)">' +
            '<div style="font-weight:800;font-size:17px;letter-spacing:.2px">' + esc(x.pack.title) + '</div>' +
            (x.pack.subtitle ? '<div style="font-size:12px;opacity:.85;margin-top:3px">' + esc(x.pack.subtitle) + '</div>' : '') + '</div>';
        }
        return label + chapterCard(x.pack, x.ch, i + 1);
      }).join('');
    }).catch(function () {
      var body = document.getElementById('homeBody');
      if (body) body.innerHTML = '<div class="empty"><h3>مش قادر أقرا المواد</h3><p>جرّب تحديث الصفحة.</p></div>';
    });
  }

  function renderPack(packId) {
    app.innerHTML = '<div id="packBody"><div class="wrap"><p class="note">بيفتح…</p></div></div>';
    paintMini();
    loadPacks().then(function () {
      var pack = findPack(packId);
      if (!pack) { app.innerHTML = header('مش موجود', '', '#/', false) + '<div class="wrap"><div class="empty"><h3>المادة مش موجودة</h3></div></div>'; return; }
      app.innerHTML = header(pack.title, pack.subtitle || pack.chapters.length + ' محاضرة', '#/', false) +
        '<div class="wrap">' +
        '<input class="search" id="q" type="search" placeholder="ابحث في المحاضرات كلها" autocomplete="off">' +
        '<div id="results"></div>' +
        '<div id="chapters"></div>' +
        '</div>';

      document.getElementById('chapters').innerHTML = pack.chapters.map(function (ch) {
        return chapterCard(pack, ch, ch.order);
      }).join('');

      var q = document.getElementById('q');
      var t = null;
      q.addEventListener('input', function () {
        clearTimeout(t);
        var value = q.value;
        t = setTimeout(function () { runSearch(pack, value); }, 140);
      });
    });
  }

  function runSearch(pack, query) {
    var box = document.getElementById('results');
    var chaptersBox = document.getElementById('chapters');
    if (!box) return;
    if (normalize(query).length < 2) {
      box.innerHTML = '';
      if (chaptersBox) chaptersBox.style.display = '';
      return;
    }
    if (chaptersBox) chaptersBox.style.display = 'none';
    box.innerHTML = '<p class="note">بيدوّر…</p>';

    var q = normalize(query);
    var hits = [];
    var chain = Promise.resolve();
    pack.chapters.forEach(function (ch) {
      chain = chain.then(function () {
        return chapterText(ch).then(function (text) {
          if (hits.length > 60) return;
          var parts = [['المحاضرة', text]];
          if (ch.terms.length) {
            parts.push(['المصطلحات', ch.terms.map(function (t) {
              return (t.ar || '') + ' — ' + (t.en || '') + ': ' + (t.def || '');
            }).join('\n')]);
          }
          if (ch.summary.length) parts.push(['الملخص', ch.summary.join('\n')]);
          if (ch.questions.length) {
            parts.push(['الأسئلة', ch.questions.map(function (x) { return x.q + '\n' + x.a; }).join('\n')]);
          }
          parts.forEach(function (part) {
            var raw = part[1], norm = normalize(raw);
            var from = 0, count = 0;
            while (count < 3) {
              var idx = norm.indexOf(q, from);
              if (idx < 0) break;
              var start = Math.max(0, idx - 45);
              var end = Math.min(raw.length, idx + q.length + 70);
              var snip = raw.slice(start, end).replace(/\s+/g, ' ').trim();
              hits.push({
                ch: ch, where: part[0],
                text: (start > 0 ? '…' : '') + snip + (end < raw.length ? '…' : '')
              });
              count++;
              from = idx + q.length;
            }
          });
        }).catch(function () { });
      });
    });

    chain.then(function () {
      if (!hits.length) {
        box.innerHTML = '<p class="results-head">مفيش نتيجة للكلمة دي.</p>';
        return;
      }
      box.innerHTML = '<p class="results-head">نتايج البحث (' + hits.length + ')</p>' +
        hits.map(function (h) {
          return '<a class="card hit" href="#/pack/' + encodeURIComponent(pack.id) + '/ch/' + encodeURIComponent(h.ch.id) + '">' +
            '<div class="where">' + esc(h.where) + ' <span>· ' + esc(h.ch.title) + '</span></div>' +
            '<p>' + esc(h.text) + '</p></a>';
        }).join('');
    });
  }

  function renderChapter(packId, chId) {
    app.innerHTML = '<div class="wrap"><p class="note">بيفتح…</p></div>';
    paintMini();
    loadPacks().then(function () {
      var pack = findPack(packId), ch = findChapter(pack, chId);
      if (!pack || !ch) {
        app.innerHTML = header('مش موجود', '', '#/', false) + '<div class="wrap"><div class="empty"><h3>الفصل مش موجود</h3></div></div>';
        return;
      }
      chapterText(ch).then(function (text) {
        var e = entry(pack.id, ch.id);
        var dur = chapterDur(pack, ch);
        var done = chapterDone(pack, ch);
        var hint = !ch.audio ? 'المحاضرة دي مكتوبة بس، مفيش صوت.'
          : done ? 'خلصت المحاضرة دي'
            : (e.pos > 2 ? 'هيكمل من ' + clock(e.pos) : clock(dur));

        var terms = ch.terms.length ? '<div class="sect-title">المصطلحات</div>' +
          ch.terms.map(function (t) {
            return '<div class="term"><div><span class="ar">' + esc(t.ar) + '</span>' +
              (t.en ? '<span class="en">' + esc(t.en) + '</span>' : '') + '</div>' +
              (t.def ? '<div class="def">' + esc(t.def) + '</div>' : '') + '</div>';
          }).join('') : '';

        var summary = ch.summary.length ? '<div class="sect-title">الملخص</div><ul class="summary">' +
          ch.summary.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' : '';

        var qa = ch.questions.length ? '<div class="sect-title">أسئلة الامتحان</div>' +
          ch.questions.map(function (x, i) {
            return '<div class="qa"><div class="q">' + (i + 1) + '. ' + esc(x.q) + '</div>' +
              '<div class="a">' + esc(x.a) + '</div>' +
              '<button class="btn ghost small" data-qa="1" style="margin-top:10px">إظهار الإجابة</button></div>';
          }).join('') : '';

        app.innerHTML = header(ch.title, pack.title, '#/pack/' + encodeURIComponent(pack.id), false) +
          '<div class="wrap">' +
          (ch.subtitle ? '<div class="meta" style="color:#B98A2E;font-weight:700;font-size:12px;margin-bottom:10px">' + esc(ch.subtitle) + '</div>' : '') +
          '<div class="lecture">' + mdToHtml(text, true) + '</div>' +
          terms + summary + qa +
          '</div>' +
          '<div class="bottom">' +
          '<span class="hint" id="hint">' + esc(hint) + '</span>' +
          '<button class="btn" id="listen"' + (ch.audio ? '' : ' disabled') + '>اسمع المحاضرة</button>' +
          '</div>';

        document.querySelectorAll('[data-qa]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var box = btn.closest('.qa');
            box.classList.toggle('open');
            btn.textContent = box.classList.contains('open') ? 'إخفاء الإجابة' : 'إظهار الإجابة';
          });
        });

        var listen = document.getElementById('listen');
        if (listen && ch.audio) {
          listen.addEventListener('click', function () {
            setChapter(pack, ch, true);
            location.hash = '#/pack/' + encodeURIComponent(pack.id) + '/ch/' + encodeURIComponent(ch.id) + '/play';
          });
        }
      }).catch(function () {
        app.innerHTML = header(ch.title, '', '#/pack/' + encodeURIComponent(pack.id), false) +
          '<div class="wrap"><div class="empty"><h3>ملف المحاضرة مش مقروء</h3></div></div>';
      });
    });
  }

  /* say why the sound did not start, instead of one generic line */
  function playWithReason() {
    var p = audio.play();
    if (!p || !p.catch) return;
    p.catch(function (err) {
      var e = audio.error, why = '';
      if (e) {
        why = e.code === 1 ? 'التشغيل اتلغى'
          : e.code === 2 ? 'الجهاز مش قادر يقرا الملف'
          : e.code === 3 ? 'الملف اتقطع أثناء التحميل'
          : e.code === 4 ? 'صيغة الصوت مش مدعومة على الجهاز ده'
          : '';
      } else if (err && err.name === 'NotAllowedError') {
        why = 'المتصفح محتاج تدوس تشغيل تاني';
      } else if (err && err.message) {
        why = err.message;
      }
      toast(why ? 'مش قادر أشغّل الصوت: ' + why : 'مش قادر أشغّل الصوت');
      var n = document.getElementById('dlNote');
      if (n) n.textContent = 'لو الصوت مش بيشتغل، دوس «حمّل الفصل ده» وبعدها شغّله من الجهاز.';
    });
  }

  function renderPlayer(packId, chId) {
    loadPacks().then(function () {
      var pack = findPack(packId), ch = findChapter(pack, chId);
      if (!pack || !ch || !ch.audio) { location.hash = '#/'; return; }

      var same = now && now.packId === packId && now.chapter.id === ch.id;
      if (!same) {
        setChapter(pack, ch, false);
        var saved = entry(packId, chId).pos || 0;   // seconds
        var dur = chapterDur(pack, ch);
        if (saved > 0 && (!dur || saved < dur - 1.5)) {
          var apply = function () { try { audio.currentTime = saved; } catch (e) { } };
          if (audio.readyState >= 1) apply();
          else audio.addEventListener('loadedmetadata', function once() {
            audio.removeEventListener('loadedmetadata', once);
            apply();
          });
        }
      }

      app.innerHTML = header('المشغل', pack.title, '#/pack/' + encodeURIComponent(pack.id) + '/ch/' + encodeURIComponent(ch.id), false) +
        '<div class="player">' +
        '<div class="cover">♪</div>' +
        '<h2>' + esc(ch.title) + '</h2>' +
        '<p class="sub">' + esc(pack.title) + (ch.subtitle ? ' · ' + esc(ch.subtitle) : '') + '</p>' +
        '<input class="seek" id="seek" type="range" min="0" max="1000" value="0" aria-label="موضع التشغيل">' +
        '<div class="times"><span id="cur">0:00</span><span id="tot">' + clock(chapterDur(pack, ch)) + '</span></div>' +
        '<div class="controls">' +
        '<button class="skip" id="back15">−١٥ ث</button>' +
        '<button class="round" id="playBtn">▶</button>' +
        '<button class="skip" id="fwd15">+١٥ ث</button>' +
        '</div>' +
        '<div class="extra">' +
        '<button class="chip" id="speed">السرعة <bdi>1×</bdi></button>' +
        '<button class="chip gold" id="dl">حمّل الفصل ده</button>' +
        '</div>' +
        '<p class="note" id="dlNote">التنزيل بيخلي الفصل يشتغل من غير إنترنت.</p>' +
        '</div>';

      document.getElementById('playBtn').onclick = function () {
        if (audio.paused) playWithReason();
        else audio.pause();
        paintPlayer();
      };
      document.getElementById('back15').onclick = function () { skip(-15); };
      document.getElementById('fwd15').onclick = function () { skip(15); };

      var seek = document.getElementById('seek');
      seek.addEventListener('input', function () {
        seek.dataset.dragging = '1';
        document.getElementById('cur').textContent = clock((seek.value / 1000) * (audio.duration || 0));
      });
      seek.addEventListener('change', function () {
        delete seek.dataset.dragging;
        var dur = audio.duration || 0;
        audio.currentTime = (seek.value / 1000) * dur;
        savePos(pack.id, ch.id, audio.currentTime, dur);
      });

      var speedBtn = document.getElementById('speed');
      speedBtn.innerHTML = 'السرعة <bdi>' + audio.playbackRate + '×</bdi>';
      speedBtn.onclick = function () {
        var i = SPEEDS.indexOf(audio.playbackRate);
        var next = SPEEDS[(i + 1) % SPEEDS.length];
        audio.playbackRate = next;
        speedBtn.innerHTML = 'السرعة <bdi>' + next + '×</bdi>';
      };

      var dl = document.getElementById('dl');
      var note = document.getElementById('dlNote');
      isDownloaded(ch).then(function (yes) {
        if (yes) { dl.textContent = 'محمّل ✓'; dl.classList.add('on'); note.textContent = 'الفصل ده شغال من غير إنترنت.'; }
      });
      dl.onclick = function () {
        if (dl.disabled) return;
        dl.disabled = true;
        dl.textContent = 'بيتحمّل…';
        downloadChapter(ch, function (p) { dl.textContent = 'بيتحمّل… ' + p + '%'; })
          .then(function () {
            dl.textContent = 'محمّل ✓';
            dl.classList.add('on');
            note.textContent = 'الفصل ده شغال من غير إنترنت.';
            toast('تم تنزيل الفصل');
          })
          .catch(function () {
            dl.disabled = false;
            dl.textContent = 'حمّل الفصل ده';
            note.textContent = 'التنزيل مش ناجح. جرّب تاني وانت متصل.';
          });
      };

      if (!audio.paused) audio.play().catch(function () { });
      paintPlayer();
    });
  }

  /* ---------------- router ---------------- */

  function route() {
    var hash = location.hash.replace(/^#\/?/, '');
    var parts = hash.split('/').filter(Boolean);
    window.scrollTo(0, 0);
    if (!parts.length) return renderHome();
    if (parts[0] === 'pack' && parts[1]) {
      if (parts[2] === 'ch' && parts[3]) {
        if (parts[4] === 'play') return renderPlayer(decodeURIComponent(parts[1]), decodeURIComponent(parts[3]));
        return renderChapter(decodeURIComponent(parts[1]), decodeURIComponent(parts[3]));
      }
      return renderPack(decodeURIComponent(parts[1]));
    }
    renderHome();
  }

  document.addEventListener('click', function (e) {
    var back = e.target.closest('[data-back]');
    if (back) {
      e.preventDefault();
      var h = back.getAttribute('data-back');
      if (h === '#/' || !history.length) location.hash = h; else location.hash = h;
    }
  });

  window.addEventListener('hashchange', route);

  /* first run: keep one chapter's audio for offline, quietly */
  function prefetchFirstChapter() {
    if (!('caches' in window)) return;
    if (localStorage.getItem('prefetched') === '1') return;
    loadPacks().then(function (list) {
      if (!list.length || !list[0].chapters.length) return;
      var ch = list[0].chapters[0];
      if (!ch.audio) return;
      return downloadChapter(ch).then(function () {
        localStorage.setItem('prefetched', '1');
      });
    }).catch(function () { });
  }

  route();
  setTimeout(prefetchFirstChapter, 2500);

  if ('serviceWorker' in navigator) {
    var hadController = !!navigator.serviceWorker.controller;
    var reloading = false;
    function reloadOnce() {
      if (reloading) return;
      if (sessionStorage.getItem('sw-reloaded') === '1') return;
      reloading = true;
      try { sessionStorage.setItem('sw-reloaded', '1'); } catch (e) { }
      location.reload();
    }
    /* a newer worker took over: reload once so the page runs the new code */
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController) reloadOnce();
    });
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        /* ask the network for a new sw.js on every launch, not just once a day */
        try { reg.update(); } catch (e) { }
        reg.addEventListener('updatefound', function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', function () {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              try { nw.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { }
              reloadOnce();
            }
          });
        });
      }).catch(function () { });
    });
  }
})();


