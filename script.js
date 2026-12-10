/*
  SK Aneke Hall of Fame — kiosk runtime.

  Plain ES5-ish JavaScript, no build step, runs from file:// in Edge kiosk mode.
  Data lives in data/content.js (window.HOF_CONTENT); this file only presents it.

  Structure
    helpers        small formatting + markup utilities
    chrome         stage scaling, top bar, flight curtain
    routes         hash router with a small back stack
    views          welcome, history, nigerian air force, chiefs,
                   college, air warfare
    overlays       photo viewer (lightbox), record viewer, film player, idle
*/
(function () {
  'use strict';

  var C = window.HOF_CONTENT || {};
  var DECADES = C.decades || [];
  var EVENTS = (C.events || []).slice();
  var CHIEFS = C.chiefs || [];
  var PAST_CHIEFS = CHIEFS.filter(function (chief) { return !chief.serving && !!chief.to; });
  var FILMS = C.films || [];
  var COLLEGE = (C.chronicles && C.chronicles.college) || { items: [] };
  var DAW = (C.chronicles && C.chronicles.daw) || { items: [] };

  var FALLBACK_PHOTO = COLLEGE.hero || (DAW.hero || 'assets/icons/afcsc.png');
  var CURTAIN_MS = 720;
  var IDLE_MS = 300000;

  /* ============================================================
     helpers
     ============================================================ */

  /* Title case for headings and titles. content.js is written in sentence
     case; every title shown on screen goes through this so headings read the
     same everywhere, including titles added to content.js later.
     Rule (Chicago style): capitalise each word, and both parts of a
     hyphenated word; keep articles, short conjunctions and short
     prepositions in lower case unless they open or close the title or follow
     a colon or dash. Words that already contain capitals (MiG-21, NAF, J.O.)
     are never changed. */
  var MINOR_WORDS = /^(a|an|the|and|but|or|nor|for|so|yet|as|at|by|in|of|on|per|to|via|vs|from|with|into|onto|upon)$/;

  function titleCase(text) {
    if (!text) return text;
    var parts = String(text).split(/(\s+)/);
    var words = [];
    parts.forEach(function (w, i) { if (/\S/.test(w)) words.push(i); });
    words.forEach(function (i, n) {
      var prev = n > 0 ? parts[words[n - 1]] : '';
      var forced = n === 0 || n === words.length - 1 || /[:–—]$/.test(prev) || /^[(“"‘]/.test(parts[i]);
      parts[i] = parts[i].split('-').map(function (piece, k) {
        var m = piece.match(/^([^A-Za-z0-9]*)([A-Za-z][\s\S]*)$/);
        if (!m) return piece;
        var core = m[2];
        if (core !== core.toLowerCase()) return piece;
        var bare = core.replace(/[^A-Za-z']+$/, '');
        if (MINOR_WORDS.test(bare) && !(forced && k === 0)) return piece;
        return m[1] + core.charAt(0).toUpperCase() + core.slice(1);
      }).join('-');
    });
    return parts.join('');
  }

  function titleCaseContent(content) {
    (content.decades || []).forEach(function (d) { d.title = titleCase(d.title); });
    (content.events || []).forEach(function (e) { e.title = titleCase(e.title); });
    (content.films || []).forEach(function (f) { f.title = titleCase(f.title); f.subtitle = titleCase(f.subtitle); });
    (content.chiefs || []).forEach(function (c) { c.rank = titleCase(c.rank); });
    var chronicles = content.chronicles || {};
    Object.keys(chronicles).forEach(function (key) {
      var ch = chronicles[key];
      ch.title = titleCase(ch.title);
      ch.eyebrow = titleCase(ch.eyebrow);
      ch.heroCaption = titleCase(ch.heroCaption);
      (ch.items || []).forEach(function (item) { item.title = titleCase(item.title); });
    });
  }
  titleCaseContent(C);

  var MOJIBAKE = [
    ['â€“', '–'], ['â€”', '—'], ['â€™', '’'], ['â€˜', '‘'], ['â€œ', '“'], ['â€\u009d', '”'],
    ['Â·', '·'], ['Â ', ' '], ['Ã©', 'é'], ['Ã¡', 'á'], ['Ã³', 'ó'], ['â€¦', '…'], ['Â', '']
  ];

  function fix(text) {
    var s = String(text == null ? '' : text);
    for (var i = 0; i < MOJIBAKE.length; i++) s = s.split(MOJIBAKE[i][0]).join(MOJIBAKE[i][1]);
    return s;
  }

  function esc(text) {
    return fix(text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function byId(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function parseISO(text) {
    if (!text) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text));
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function fmtDate(text) {
    var d = parseISO(text);
    if (!d) return fix(text || '');
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function yearOf(iso) {
    var d = parseISO(iso);
    return d ? d.getFullYear() : null;
  }

  function span(from, to, now) {
    var a = yearOf(from), b = to ? yearOf(to) : null;
    if (!a) return fix(from || '');
    if (!b) return a + ' – ' + (now || 'today');
    return a + ' – ' + b;
  }

  function initials(name) {
    var parts = String(name || '').replace(/[^A-Za-z ]/g, ' ').trim().split(/\s+/);
    if (!parts[0]) return 'NAF';
    var first = parts[0].charAt(0);
    var last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
    return (first + last).toUpperCase();
  }

  function ordinal(n) {
    var n2 = Math.abs(n) % 100;
    var suffix = ['th', 'st', 'nd', 'rd'];
    var k = n2 % 10;
    return n + (n2 >= 11 && n2 <= 13 ? 'th' : (suffix[k] || 'th'));
  }

  function tenureText(from, to) {
    var a = parseISO(from);
    var b = to ? parseISO(to) : new Date();
    if (!a || !b || b < a) return '';
    var months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
    if (b.getDate() >= a.getDate()) months += 1;
    var years = Math.floor(months / 12);
    var rest = months % 12;
    var parts = [];
    if (years) parts.push(years + (years === 1 ? ' year' : ' years'));
    if (rest) parts.push(rest + (rest === 1 ? ' month' : ' months'));
    if (!parts.length) parts.push('under a month');
    return parts.join(', ');
  }

  function photoOf(event) {
    var list = (event && event.photos) || [];
    for (var i = 0; i < list.length; i++) if (list[i]) return list[i];
    return FALLBACK_PHOTO;
  }

  function portraitOf(chief) { return chief.portrait || chief.photo || FALLBACK_PHOTO; }

  function imgTag(src, alt, cls) {
    return '<img class="' + (cls || '') + '" src="' + esc(src || FALLBACK_PHOTO) + '" alt="' + esc(alt || '') +
      '" loading="lazy" draggable="false" onerror="this.style.opacity=0" />';
  }

  function eventsIn(from, to) {
    return EVENTS.filter(function (e) { return e.year >= from && e.year <= to; });
  }

  function eraOf(year) {
    for (var i = 0; i < DECADES.length; i++) if (year >= DECADES[i].from && year <= DECADES[i].to) return i;
    return 0;
  }

  function filmForYear(year) {
    for (var i = 0; i < FILMS.length; i++) if (FILMS[i].year && FILMS[i].year === year) return FILMS[i];
    return nearestFilm(year);
  }

  function nearestFilm(year) {
    var withYear = FILMS.filter(function (f) { return f.year; });
    if (!withYear.length) return null;
    var best = withYear[0];
    for (var i = 1; i < withYear.length; i++) {
      if (Math.abs(withYear[i].year - year) < Math.abs(best.year - year)) best = withYear[i];
    }
    return Math.abs(best.year - year) <= 8 ? best : null;
  }

  function filmStill(film) {
    if (!film) return FALLBACK_PHOTO;
    if (film.still) return film.still;
    var hit = EVENTS.filter(function (e) { return e.year === film.year && e.photos && e.photos.length; })[0];
    return hit ? photoOf(hit) : DAW.hero || FALLBACK_PHOTO;
  }

  function filmById(id) {
    for (var i = 0; i < FILMS.length; i++) if (FILMS[i].id === id) return FILMS[i];
    return null;
  }

  function firstLine(event) {
    var text = (event && event.text) || [];
    return text.length ? text[0] : '';
  }

  function rng(seed) {
    var s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }

  /* ============================================================
     sections
     ============================================================ */

  var WELCOME_SECTION = { key: 'welcome', no: '01', title: 'Welcome' };

  var SECTIONS = [
    { key: 'history', no: '02', title: 'History', short: 'History', blurb: 'The Four Galleries', route: '#/history' },
    { key: 'naf', no: '03', title: 'Nigerian Air Force', short: 'Air Force', blurb: 'Eras and the Full Timeline', route: '#/naf' },
    { key: 'chiefs', no: '04', title: 'Chiefs of the Air Staff', short: 'Chiefs', blurb: 'Twenty-Three Commanders', route: '#/chiefs' },
    { key: 'college', no: '05', title: 'The College', short: 'College', blurb: 'Records of the College', route: '#/college' },
    { key: 'daw', no: '06', title: 'Air Warfare', short: 'Air Warfare', blurb: 'The Department, 1977 to Today', route: '#/daw' }
  ];

  function sectionOf(key) {
    for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].key === key) return SECTIONS[i];
    return SECTIONS[0];
  }

  /* ============================================================
     state
     ============================================================ */

  var state = {
    current: null,
    era: 0,
    year: null,
    moment: 0,
    chapter: 0,
    suppressClick: false,
    skipCurtain: false,
    films: { index: 0 },
    record: { set: null, index: 0, photoIndex: 0, returnFilm: null },
    filmResumeTime: 0,
    lightbox: { list: [], index: 0, collection: '' },
    idleTimer: null,
    transitioning: false,
    drag: null
  };

  var dom = {};

  /* ============================================================
     chrome
     ============================================================ */

  function scaleStage() {
    if (!dom.stage) return;
    var scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    dom.stage.style.transform = 'scale(' + scale + ')';
  }

  function setChrome(section) {
    var isWelcome = section.key === 'welcome';
    dom.topbar.classList.toggle('hidden', isWelcome);
    if (!isWelcome) {
      byId('section-n').textContent = section.no;
      byId('section-title').textContent = section.title;
      var toHistory = section.key !== 'history';
      byId('topbar-back').dataset.route = toHistory ? '#/history' : '#/welcome';
      byId('topbar-back-label').textContent = 'Back';
    }
    document.body.dataset.section = section.key;
  }

  function showCurtain(section, onCovered) {
    var crest = 'assets/icons/naf.png';
    var layer = document.createElement('div');
    layer.className = 'curtain is-in';
    layer.innerHTML =
      '<div class="curtain-lead"></div>' +
      '<div class="curtain-main">' +
      '<span class="curtain-bar"></span>' +
      '<svg class="curtain-jet" viewBox="0 0 200 80" aria-hidden="true"><path d="M4 44l52-10 30-26 12 2-14 24 44-6 26-14 10 3-12 17 26-2 6 6-6 6-26-2 12 17-10 3-26-14-44-6 14 24-12 2-30-26-52-10z"/></svg>' +
      '<span class="curtain-contrail curtain-contrail--a"></span>' +
      '<span class="curtain-contrail curtain-contrail--b"></span>' +
      '<div class="curtain-inner">' +
      '<img class="curtain-crest" src="' + crest + '" alt="" onerror="this.style.display=\'none\'" />' +
      '<div class="curtain-body">' +
      '<span class="curtain-n">' + esc(section.key === 'welcome' ? 'History 01 · Welcome' : 'History ' + section.no + ' · ' + section.title) + '</span>' +
      '<span class="curtain-title">' + esc(section.key === 'welcome' ? 'The History Experience' : section.title) + '</span>' +
      '</div></div></div>';
    dom.stage.appendChild(layer);
    setTimeout(function () { if (onCovered) onCovered(); }, 520);
    setTimeout(function () {
      layer.classList.remove('is-in');
      layer.classList.add('is-out');
    }, 560);
    setTimeout(function () { layer.remove(); }, 1240);
  }

  function enterTimeline(era, year) {
    var explorer = byId('era-explorer');
    var target = hashFor('naf', { era: era, year: year });
    if (!explorer) { navigate(target); return; }
    explorer.classList.add('is-collapsing');
    state.skipCurtain = true;
    setTimeout(function () { navigate(target); }, 280);
  }

  /* ============================================================
     router
     ============================================================ */

  function parseHash() {
    var raw = location.hash || '#/welcome';
    var s = raw.replace(/^#\/?/, '');
    var qi = s.indexOf('?');
    var name = (qi >= 0 ? s.slice(0, qi) : s).replace(/\/+$/, '') || 'welcome';
    var params = {};
    if (qi >= 0) {
      s.slice(qi + 1).split('&').forEach(function (pair) {
        if (!pair) return;
        var eq = pair.indexOf('=');
        var k = eq >= 0 ? pair.slice(0, eq) : pair;
        var v = eq >= 0 ? pair.slice(eq + 1) : '';
        try { params[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { params[k] = v; }
      });
    }
    return { name: name, params: params };
  }

  function hashFor(name, params) {
    var bits = [];
    Object.keys(params || {}).forEach(function (k) {
      if (params[k] === null || params[k] === undefined || params[k] === '') return;
      bits.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k])));
    });
    return '#/' + name + (bits.length ? '?' + bits.join('&') : '');
  }

  function navigate(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  }

  /* ============================================================
     view helpers
     ============================================================ */

  function masthead(eyebrow, title, blurb) {
    return '<div class="masthead">' +
      (eyebrow ? '<span class="eyebrow">' + esc(eyebrow) + '</span>' : '') +
      '<h2>' + esc(title) + '</h2>' +
      (blurb ? '<p>' + esc(blurb) + '</p>' : '') +
      '</div>';
  }

  function revealAll(root) {
    var items = qsa('.reveal', root);
    if (!items.length) return;
    if (!('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('is-in'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        var delay = +(el.dataset.delay || 0);
        setTimeout(function () { el.classList.add('is-in'); }, delay);
        io.unobserve(el);
      });
    }, { root: root, rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach(function (el) { io.observe(el); });
  }

  /* ============================================================
     VIEW — welcome
     ============================================================ */

  function viewWelcome() {
    var intro = filmById('intro') || FILMS[0] || {};

    var paths =
      '<svg class="welcome-paths" viewBox="0 0 1920 1080" preserveAspectRatio="none" aria-hidden="true">' +
      '<path d="M -60 940 C 420 800 760 1010 1160 890 S 1720 690 1990 760" stroke="var(--olive)" stroke-opacity="0.45" />' +
      '<path d="M -60 300 C 260 220 520 360 860 250" stroke="var(--aviation)" stroke-opacity="0.4" />' +
      '<path d="M 1100 1010 C 1350 900 1600 980 1990 860" stroke="var(--aviation)" stroke-opacity="0.4" />' +
      '</svg>';

    var jet = '<img class="welcome-jet" src="assets/aircraft/a-29-flypast.png" alt="" aria-hidden="true" />';

    var html = '<div class="screen-inner welcome">' +
      '<div class="welcome-grain"></div>' +
      '<div class="welcome-orb welcome-orb--l"></div>' +
      '<div class="welcome-orb welcome-orb--r"></div>' +
      '<div class="welcome-radar"></div>' +
      paths + jet +
      '<div class="welcome-corner welcome-corner--tl">' +
      '<span class="welcome-corner-n">01</span><span class="welcome-corner-rule"></span>' +
      '<span class="welcome-corner-title">Welcome</span></div>' +
      '<div class="welcome-corner welcome-corner--tr">' +
      '<button class="btn btn--paper btn--icon" data-act="exit-app" aria-label="Close">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>' +
      '<div class="welcome-corner welcome-corner--bl">' +
      '<span class="welcome-corner-kicker">Jaji · Kaduna State · Nigeria</span>' +
      '<span class="welcome-corner-value">10°49′N · 007°35′E</span></div>' +
      '<div class="welcome-corner welcome-corner--br">' +
      '<span class="welcome-corner-kicker">Air Faculty Established</span>' +
      '<span class="welcome-corner-value">26 February 1979</span></div>' +
      '<div class="welcome-body">' +
      '<div class="welcome-crest-wrap">' +
      '<svg class="welcome-rings" viewBox="0 0 200 200" aria-hidden="true">' +
      '<circle cx="100" cy="100" r="96" stroke-width="0.8" />' +
      '<circle cx="100" cy="100" r="88" stroke-width="0.5" stroke-dasharray="1 4" stroke-opacity="0.45" />' +
      '</svg>' +
      '<img class="welcome-crest" src="assets/icons/naf.png" alt="Nigerian Air Force crest" onerror="this.style.display=\'none\'" />' +
      '</div>' +
      '<p class="welcome-host">Armed Forces Command and Staff College, Jaji</p>' +
      '<div class="welcome-dept"><i></i>Department of Air Warfare<i></i></div>' +
      '<h1 class="welcome-title"><em>SK Aneke</em> Hall of Fame</h1>' +
      '<p class="welcome-lede">' + esc((C.meta && C.meta.tagline) || 'Six decades of Nigerian airpower.') + '</p>' +
      '<div class="welcome-actions">' +
      '<button class="welcome-enter" data-act="go" data-route="#/history">Touch to Explore' +
      '<span class="arrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></span></button>' +
      '</div>' +
      '</div></div>';

    return { html: html, after: function () {} };
  }

  /* ============================================================
     VIEW — history
     ============================================================ */

  var ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

  function viewHistory(params) {
    var start = parseInt(params && params.chapter, 10);
    var pastChiefs = CHIEFS.filter(function (chief) { return !!chief.to; });
    var lastChief = pastChiefs[pastChiefs.length - 1] || CHIEFS[CHIEFS.length - 1];
    if (!isNaN(start)) state.chapter = Math.max(0, Math.min(3, start));
    if (state.chapter > 3) state.chapter = 0;

    var timelineEvents = EVENTS.filter(function (event) { return event.photos && event.photos.length; });
    function firstPhotoAtYear(year) {
      for (var i = 0; i < timelineEvents.length; i++) {
        if (timelineEvents[i].year === year) return photoOf(timelineEvents[i]);
      }
      return timelineEvents.length ? photoOf(timelineEvents[0]) : FALLBACK_PHOTO;
    }

    var collegeItems = COLLEGE.items || [];
    var dawItems = DAW.items || [];
    var sections = [
      {
        key: 'naf', roman: 'I', name: 'Nigerian Air Force', short: 'Nigerian Air Force',
        range: (DECADES[0] ? DECADES[0].from : 1961) + ' – ' + (DECADES[DECADES.length - 1] ? DECADES[DECADES.length - 1].to : new Date().getFullYear()),
        cover: firstPhotoAtYear(1964),
        photos: [firstPhotoAtYear(1975), firstPhotoAtYear(2024)],
        summary: C.meta && C.meta.tagline || 'Six decades of Nigerian airpower.',
        highlights: [
          ['18 April 1964', 'The Nigerian Air Force Is Formally Established'],
          ['1975 – 1978', 'MiG-21 Fighters and the Technical Training School'],
          ['2024 – 2026', 'Diamond Jubilee and a New Generation of Aircraft']
        ]
      },
      {
        key: 'chiefs', roman: 'II', name: 'Past Chiefs of the Air Staff', short: 'Past Chiefs',
        range: pastChiefs.length && lastChief ? yearOf(pastChiefs[0].from) + ' – ' + yearOf(lastChief.to) : '1963 – Today',
        cover: lastChief ? portraitOf(lastChief) : FALLBACK_PHOTO,
        photos: pastChiefs.slice(-3).reverse().map(function (chief) { return portraitOf(chief); }),
        summary: 'The ' + pastChiefs.length + ' officers who led the service, their tenures and the defining moments of their commands.',
        highlights: pastChiefs.slice(-3).reverse().map(function (chief) {
          return [span(chief.from, chief.to), chief.name];
        })
      },
      {
        key: 'college', roman: 'III', name: 'The College', short: 'The College',
        range: '1976 – Today', cover: COLLEGE.hero || FALLBACK_PHOTO,
        photos: collegeItems.slice(0, 3).map(function (item) { return photoOf(item); }),
        summary: 'From the Army Command and Staff College of 1976 to today’s tri-service Armed Forces Command and Staff College.',
        highlights: collegeItems.slice(0, 3).map(function (item) { return [item.date, item.title]; })
      },
      {
        key: 'daw', roman: 'IV', name: 'Department of Air Warfare', short: 'Air Warfare',
        range: '1978 – Today', cover: DAW.hero || FALLBACK_PHOTO,
        photos: dawItems.slice(0, 3).map(function (item) {
          return item.photos && item.photos[0] || DAW.hero || FALLBACK_PHOTO;
        }),
        summary: 'How the College prepares commanders of Nigeria and her allies to plan and use airpower.',
        highlights: dawItems.slice(0, 3).map(function (item) { return [item.date, item.title]; })
      }
    ];

    var panels = sections.map(function (section, i) {
      var active = i === state.chapter;
      var photoStrip = section.photos.slice(0, 4).map(function (photo) {
        return '<span class="history-slider-thumb">' + imgTag(photo, section.short) + '</span>';
      }).join('');
      var highlights = section.highlights.map(function (highlight) {
        return '<button class="history-slider-highlight" data-act="go" data-route="#/' + section.key + '">' +
          '<span class="history-slider-date">' + esc(highlight[0]) + '</span>' +
          '<span class="history-slider-title">' + esc(highlight[1]) + '</span>' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></button>';
      }).join('');
      return '<section class="history-slider' + (active ? ' is-active' : '') + '" aria-label="' + esc(section.name) + '">' +
        '<button class="history-slider-collapsed" data-act="chapter" data-index="' + i + '" aria-expanded="' + (active ? 'true' : 'false') + '">' +
          '<span class="history-slider-cover">' + imgTag(section.cover, section.name) + '</span>' +
          '<span class="history-slider-shade"></span>' +
          '<span class="history-slider-roman">' + section.roman + '</span>' +
          '<span class="history-slider-vertical">' + esc(section.name) + '</span>' +
          '<span class="history-slider-bottom"><span>' + esc(section.range) + '</span><span class="history-slider-open">›</span></span>' +
        '</button>' +
        '<div class="history-slider-expanded">' +
          '<button class="history-slider-main-photo" data-act="go" data-route="#/' + section.key + '">' +
            imgTag(section.cover, section.name) +
            '<span class="history-slider-main-roman">' + section.roman + '</span>' +
            '<span class="history-slider-photo-strip">' + photoStrip + '</span>' +
          '</button>' +
          '<div class="history-slider-content">' +
            '<div class="history-slider-kicker">Section ' + section.roman + ' · ' + esc(section.range) + '</div>' +
            '<h1>' + esc(section.short) + '</h1><span class="history-slider-rule"></span>' +
            '<p class="history-slider-summary">' + esc(section.summary) + '</p>' +
            '<div class="history-slider-highlights-label">Highlights</div>' +
            '<div class="history-slider-highlights">' + highlights + '</div>' +
            '<button class="history-slider-explore" data-act="go" data-route="#/' + section.key + '">' +
              '<span>Explore This Section</span><span class="history-slider-explore-icon">›</span>' +
            '</button>' +
          '</div>' +
        '</div>' +
      '</section>';
    }).join('');

    return {
      html: '<div class="screen-inner history"><div class="history-sliders">' + panels + '</div></div>',
      after: function () {}
    };
  }

  function activateChapter(index) {
    if (index === state.chapter || index < 0 || index > 3) return;
    state.chapter = index;
    qsa('.history-slider').forEach(function (panel, i) {
      var active = i === index;
      panel.classList.toggle('is-active', active);
      var button = qs('.history-slider-collapsed', panel);
      if (button) button.setAttribute('aria-expanded', active ? 'true' : 'false');
    });
  }

  /* ============================================================
     VIEW — Nigerian Air Force (eras + timeline)
     ============================================================ */

  function eraEvents(index) {
    var d = DECADES[index];
    if (!d) return [];
    return eventsIn(d.from, d.to);
  }

  function yearsOfEra(index) {
    var map = {};
    var order = [];
    eraEvents(index).forEach(function (ev) {
      if (!map[ev.year]) { map[ev.year] = []; order.push(ev.year); }
      map[ev.year].push(ev);
    });
    order.sort(function (a, b) { return a - b; });
    return order.map(function (y) { return { year: y, events: map[y] }; });
  }

  function viewNaf(params) {
    var era = Math.max(0, Math.min(DECADES.length - 1, parseInt(params.era, 10) || 0));
    state.era = era;
    var year = parseInt(params.year, 10) || null;

    var html = '<div class="screen-inner naf">' +
      '<header class="page-head naf-head">' +
      masthead('Nigerian Air Force · 1964 to Today', 'Nigerian Air Force',
        'Six decades, opened like a folder. Choose an era to read its brief, or open the full timeline and move through the years.') +
      '<div class="head-tools">' +
      '<div class="naf-toggle">' +
      '<button data-act="naf-mode" data-mode="eras" class="' + (year ? '' : 'is-on') + '">Eras</button>' +
      '<button data-act="naf-mode" data-mode="timeline" class="' + (year ? 'is-on' : '') + '">Timeline</button>' +
      '</div>' +
      '<img class="head-crest" src="assets/icons/naf.png" alt="Nigerian Air Force crest" onerror="this.style.display=\'none\'" />' +
      '</div></header>';

    if (year) {
      var erev = eraEvents(era);
      var startIdx = 0;
      for (var j = 0; j < erev.length; j++) if (erev[j].year === year) { startIdx = j; break; }
      state.year = year;
      state.moment = startIdx;
      html += '<div class="era-strip" id="era-strip">' + eraStrip(era) + '</div>';
      html += '<div class="naf-timeline" id="naf-timeline"></div>';
    } else {
      state.year = null;
      html += '<div class="era-explorer" id="era-explorer">' + eraColumns(era) + '</div>';
    }
    html += '</div>';

    return {
      html: html,
      after: function () {
        if (year) paintTimeline();
        else bindEraExplorer();
      }
    };
  }

  function eraColumns(active) {
    return DECADES.map(function (d, i) {
      var evs = eraEvents(i);
      var cover = evs.length ? photoOf(evs[0]) : FALLBACK_PHOTO;
      var first = evs.length ? evs[0].year : d.from;
      return '<div class="era-col' + (i === active ? ' is-on' : '') + '" role="button" tabindex="0" data-act="era-select" data-era="' + i + '">' +
        '<div class="era-col-bg">' + imgTag(cover, d.title) + '</div>' +
        '<div class="era-rail">' +
        '<span class="era-rail-range">' + d.from + '–' + d.to + '</span>' +
        '<span class="era-rail-title">' + esc(d.title) + '</span>' +
        '<span class="era-rail-num">' + ROMAN[i] + '</span>' +
        '</div>' +
        '<div class="era-open">' +
        '<span class="era-open-num">Era ' + ROMAN[i] + '</span>' +
        '<h3>' + esc(d.title) + '</h3>' +
        '<p>' + esc(d.summary) + '</p>' +
        '<div class="era-open-facts">' +
        '<span class="era-fact"><b>' + evs.length + '</b><span>Moments</span></span>' +
        '<span class="era-fact"><b>' + d.from + '–' + d.to + '</b><span>Years</span></span>' +
        '<span class="era-fact"><b>' + (evs.length ? evs[0].year : d.from) + '</b><span>First record</span></span>' +
        '</div>' +
        '<div class="era-open-actions">' +
        '<button class="btn btn--brass" data-act="era-more" data-era="' + i + '" data-year="' + first + '">More Info' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></button>' +
        '</div></div></div>';
    }).join('');
  }

  function eraStrip(active) {
    return DECADES.map(function (d, i) {
      return '<button class="era-chip' + (i === active ? ' is-on' : '') + '" data-act="era-jump" data-era="' + i + '">' +
        '<b>' + ROMAN[i] + '</b>' +
        '<span class="era-chip-range">' + d.from + '–' + d.to + '</span>' +
        '<span class="era-chip-title">' + esc(d.title) + '</span></button>';
    }).join('');
  }

  function bindEraExplorer() {
    var cols = qsa('.era-col');
    cols.forEach(function (col) {
      col.addEventListener('pointerenter', function () {
        if (window.matchMedia('(hover: hover)').matches) selectEra(+col.dataset.era);
      });
    });
    selectEra(state.era);
  }

  function selectEra(index) {
    state.era = index;
    qsa('.era-col').forEach(function (col) {
      col.classList.toggle('is-on', +col.dataset.era === index);
    });
  }

  function timelineMomentFor(year) {
    var list = eraEvents(state.era);
    var idx = 0;
    for (var i = 0; i < list.length; i++) if (list[i].year === year) { idx = i; break; }
    return { list: list, index: idx };
  }

  function paintTimeline() {
    var host = byId('naf-timeline');
    if (!host) return;
    var list = eraEvents(state.era);
    if (!list.length) { host.innerHTML = ''; return; }
    var index = state.moment || 0;
    if (index < 0) index = list.length - 1;
    if (index >= list.length) index = 0;
    var ev = list[index];
    state.moment = index;
    state.year = ev.year;

    var d = DECADES[state.era] || {};
    var years = yearsOfEra(state.era);
    var next = list[(index + 1) % list.length];
    var film = filmForYear(ev.year) || (state.era >= 4 ? filmById('sixty') : filmById('birth'));

    var photoList = ev.photos || [];
    var photoHint = '<span class="daw-zoom" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/><path d="M11 8v6M8 11h6"/></svg></span>';
    var nextIdx = (index + 1) % list.length;
    var next2Idx = (index + 2) % list.length;
    var stack = '<button type="button" class="print-frame naf-print naf-print--a" data-act="naf-photos" data-moment="' + index + '" aria-label="View ' +
      photoList.length + ' photographs for ' + esc(ev.title) + '. Swipe up for the next moment."><span class="photo photo--plain">' +
      imgTag(photoOf(ev), ev.title) + photoHint + '</span></button>';
    if (list.length > 1) {
      var n1 = list[nextIdx];
      stack += '<button type="button" class="print-frame naf-print naf-print--b" data-act="naf-photos" data-moment="' + nextIdx + '" aria-label="View photographs for ' + esc(n1.title) + '"><span class="photo photo--plain">' + imgTag(photoOf(n1), n1.title) + '</span></button>';
    }
    if (list.length > 2) {
      var n2 = list[next2Idx];
      stack += '<button type="button" class="print-frame naf-print naf-print--c" data-act="naf-photos" data-moment="' + next2Idx + '" aria-label="View photographs for ' + esc(n2.title) + '"><span class="photo photo--plain">' + imgTag(photoOf(n2), n2.title) + '</span></button>';
    }
    if (film) {
      stack += '<button class="naf-film-card" data-act="film" data-id="' + esc(film.id) + '">' +
        '<span class="fc-still">' + imgTag(filmStill(film), film.title) + '</span>' +
        '<span class="fc-body"><span class="fc-kicker">Film</span><span class="fc-title">' + esc(film.title) + '</span></span>' +
        '<span class="fc-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7Z"/></svg></span></button>';
    }

    stack += '<div class="naf-swipe-hint" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v18"/><path d="m6 8 6-6 6 6"/><path d="m6 16 6 6 6-6"/></svg><span>Swipe up for next moment · Tap a photo to enlarge</span></div>';

    var paragraphs = (ev.text || []).slice(0, 2).map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('');
    var yearCards = years.map(function (y) {
      return '<button class="year-card' + (y.year === ev.year ? ' is-on' : '') + '" data-act="naf-year" data-year="' + y.year + '">' +
        '<b>' + y.year + '</b><span>' + esc(y.events[0].title) + '</span></button>';
    }).join('');

    host.innerHTML =
      '<div class="naf-main">' +
      '<div class="naf-media"><div class="naf-media-stack">' + stack + '</div></div>' +
      '<div class="naf-text">' +
      '<span class="naf-eyebrow"><span class="rule"></span>Era ' + ROMAN[state.era] + ' · ' + esc(d.title || '') + '</span>' +
      '<h2 class="naf-title">' + esc(ev.title) + '</h2>' +
      '<div class="naf-paras">' + paragraphs + '</div>' +
      '<div class="naf-meta"><span class="context-tag">' + esc(ev.date || ev.year) + '</span>' +
      (ev.state ? '<span>' + esc(ev.state) + '</span>' : '') +
      '<span>' + (index + 1) + ' of ' + list.length + '</span></div>' +
      '<div class="naf-actions">' +
      '<button class="round-btn" data-act="naf-prev" aria-label="Previous moment"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>' +
      '<button class="round-btn round-btn--navy" data-act="naf-next" aria-label="Next moment"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>' +
      '<button class="btn btn--ghost btn--sm" data-act="naf-mode" data-mode="eras">Back to the Eras</button>' +
      '</div>' +
      '<div class="naf-meta"><span class="muted">Next: ' + esc(next.title) + '</span></div>' +
      '</div></div>' +
      '<div class="naf-years">' + yearCards + '</div>';

    bindNafStack();
  }

  var nafStackWin = null;

  function bindNafStack() {
    var stackEl = qs('.naf-media-stack');
    if (!stackEl) return;
    var front = qs('.naf-print--a', stackEl);
    if (!front) return;

    if (nafStackWin) {
      window.removeEventListener('pointermove', nafStackWin.move);
      window.removeEventListener('pointerup', nafStackWin.up);
      window.removeEventListener('pointercancel', nafStackWin.up);
      nafStackWin = null;
    }

    var drag = null;
    var tween = 0;

    function easeOutCubic(p) { return 1 - Math.pow(1 - p, 3); }
    function easeInCubic(p) { return p * p * p; }

    function setDragVars(x, y, r) {
      front.style.setProperty('--drag-x', x.toFixed(1) + 'px');
      front.style.setProperty('--drag-y', y.toFixed(1) + 'px');
      front.style.setProperty('--drag-r', r.toFixed(2) + 'deg');
    }

    function tweenVars(fromX, fromY, fromR, toX, toY, toR, dur, ease, done) {
      var id = ++tween;
      var t0 = Date.now();
      function frame() {
        if (id !== tween) return;
        var p = Math.min(1, (Date.now() - t0) / dur);
        var e = ease(p);
        setDragVars(fromX + (toX - fromX) * e, fromY + (toY - fromY) * e, fromR + (toR - fromR) * e);
        if (p < 1) requestAnimationFrame(frame);
        else if (done) done();
      }
      requestAnimationFrame(frame);
    }

    function onDown(ev) {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      var print = ev.target.closest ? ev.target.closest('.naf-print') : null;
      if (!print) return;
      tween++;
      if (front.style.opacity === '0') { paintTimeline(); return; }
      front.style.opacity = '';
      front.style.transition = '';
      drag = {
        id: ev.pointerId,
        isFront: print === front,
        x: ev.clientX,
        y: ev.clientY,
        dx: 0,
        dy: 0,
        r: 0,
        moved: false,
        t: Date.now(),
        scale: stageScale() || 1
      };
    }

    function onMove(ev) {
      if (!drag || drag.id !== ev.pointerId) return;
      drag.dx = (ev.clientX - drag.x) / drag.scale;
      drag.dy = (ev.clientY - drag.y) / drag.scale;
      drag.r = Math.max(-14, Math.min(14, drag.dx * 0.02));
      if (Math.abs(drag.dx) > 10 || Math.abs(drag.dy) > 10) drag.moved = true;
      if (drag.moved && drag.isFront) {
        front.classList.add('is-dragging');
        setDragVars(drag.dx, drag.dy, drag.r);
      }
    }

    function onUp(ev) {
      if (!drag || drag.id !== ev.pointerId) return;
      var d = drag;
      drag = null;
      front.classList.remove('is-dragging');
      if (!d.moved) return;
      state.suppressClick = true;
      var adx = Math.abs(d.dx);
      var ady = Math.abs(d.dy);
      var vel = Math.max(adx, ady) / Math.max(1, Date.now() - d.t);
      var vertical = ady >= adx;
      var commit = vertical
        ? (ady > 90 || (ady > 36 && vel > 0.35))
        : (adx > 90 || (adx > 36 && vel > 0.35));
      if (!commit) {
        if (d.isFront) tweenVars(d.dx, d.dy, d.r, 0, 0, 0, 220, easeOutCubic, null);
        return;
      }
      var dir, toX, toY, toR;
      if (vertical) {
        dir = d.dy < 0 ? 1 : -1;
        toX = d.dx * 1.4;
        toY = dir > 0 ? -620 : 620;
        toR = d.r + (dir > 0 ? -8 : 8);
      } else {
        dir = d.dx < 0 ? 1 : -1;
        toX = dir > 0 ? -760 : 760;
        toY = d.dy * 1.4;
        toR = d.r + (dir > 0 ? -10 : 10);
      }
      state.moment = (state.moment || 0) + dir;
      front.style.transition = 'opacity 280ms ease-in';
      front.style.opacity = '0';
      tweenVars(d.isFront ? d.dx : 0, d.isFront ? d.dy : 0, d.isFront ? d.r : 0,
        toX, toY, toR, 280, easeInCubic, function () { paintTimeline(); });
    }

    stackEl.addEventListener('pointerdown', onDown);

    var wheelCool = 0;
    stackEl.addEventListener('wheel', function (ev) {
      if (Math.abs(ev.deltaY) < 8) return;
      var now = Date.now();
      if (now - wheelCool < 350) return;
      wheelCool = now;
      state.moment = (state.moment || 0) + (ev.deltaY < 0 ? 1 : -1);
      paintTimeline();
    }, { passive: true });

    nafStackWin = { move: onMove, up: onUp };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  /* ============================================================
     VIEW — chiefs
     ============================================================ */

  function viewChiefs() {
    var spanYears = chiefSpan();
    var totalMs = Math.max(1, spanYears.max - spanYears.min);

    function pct(date) { return ((date - spanYears.min) / totalMs) * 100; }

    var segments = PAST_CHIEFS.map(function (c, i) {
      var from = parseISO(c.from) || spanYears.min;
      var to = c.to ? (parseISO(c.to) || spanYears.max) : spanYears.max;
      var left = Math.max(0, Math.min(100, pct(from)));
      var width = Math.max(0.22, Math.min(100 - left, pct(to) - left));
      return '<button class="tenure-seg" data-act="record" data-set="chiefs" data-index="' + i + '"' +
        ' style="left:' + left.toFixed(3) + '%;width:' + width.toFixed(3) + '%"' +
        ' aria-label="' + esc((c.shortName || c.name) + ', ' + span(c.from, c.to)) + '">' +
        (width > 2.4 ? '<span>' + (c.no || i + 1) + '</span>' : '') + '</button>';
    }).join('');

    var ticks = '';
    for (var year = 1970; year <= 2020; year += 10) {
      var p = pct(new Date(year, 0, 1));
      if (p > 0 && p < 100) {
        ticks += '<span class="tenure-tick" style="left:' + p.toFixed(3) + '%">' + year + '</span>';
      }
    }

    var cards = PAST_CHIEFS.map(function (c, i) {
      return '<button class="chief-card" data-act="record" data-set="chiefs" data-index="' + i + '">' +
        '<span class="chief-print"><span class="chief-photo">' +
        imgTag(portraitOf(c), c.name) +
        '<span class="chief-initials">' + esc(initials(c.name)) + '</span>' +
        '<span class="chief-badge">' + ordinal(c.no || i + 1) + '</span>' +
        '</span></span>' +
        '<span class="chief-meta">' +
        '<span class="chief-name">' + esc(c.shortName || c.name) + '</span>' +
        '<span class="chief-years">' + esc(span(c.from, c.to)) + '</span>' +
        '<span class="chief-duration">' + esc(tenureText(c.from, c.to)) + '</span>' +
        '</span></button>';
    }).join('');

    var lineage = filmById('lineage');

    return {
      html: '<div class="screen-inner chiefs">' +
        '<header class="page-head">' +
        masthead('Command · 1963 to Today', 'The Officers Who Led the Service',
          'Two German commanders, then the Nigerian officers who have led the service since 1966. The bar draws every tenure to scale; the portraits run in order of appointment.') +
        '<div class="head-tools">' +
        (lineage ? '<button class="chief-film" data-act="film" data-id="' + esc(lineage.id) + '">' +
          '<span class="chief-film-still">' + imgTag(filmStill(lineage), lineage.title) + '</span>' +
          '<span class="chief-film-body"><span class="chief-film-kicker">1963 – Today</span>' +
          '<span class="chief-film-title">' + esc(lineage.title) + '</span></span>' +
          '<span class="chief-film-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7Z"/></svg></span>' +
          '</button>' : '') +
        '</div></header>' +
        '<div class="tenure">' +
        '<div class="tenure-bar" id="tenure-bar">' + segments + '</div>' +
        '<div class="tenure-axis">' + ticks + '</div>' +
        '</div>' +
        '<div class="chief-wall" id="chief-wall">' + cards + '</div>' +
        '<button class="chief-arrow chief-arrow--prev" data-act="chief-scroll" data-delta="-1" aria-label="Previous chiefs">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>' +
        '<button class="chief-arrow chief-arrow--next" data-act="chief-scroll" data-delta="1" aria-label="More chiefs">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>' +
        '</div>',
      after: function () { bindChiefRail(); }
    };
  }

  function bindChiefRail() {
    var rail = byId('chief-wall');
    if (!rail) return;
    var drag = null;

    rail.addEventListener('pointerdown', function (ev) {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      drag = { id: ev.pointerId, x: ev.clientX, start: rail.scrollLeft, moved: 0 };
    });

    function move(ev) {
      if (!drag || drag.id !== ev.pointerId) return;
      var dx = ev.clientX - drag.x;
      drag.moved = Math.max(drag.moved, Math.abs(dx));
      if (drag.moved > 8) {
        rail.classList.add('is-dragging');
        rail.scrollLeft = drag.start - dx;
        if (ev.cancelable) ev.preventDefault();
      }
    }

    function end(ev) {
      if (!drag || drag.id !== ev.pointerId) return;
      if (drag.moved > 8) state.suppressClick = true;
      drag = null;
      rail.classList.remove('is-dragging');
    }

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);

    rail.addEventListener('wheel', function (ev) {
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      rail.scrollLeft += ev.deltaY;
      ev.preventDefault();
    }, { passive: false });
  }

  function stepChiefRail(delta) {
    var rail = byId('chief-wall');
    if (!rail) return;
    var card = qs('.chief-card', rail);
    var step = card ? card.offsetWidth + 16 : 420;
    rail.scrollBy({ left: delta * step * 2, behavior: 'smooth' });
  }

  function chiefSpan() {
    var min = null;
    var max = null;
    var today = new Date();
    CHIEFS.forEach(function (c) {
      var a = parseISO(c.from);
      var b = c.to ? parseISO(c.to) : today;
      if (a && (!min || a < min)) min = a;
      if (b && (!max || b > max)) max = b;
    });
    return { min: min || new Date(1963, 0, 1), max: max || today };
  }

  /* ============================================================
     VIEW — college
     ============================================================ */

  function layoutCollage() {
    var host = byId('light-table');
    if (!host) return;
    var pieces = qsa('.collage-piece', host);
    if (!pieces.length) return;

    var W = host.clientWidth;
    var H = host.clientHeight;
    var cols = 6;
    var rows = Math.ceil(pieces.length / cols);
    var gap = 15;
    var colW = W / cols;
    var maxH = (H - 26 * (rows - 1)) / rows;
    var w = Math.min(258, colW - gap);

    var h = 0;
    for (var pass = 0; pass < 6; pass++) {
      pieces.forEach(function (p) { p.style.width = w + 'px'; });
      h = 0;
      pieces.forEach(function (p) { h = Math.max(h, p.offsetHeight); });
      if (h <= maxH) break;
      w = Math.max(120, Math.floor(w * (maxH / h)));
    }

    var rowGap = rows > 1 ? Math.max(12, Math.min(26, (H - rows * h) / (rows - 1))) : 0;
    var totalH = rows * h + rowGap * (rows - 1);
    var startY = Math.max(4, (H - totalH) / 2);
    var rand = rng(19760529);

    pieces.forEach(function (p, i) {
      var c = i % cols;
      var r = Math.floor(i / cols);
      var cx = colW * (c + 0.5) + (rand() - 0.5) * 12;
      var cy = startY + r * (h + rowGap) + h / 2 + (rand() - 0.5) * 8;
      cx = Math.max(w / 2 + 8, Math.min(W - w / 2 - 8, cx));
      cy = Math.max(h / 2 + 4, Math.min(H - h / 2 - 4, cy));
      p.style.left = Math.round(cx - w / 2) + 'px';
      p.style.top = Math.round(cy - h / 2) + 'px';
      p.style.setProperty('--rot', ((rand() - 0.5) * 6).toFixed(2) + 'deg');
    });
  }

  function viewCollage() {
    var items = COLLEGE.items || [];
    var pieces = items.map(function (item, i) {
      var photo = (item.photos && item.photos[0]) || COLLEGE.hero || FALLBACK_PHOTO;
      return '<div class="collage-piece" data-act="college-open" data-index="' + i + '" role="button" tabindex="0" style="z-index:' + (10 + i) + '">' +
        '<div class="print-frame"><div class="photo">' + imgTag(photo, item.title) + '</div></div>' +
        '<div class="collage-cap"><b>' + esc(item.date || '') + '</b><span>' + esc(item.title) + '</span></div>' +
        '</div>';
    }).join('');

    return {
      html: '<div class="screen-inner collage">' +
        '<header class="page-head">' +
        masthead(COLLEGE.eyebrow || 'The College', 'The College',
          COLLEGE.intro || 'Seventeen records from the history of the College, laid out on a light table. Drag the prints aside, and touch one to read it.') +
        '<div class="head-tools"><img class="head-crest" src="assets/icons/afcsc.png" alt="College crest" onerror="this.style.display=\'none\'" /></div>' +
        '</header>' +
        '<div class="light-table" id="light-table">' + pieces + '</div></div>',
      after: function () { bindCollage(); }
    };
  }

  function stageScale() {
    var m = /scale\(([\d.]+)\)/.exec(dom.stage.style.transform || '');
    return m ? parseFloat(m[1]) : 1;
  }

  function bindCollage() {
    var host = byId('light-table');
    if (!host) return;
    layoutCollage();
    var pieces = qsa('.collage-piece', host);

    pieces.forEach(function (piece) {
      piece.addEventListener('pointerdown', function (ev) {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        resetIdle();
        var scale = stageScale() || 1;
        var hostRect = host.getBoundingClientRect();
        var rect = piece.getBoundingClientRect();
        state.drag = {
          el: piece,
          pointerId: ev.pointerId,
          host: host,
          offsetX: (ev.clientX - rect.left) / scale,
          offsetY: (ev.clientY - rect.top) / scale,
          startClientX: ev.clientX,
          startClientY: ev.clientY,
          hostW: hostRect.width / scale,
          hostH: hostRect.height / scale,
          w: rect.width / scale,
          h: rect.height / scale,
          moved: 0,
          baseZ: piece.style.zIndex
        };
        piece.classList.add('is-drag');
        piece.style.zIndex = 80;
        try { piece.setPointerCapture(ev.pointerId); } catch (e) {}
      });

      piece.addEventListener('pointermove', function (ev) {
        var d = state.drag;
        if (!d || d.el !== piece || d.pointerId !== ev.pointerId) return;
        var scale = stageScale() || 1;
        var hostRect = host.getBoundingClientRect();
        var dx = ev.clientX - d.startClientX;
        var dy = ev.clientY - d.startClientY;
        d.moved = Math.max(d.moved, Math.abs(dx) + Math.abs(dy));
        var left = (ev.clientX - hostRect.left) / scale - d.offsetX;
        var top = (ev.clientY - hostRect.top) / scale - d.offsetY;
        left = Math.max(0, Math.min(d.hostW - d.w, left));
        top = Math.max(0, Math.min(d.hostH - d.h, top));
        piece.style.left = left + 'px';
        piece.style.top = top + 'px';
      });

      function release(ev) {
        var d = state.drag;
        if (!d || d.el !== piece) return;
        var dragged = d.moved > 10;
        piece.classList.remove('is-drag');
        piece.style.zIndex = dragged ? 70 : d.baseZ;
        state.suppressClick = dragged;
        state.drag = null;
      }

      piece.addEventListener('pointerup', release);
      piece.addEventListener('pointercancel', release);
      piece.addEventListener('lostpointercapture', function (ev) {
        var d = state.drag;
        if (!d || d.el !== piece) return;
        piece.classList.remove('is-drag');
        state.drag = null;
      });
    });
  }

  /* ============================================================
     films — the playlists behind the player
     ============================================================ */

  function filmList() {
    var list = FILMS.filter(function (f) { return f.id !== 'intro'; });
    return list.length ? list : FILMS.slice();
  }


  /* ============================================================
     VIEW — air warfare
     ============================================================ */

  function dawPhotos() {
    var list = [];
    if (DAW.hero) list.push({ src: DAW.hero, caption: DAW.heroCaption || DAW.title, date: '' });
    (DAW.items || []).forEach(function (item) {
      (item.photos || []).forEach(function (src, i) {
        list.push({ src: src, caption: i === 0 ? (item.caption || item.title) : item.title, date: item.date || '' });
      });
    });
    return list.length ? list : [{ src: FALLBACK_PHOTO, caption: DAW.title || 'Department of Air Warfare', date: '' }];
  }

  function viewDaw() {
    var items = DAW.items || [];
    var cursor = 1;

    var milestones = items.map(function (item, i) {
      var pics = item.photos || [];
      var firstIndex = cursor;
      cursor += pics.length;

      var photo = pics.length
        ? '<button class="daw-photo" data-act="lightbox-daw" data-index="' + firstIndex + '" aria-label="Photograph: ' + esc(item.title) + '">' +
          imgTag(pics[0], item.title) +
          '<span class="daw-zoom"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/><path d="M11 8v6M8 11h6"/></svg></span></button>'
        : '';

      var thumbs = pics.length > 1
        ? '<div class="daw-thumbs">' + pics.slice(1).map(function (src, j) {
          return '<button class="daw-thumb" data-act="lightbox-daw" data-index="' + (firstIndex + j + 1) + '" aria-label="Photograph">' + imgTag(src, item.title) + '</button>';
        }).join('') + '</div>'
        : '';

      var paras = (item.text || []).map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('');

      return '<article class="daw-item reveal">' +
        '<span class="daw-node"></span>' +
        '<div class="daw-date">' + esc(item.date || '') + '</div>' +
        '<div class="daw-card">' + photo +
        '<div class="daw-text">' +
        '<h3 class="daw-title">' + esc(item.title) + '</h3>' +
        paras +
        (item.caption ? '<div class="daw-caption">' + esc(item.caption) + '</div>' : '') +
        thumbs +
        '<button class="btn btn--ghost btn--sm daw-read" data-act="record" data-set="daw" data-index="' + i + '">Read the Record' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></button>' +
        '</div></div></article>';
    }).join('');

    var first = items.length ? items[0].date : '';
    var last = items.length ? items[items.length - 1].date : '';

    return {
      html: '<div class="screen-inner daw">' +
        '<div class="daw-layout">' +
        '<aside class="daw-intro">' +
        masthead(DAW.eyebrow || 'Air Warfare · The Department', DAW.title || 'History of the Department of Air Warfare', DAW.intro) +
        '<button class="daw-hero" data-act="lightbox-daw" data-index="0" aria-label="' + esc(DAW.heroCaption || 'Department of Air Warfare') + '">' +
        imgTag(DAW.hero || FALLBACK_PHOTO, DAW.heroCaption || 'Department of Air Warfare') +
        '<span class="daw-hero-cap">' + esc(DAW.heroCaption || '') + '</span></button>' +
        '<div class="daw-foot">' +
        '<span class="daw-count">' + items.length + ' milestones · ' + esc(first) + ' – ' + esc(last) + '</span>' +
        '<button class="btn btn--ghost btn--sm" data-act="go" data-route="#/college">The College' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></button>' +
        '</div></aside>' +
        '<div class="daw-timeline" id="daw-timeline"><div class="daw-spine"></div>' + milestones + '</div>' +
        '</div></div>',
      after: function () {}
    };
  }

  /* ============================================================
     RECORD SETS
     ============================================================ */

  function buildRecordSets() {
    if (state.sets) return state.sets;
    var sets = {};

    sets.chiefs = PAST_CHIEFS.map(function (c) {
      var facts = [['Tenure', span(c.from, c.to)]];
      if (c.born) facts.push(['Born', fix(c.born)]);
      if (c.died) facts.push(['Died', fix(c.died)]);
      if (c.state) facts.push(['State', fix(c.state)]);
      return {
        img: portraitOf(c),
        fig: 'Chief of the Air Staff No. ' + pad2(c.no || 0),
        eyebrow: 'Commander · Chief of the Air Staff',
        name: c.name,
        role: c.rank || '',
        facts: facts,
        copy: (c.bio || []).map(fix),
        subhead: 'Achievements',
        list: (c.achievements || []).map(fix),
        sources: []
      };
    });

    sets.college = [];
    state.collegeMap = {};
    (COLLEGE.items || []).forEach(function (item, itemIndex) {
      var photos = (item.photos && item.photos.length) ? item.photos : [COLLEGE.hero || FALLBACK_PHOTO];
      state.collegeMap[itemIndex] = sets.college.length;
      photos.forEach(function (src, photoIndex) {
        sets.college.push({
          img: src,
          fig: 'College Record · ' + fix(item.date || ''),
          eyebrow: COLLEGE.eyebrow || 'Armed Forces Command and Staff College, Nigeria',
          name: item.title,
          role: item.date || '',
          facts: [['Collection', 'History of the College'], ['Photograph', (photoIndex + 1) + ' of ' + photos.length]],
          copy: (item.text || []).map(fix),
          subhead: item.caption ? 'Caption' : '',
          list: item.caption ? [fix(item.caption)] : [],
          sources: []
        });
      });
    });

    sets.daw = (DAW.items || []).map(function (item, i) {
      return {
        img: (item.photos && item.photos[0]) || DAW.hero || FALLBACK_PHOTO,
        fig: 'Department of Air Warfare · ' + fix(item.date || ''),
        eyebrow: DAW.eyebrow || 'Department of Air Warfare',
        name: item.title,
        role: item.date || '',
        facts: [['Collection', 'History of the Department of Air Warfare'], ['Record', (i + 1) + ' of ' + (DAW.items || []).length]],
        copy: (item.text || []).map(fix),
        subhead: item.caption ? 'Caption' : '',
        list: item.caption ? [fix(item.caption)] : [],
        photos: (item.photos || []).slice(),
        sources: []
      };
    });

    sets.films = FILMS.map(function (f) {
      return {
        img: filmStill(f),
        fig: 'Film · ' + fix(f.subtitle || ''),
        eyebrow: 'Film Archive',
        name: f.title,
        role: f.subtitle || '',
        facts: [['Runtime', 'Short Film'], ['Collection', 'SK Aneke Hall of Fame']],
        copy: [fix(f.description || '')],
        subhead: '',
        list: [],
        sources: []
      };
    });

    state.sets = sets;
    return sets;
  }

  /* ============================================================
     OVERLAY — record viewer
     ============================================================ */

  function openRecord(setName, index) {
    var sets = buildRecordSets();
    var list = sets[setName];
    if (!list || !list.length) return;
    if (setName === 'college' && state.collegeMap && state.collegeMap[index] !== undefined) {
      index = state.collegeMap[index];
    }
    state.record.set = setName;
    state.record.index = Math.max(0, Math.min(list.length - 1, index || 0));
    state.record.photoIndex = 0;
    if (setName === 'films' && state.films.current) {
      state.record.returnFilm = {
        id: state.films.current.id,
        time: dom.playerVideo ? dom.playerVideo.currentTime : 0
      };
    }
    dom.record.classList.remove('hidden');
    byId('record-close-label').textContent = setName === 'films' ? 'Back to Video' : 'Close';
    paintRecord();
    resetIdle();
  }

  function paintRecord() {
    var sets = buildRecordSets();
    var list = sets[state.record.set] || [];
    var rec = list[state.record.index];
    if (!rec) return;
    var photos = rec.photos && rec.photos.length ? rec.photos : [rec.img || FALLBACK_PHOTO];
    state.record.photoIndex = Math.min(state.record.photoIndex, photos.length - 1);

    var img = byId('record-img');
    img.src = photos[state.record.photoIndex];
    img.alt = fix(rec.name || '');
    img.style.opacity = '';
    byId('record-fig').textContent = rec.fig || '';
    byId('record-hint').textContent = (state.record.index + 1) + ' of ' + list.length;

    var facts = (rec.facts || []).filter(function (f) { return f[1]; }).map(function (f) {
      return '<span class="record-fact"><b>' + esc(f[0]) + '</b><span>' + esc(f[1]) + '</span></span>';
    }).join('');

    var body =
      '<span class="record-eyebrow">' + esc(rec.eyebrow || '') + '</span>' +
      '<h2 class="record-name">' + esc(rec.name || '') + '</h2>' +
      (rec.role ? '<p class="record-role">' + esc(rec.role) + '</p>' : '') +
      '<div class="record-rule"></div>' +
      (facts ? '<div class="record-facts">' + facts + '</div>' : '') +
      (rec.copy || []).filter(Boolean).map(function (p) {
        return '<p class="record-copy">' + esc(p) + '</p>';
      }).join('') +
      (rec.list && rec.list.length
        ? '<span class="record-subhead">' + esc(rec.subhead || 'Details') + '</span><ul class="record-list">' +
          rec.list.map(function (li) { return '<li>' + esc(li) + '</li>'; }).join('') + '</ul>'
        : '') +
      (photos.length > 1
        ? '<span class="record-subhead">Photographs</span><div class="record-photo-strip">' +
          photos.map(function (src, i) {
            return '<button class="record-photo-thumb' + (i === state.record.photoIndex ? ' is-active' : '') +
              '" data-act="record-photo" data-index="' + i + '" aria-label="Show photograph ' + (i + 1) +
              ' of ' + photos.length + '" aria-pressed="' + (i === state.record.photoIndex ? 'true' : 'false') + '">' +
              '<img src="' + esc(src) + '" alt="" /></button>';
          }).join('') + '</div>'
        : '');

    byId('record-body').innerHTML = body;
    byId('record-body').scrollTop = 0;
  }

  function stepRecord(delta) {
    var sets = buildRecordSets();
    var list = sets[state.record.set] || [];
    if (!list.length) return;
    state.record.index = (state.record.index + delta + list.length) % list.length;
    state.record.photoIndex = 0;
    paintRecord();
  }

  function selectRecordPhoto(index) {
    var sets = buildRecordSets();
    var list = sets[state.record.set] || [];
    var rec = list[state.record.index];
    if (!rec || !rec.photos || index < 0 || index >= rec.photos.length) return;
    state.record.photoIndex = index;
    var img = byId('record-img');
    img.src = rec.photos[index];
    img.alt = fix(rec.name || '');
    qsa('.record-photo-thumb', byId('record-body')).forEach(function (button, i) {
      var selected = i === index;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  function closeRecord() {
    dom.record.classList.add('hidden');
    var returnFilm = state.record.returnFilm;
    state.record.returnFilm = null;
    byId('record-close-label').textContent = 'Close';
    if (returnFilm) {
      state.filmResumeTime = returnFilm.time || 0;
      openFilm(returnFilm.id);
    }
  }

  /* ============================================================
     OVERLAY — photo viewer
     ============================================================ */

  function openLightbox(list, index, collection) {
    if (!list || !list.length) return;
    state.lightbox = { list: list, index: Math.max(0, Math.min(list.length - 1, index || 0)), collection: collection || '' };
    dom.lightbox.classList.remove('hidden');
    paintLightbox();
    resetIdle();
  }

  function paintLightbox() {
    var box = state.lightbox;
    var item = box.list[box.index];
    if (!item) return;
    byId('lightbox-n').textContent = pad2(box.index + 1);
    byId('lightbox-total').textContent = pad2(box.list.length);
    byId('lightbox-collection').textContent = box.collection;
    var img = byId('lightbox-img');
    img.style.transform = '';
    img.style.opacity = '';
    img.style.transition = '';
    img.src = item.src;
    img.alt = fix(item.caption || '');
    img.style.animation = 'none';
    void img.offsetWidth;
    img.style.animation = 'zoom-in 380ms var(--ease)';
    byId('lightbox-caption').innerHTML =
      (item.date ? '<span class="cap-date">' + esc(item.date) + '</span>' : '') + esc(item.caption || '');
    byId('lightbox-strip').innerHTML = box.list.map(function (it, i) {
      return '<button class="strip-thumb' + (i === box.index ? ' is-on' : '') + '" data-act="lightbox-jump" data-index="' + i + '">' +
        '<img src="' + esc(it.src) + '" alt="" onerror="this.style.opacity=0" /></button>';
    }).join('');
    var active = qs('.strip-thumb.is-on', byId('lightbox-strip'));
    if (active) {
      var strip = byId('lightbox-strip');
      strip.scrollLeft = active.offsetLeft - strip.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2;
    }
  }

  function stepLightbox(delta) {
    var box = state.lightbox;
    if (!box.list.length) return;
    box.index = (box.index + delta + box.list.length) % box.list.length;
    paintLightbox();
  }

  function closeLightbox() { dom.lightbox.classList.add('hidden'); }

  /* ============================================================
     OVERLAY — film player
     ============================================================ */

  function openFilm(id) {
    var film = filmById(id) || filmList()[0];
    if (!film) return;
    state.films.current = film;
    dom.player.classList.remove('hidden');
    dom.player.classList.add('is-playing');
    byId('player-title').textContent = fix(film.title || '');
    byId('player-sub').textContent = fix(film.subtitle || '');
    byId('player-missing-file').textContent = fix(film.src || '');
    byId('player-missing').classList.add('hidden');
    byId('player-read').classList.toggle('hidden', !film.description);
    byId('player-read').dataset.id = film.id;
    var video = dom.playerVideo;
    video.classList.remove('hidden');
    video.src = film.src;
    video.load();
    var p = video.play();
    if (p && p.catch) p.catch(function () {});
    updatePlayerTime();
    resetIdle();
  }

  function closeFilm() {
    var video = dom.playerVideo;
    try { video.pause(); } catch (e) {}
    video.removeAttribute('src');
    try { video.load(); } catch (e) {}
    dom.player.classList.add('hidden');
    dom.player.classList.remove('is-playing', 'is-idle');
  }

  function toggleFilm() {
    var video = dom.playerVideo;
    if (video.paused) {
      var p = video.play();
      if (p && p.catch) p.catch(function () {});
      dom.player.classList.add('is-playing');
    } else {
      video.pause();
      dom.player.classList.remove('is-playing');
    }
  }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function updatePlayerTime() {
    var video = dom.playerVideo;
    var duration = video.duration || 0;
    byId('player-time').textContent = fmtTime(video.currentTime) + ' / ' + fmtTime(duration);
    var pct = duration ? (video.currentTime / duration) * 100 : 0;
    byId('player-scrub-fill').style.width = pct.toFixed(2) + '%';
  }

  /* ============================================================
     IDLE
     ============================================================ */

  function resetIdle() {
    clearTimeout(state.idleTimer);
    state.idleTimer = setTimeout(startIdle, IDLE_MS);
  }

  function startIdle() {
    state.record.returnFilm = null;
    closeRecord();
    closeFilm();
    closeLightbox();
    navigate('#/welcome', { replace: true });
  }

  function closeTopOverlay() {
    if (!dom.player.classList.contains('hidden')) { closeFilm(); return true; }
    if (!dom.record.classList.contains('hidden')) { closeRecord(); return true; }
    if (!dom.lightbox.classList.contains('hidden')) { closeLightbox(); return true; }
    return false;
  }

  /* ============================================================
     RENDER
     ============================================================ */

  var VIEWS = {
    welcome: viewWelcome,
    history: viewHistory,
    naf: viewNaf,
    chiefs: viewChiefs,
    college: viewCollage,
    daw: viewDaw
  };

  function render() {
    var route = parseHash();
    var key = route.name;
    if (!VIEWS[key]) key = 'history';

    var section = key === 'welcome' ? WELCOME_SECTION : sectionOf(key);

    var view = VIEWS[key](route.params);
    dom.screen.innerHTML = view.html;
    state.current = key;
    setChrome(section);
    if (view.after) view.after();
    revealAll(dom.screen);

    var scroller = qs('.history-scroll, .chief-wall', dom.screen);
    if (scroller) scroller.scrollTop = 0;

    if (route.params.chief) openRecord('chiefs', (parseInt(route.params.chief, 10) || 1) - 1);
    if (route.params.open) openRecord('college', parseInt(route.params.open, 10) || 0);
    if (route.params.film) openFilm(route.params.film);
  }

  function onHashChange() {
    var next = parseHash().name;
    if (!VIEWS[next]) next = 'history';
    var prev = state.current;
    if (prev && prev !== next && !state.skipCurtain) {
      var section = next === 'welcome' ? WELCOME_SECTION : sectionOf(next);
      showCurtain(section, function () { render(); });
    } else {
      state.skipCurtain = false;
      render();
    }
  }

  /* ============================================================
     EVENTS
     ============================================================ */

  function onClick(ev) {
    var target = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!target) return;
    if (state.suppressClick) { state.suppressClick = false; return; }
    var act = target.dataset.act;
    resetIdle();

    switch (act) {
      case 'go':
        navigate(target.dataset.route || '#/history');
        break;
      case 'contents':
        closeTopOverlay();
        navigate('#/welcome');
        break;
      case 'exit-app':
        closeTopOverlay();
        try { window.close(); } catch (err) {}
        break;
      case 'chapter':
        activateChapter(+target.dataset.index);
        break;
      case 'lightbox-close':
        closeLightbox();
        break;
      case 'lightbox-prev':
        stepLightbox(-1);
        break;
      case 'lightbox-next':
        stepLightbox(1);
        break;
      case 'lightbox-jump':
        state.lightbox.index = +target.dataset.index;
        paintLightbox();
        break;
      case 'lightbox-daw':
        openLightbox(dawPhotos(), +target.dataset.index, 'Department of Air Warfare');
        break;
      case 'era-select':
        selectEra(+target.dataset.era);
        break;
      case 'era-more':
        enterTimeline(target.dataset.era, target.dataset.year);
        break;
      case 'era-jump':
        var jumpEra = +target.dataset.era;
        var jumpList = eraEvents(jumpEra);
        state.moment = 0;
        enterTimeline(jumpEra, jumpList.length ? jumpList[0].year : DECADES[jumpEra].from);
        break;
      case 'naf-mode':
        if (target.dataset.mode === 'eras') navigate(hashFor('naf', { era: state.era }));
        else {
          var list = eraEvents(state.era);
          var year = state.year || (list.length ? list[0].year : DECADES[state.era].from);
          state.moment = 0;
          enterTimeline(state.era, year);
        }
        break;
      case 'naf-year':
        var list2 = eraEvents(state.era);
        var year2 = +target.dataset.year;
        for (var i2 = 0; i2 < list2.length; i2++) if (list2[i2].year === year2) { state.moment = i2; break; }
        paintTimeline();
        break;
      case 'naf-prev':
        state.moment = (state.moment || 0) - 1;
        paintTimeline();
        break;
      case 'naf-next':
        state.moment = (state.moment || 0) + 1;
        paintTimeline();
        break;
      case 'naf-photos':
        var photoMoment = target.dataset.moment !== undefined ? +target.dataset.moment : (state.moment || 0);
        var currentEvent = eraEvents(state.era)[photoMoment];
        if (currentEvent && currentEvent.photos && currentEvent.photos.length) {
          openLightbox(currentEvent.photos.map(function (src) {
            return {
              src: src,
              caption: fix(currentEvent.caption || currentEvent.title || ''),
              date: currentEvent.date || currentEvent.year
            };
          }), 0, 'Nigerian Air Force');
        }
        break;
      case 'record':
        openRecord(target.dataset.set || 'chiefs', +target.dataset.index || 0);
        break;
      case 'record-close':
        closeRecord();
        break;
      case 'record-prev':
        stepRecord(-1);
        break;
      case 'record-next':
        stepRecord(1);
        break;
      case 'record-photo':
        selectRecordPhoto(+target.dataset.index);
        break;
      case 'college-open':
        openRecord('college', +target.dataset.index || 0);
        break;
      case 'chief-scroll':
        stepChiefRail(+target.dataset.delta || 1);
        break;
      case 'film':
        openFilm(target.dataset.id);
        break;
      case 'film-close':
        closeFilm();
        break;
      case 'film-toggle':
        toggleFilm();
        break;
      case 'film-read':
        openRecord('films', filmIndex(target.dataset.id));
        closeFilm();
        break;
      case 'film-next':
        openFilm(nextFilmId());
        break;
      default:
        break;
    }
  }

  function filmIndex(id) {
    for (var i = 0; i < FILMS.length; i++) if (FILMS[i].id === id) return i;
    return 0;
  }

  function nextFilmId() {
    var list = filmList();
    if (!list.length) return null;
    var current = state.films.current;
    var idx = 0;
    for (var i = 0; i < list.length; i++) if (current && list[i].id === current.id) idx = i;
    return list[(idx + 1) % list.length].id;
  }

  function onKeyDown(ev) {
    resetIdle();
    if (ev.key === 'Escape') {
      if (closeTopOverlay()) { ev.preventDefault(); return; }
      if (document.body.dataset.section !== 'welcome') {
        navigate(document.body.dataset.section === 'history' ? '#/welcome' : '#/history');
      }
      return;
    }
    var section = state.current;
    if (section === 'naf' && state.year) {
      if (ev.key === 'ArrowRight') { state.moment = (state.moment || 0) + 1; paintTimeline(); }
      if (ev.key === 'ArrowLeft') { state.moment = (state.moment || 0) - 1; paintTimeline(); }
    } else if (!dom.lightbox.classList.contains('hidden')) {
      if (ev.key === 'ArrowRight') stepLightbox(1);
      if (ev.key === 'ArrowLeft') stepLightbox(-1);
    }
  }

  /* ============================================================
     BOOT
     ============================================================ */

  function boot() {
    dom.stage = byId('stage');
    dom.screen = byId('screen');
    dom.topbar = byId('topbar');
    dom.lightbox = byId('lightbox');
    dom.record = byId('record');
    dom.player = byId('player');
    dom.playerVideo = byId('player-video');
    scaleStage();
    window.addEventListener('resize', scaleStage);

    dom.stage.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', function () { resetIdle(); }, true);

    var video = dom.playerVideo;
    video.addEventListener('timeupdate', updatePlayerTime);
    video.addEventListener('loadedmetadata', function () {
      if (state.filmResumeTime > 0) {
        try { video.currentTime = state.filmResumeTime; } catch (e) {}
        state.filmResumeTime = 0;
      }
      updatePlayerTime();
    });
    video.addEventListener('error', function () {
      if (dom.player.classList.contains('hidden')) return;
      byId('player-missing').classList.remove('hidden');
      video.classList.add('hidden');
    });
    video.addEventListener('click', function () { resetIdle(); toggleFilm(); });

    var scrub = byId('player-scrub');
    scrub.addEventListener('pointerdown', function (ev) {
      var rect = scrub.getBoundingClientRect();
      var duration = video.duration || 0;
      if (!duration) return;
      var ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      video.currentTime = ratio * duration;
      updatePlayerTime();
      resetIdle();
    });

    dom.player.addEventListener('pointermove', function () { resetIdle(); });

    var lbFrame = byId('lightbox-frame');
    var lbDrag = null;
    lbFrame.addEventListener('pointerdown', function (ev) {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      lbDrag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, dx: 0, dy: 0, moved: false, t: Date.now() };
      try { lbFrame.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    lbFrame.addEventListener('pointermove', function (ev) {
      if (!lbDrag || lbDrag.id !== ev.pointerId) return;
      lbDrag.dx = ev.clientX - lbDrag.x;
      lbDrag.dy = ev.clientY - lbDrag.y;
      if (Math.abs(lbDrag.dx) > 8 || Math.abs(lbDrag.dy) > 8) lbDrag.moved = true;
      if (lbDrag.moved) {
        var img = byId('lightbox-img');
        img.style.animation = 'none';
        img.style.transition = 'none';
        img.style.transform = 'translate(' + lbDrag.dx + 'px,' + lbDrag.dy + 'px) rotate(' + (lbDrag.dx * 0.015).toFixed(2) + 'deg)';
      }
    });
    function lbEnd(ev) {
      if (!lbDrag || lbDrag.id !== ev.pointerId) return;
      var d = lbDrag;
      lbDrag = null;
      if (!d.moved) return;
      var img = byId('lightbox-img');
      var adx = Math.abs(d.dx);
      var ady = Math.abs(d.dy);
      var vel = Math.max(adx, ady) / Math.max(1, Date.now() - d.t);
      img.style.transition = 'transform 240ms var(--ease), opacity 240ms var(--ease)';
      if (ady > adx && d.dy > 90) {
        img.style.transform = 'translateY(140px)';
        img.style.opacity = '0';
        setTimeout(function () { closeLightbox(); }, 190);
        return;
      }
      if (adx >= ady && (adx > 70 || (adx > 34 && vel > 0.3))) {
        stepLightbox(d.dx < 0 ? 1 : -1);
        return;
      }
      img.style.transform = '';
      img.style.opacity = '';
      setTimeout(function () { img.style.transition = ''; }, 260);
    }
    lbFrame.addEventListener('pointerup', lbEnd);
    lbFrame.addEventListener('pointercancel', lbEnd);

    if (!location.hash) history.replaceState(null, '', '#/welcome');
    window.addEventListener('hashchange', onHashChange);

    render();
    resetIdle();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
