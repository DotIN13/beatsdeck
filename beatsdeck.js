/* ============================================================
   BeatsDeck — beat-driven presentation runtime (Protocol v1)
   ------------------------------------------------------------
   Exposes window.beatsdeck. Any talk that uses .slide[data-transition]
   + [data-beat] groups becomes drivable by the same API & driver.

     beatsdeck.version              -> "1.0"
     beatsdeck.ready                -> Promise (resolves after fonts + build)
     beatsdeck.meta()               -> { id,title,subtitle,source,transcript,... , totalBeats }
     beatsdeck.beats()              -> [{ index,id,kind,slideId,slideIndex,label }]
     beatsdeck.totalBeats           -> number
     beatsdeck.goToBeat(idOrIndex)  -> Promise<Beat> (resolves when at rest)
     beatsdeck.next()/prev()/reset()-> Promise
     beatsdeck.currentBeat()        -> Beat
     beatsdeck.setMode('present'|'record')
     beatsdeck.on(evt,cb)/off       'beat' | 'slide' | 'done' | 'ready'
   DOM events: 'beatsdeck:beat' | ':slide' | ':done' | ':ready' (detail = Beat)
   ============================================================ */
(function () {
  "use strict";

  /* ---------- talk metadata ---------- */
  var META = {};
  (function () {
    var el = document.getElementById("beatsdeck-meta");
    if (el) { try { META = JSON.parse(el.textContent) || {}; } catch (e) {} }
  })();

  /* ---------- inject player chrome if absent ---------- */
  function inject(sel, html, tag, cls) {
    var el = document.querySelector(sel);
    if (!el) {
      el = document.createElement(tag);
      el.className = cls;
      el.setAttribute("aria-hidden", "true");
      if (html) el.innerHTML = html;
      document.body.appendChild(el);
    }
    return el;
  }
  var veil = inject(".transition-veil", "", "div", "transition-veil");
  var prog = inject(".progress", '<span class="progress__bar"></span>', "div", "progress");
  var progressBar = prog.querySelector(".progress__bar");
  var dotsNav = document.querySelector(".dots");
  if (!dotsNav) { dotsNav = document.createElement("nav"); dotsNav.className = "dots"; dotsNav.setAttribute("aria-label", "Slide navigation"); document.body.appendChild(dotsNav); }
  var hud = document.querySelector(".hud");
  if (!hud) {
    hud = document.createElement("div"); hud.className = "hud";
    hud.innerHTML = '<span class="hud__keys"><kbd>\u2190</kbd><kbd>\u2192</kbd> beat &nbsp;\u00b7&nbsp; <kbd>Space</kbd> next &nbsp;\u00b7&nbsp; <kbd>F</kbd> fullscreen</span>';
    document.body.appendChild(hud);
  }

  var slides = Array.prototype.slice.call(document.querySelectorAll(".slide"));
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var hasGSAP = !!window.gsap;
  var gsap = window.gsap;

  /* ---------- ready promise ---------- */
  var readyResolve;
  var readyPromise = new Promise(function (r) { readyResolve = r; });

  /* ---------- split [data-split] headings into chars ---------- */
  Array.prototype.forEach.call(document.querySelectorAll("[data-split]"), function (el) {
    var text = el.textContent;
    el.textContent = "";
    text.split("").forEach(function (ch) {
      var span = document.createElement("span");
      span.className = "char";
      span.textContent = ch === " " ? "\u00A0" : ch;
      el.appendChild(span);
    });
  });

  /* ---------- nav dots (one per slide) ---------- */
  slides.forEach(function (s, i) {
    var b = document.createElement("button");
    b.setAttribute("data-label", s.dataset.label || "Slide " + (i + 1));
    b.setAttribute("aria-label", "Go to " + (s.dataset.label || "slide " + (i + 1)));
    b.addEventListener("click", function () {
      if (window.beatsdeck) window.beatsdeck.goToBeat(firstBeatOfSlide(i));
      else s.scrollIntoView({ behavior: "smooth" });
    });
    dotsNav.appendChild(b);
  });
  var dots = Array.prototype.slice.call(dotsNav.children);

  /* ============================================================
     NO-GSAP FALLBACK — static, scrollable, readable.
     ============================================================ */
  if (!hasGSAP) {
    var fi = 0;
    function scrollTo(i) { fi = Math.max(0, Math.min(slides.length - 1, i)); slides[fi].scrollIntoView({ behavior: "smooth" }); }
    document.addEventListener("keydown", function (e) {
      if (["ArrowRight", "ArrowDown", " ", "PageDown"].indexOf(e.key) >= 0) { e.preventDefault(); scrollTo(fi + 1); }
      if (["ArrowLeft", "ArrowUp", "PageUp"].indexOf(e.key) >= 0) { e.preventDefault(); scrollTo(fi - 1); }
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-top]"), function (b) { b.addEventListener("click", function () { scrollTo(0); }); });
    window.beatsdeck = {
      version: "1.0", ready: Promise.resolve(),
      meta: function () { return META; },
      beats: function () { return []; }, totalBeats: slides.length,
      next: function () { scrollTo(fi + 1); return Promise.resolve(); },
      prev: function () { scrollTo(fi - 1); return Promise.resolve(); },
      goToBeat: function (i) { scrollTo(typeof i === "number" ? i : 0); return Promise.resolve(); },
      reset: function () { scrollTo(0); return Promise.resolve(); },
      currentBeat: function () { return { index: fi }; },
      setMode: function () {}, on: function () {}, off: function () {},
    };
    readyResolve();
    return;
  }

  /* ============================================================
     BEAT ENGINE
     ============================================================ */
  document.body.classList.add("player-ready");

  function slug(slide) { return slide.id.replace(/^s-/, ""); }
  function collectGroups(slide) {
    var order = [], map = {};
    Array.prototype.forEach.call(slide.querySelectorAll("[data-beat]"), function (el) {
      var id = el.getAttribute("data-beat");
      if (!map[id]) { map[id] = { id: id, els: [] }; order.push(map[id]); }
      map[id].els.push(el);
    });
    return order;
  }

  var beats = [];
  slides.forEach(function (slide, si) {
    collectGroups(slide).forEach(function (g, gi) {
      beats.push({
        index: beats.length, id: g.id, els: g.els,
        slideIndex: si, slideId: slug(slide), label: slide.dataset.label || "",
        kind: si > 0 && gi === 0 ? "transition" : "reveal",
      });
    });
  });

  function firstBeatOfSlide(i) { for (var k = 0; k < beats.length; k++) if (beats[k].slideIndex === i) return k; return 0; }
  function resolveIndex(t) {
    if (typeof t === "number") return Math.max(0, Math.min(beats.length - 1, t));
    for (var k = 0; k < beats.length; k++) if (beats[k].id === t) return k;
    return -1;
  }

  /* ---------- element show/hide primitives ---------- */
  function isImg(el) { return (el.dataset.anim || "") === "reveal-img"; }
  function isStagger(el) { return (el.dataset.anim || "") === "stagger"; }
  function finalizeCounts(scope) {
    scope.querySelectorAll("[data-count]").forEach(function (n) {
      var end = parseFloat(n.getAttribute("data-count"));
      var dec = parseInt(n.getAttribute("data-decimals") || "0", 10);
      n.textContent = end.toFixed(dec) + (n.getAttribute("data-suffix") || "");
    });
  }
  function hideEl(el) {
    gsap.set(el, { opacity: 0, clearProps: "transform,filter" });
    if (el.hasAttribute("data-split")) gsap.set(el.querySelectorAll(".char"), { opacity: 0 });
    if (isImg(el)) { var img = el.querySelector("img") || el; gsap.set(img, { opacity: 0 }); }
    if (isStagger(el)) gsap.set(el.children, { opacity: 0 });
  }
  function finalizeEl(el) {
    gsap.set(el, { opacity: 1, clearProps: "transform,filter" });
    if (el.hasAttribute("data-split")) gsap.set(el.querySelectorAll(".char"), { opacity: 1, y: 0, rotateX: 0 });
    if (isImg(el)) { var img = el.querySelector("img") || el; gsap.set(img, { opacity: 1, scale: 1, clipPath: "inset(0 0 0% 0)" }); }
    if (isStagger(el)) gsap.set(el.children, { opacity: 1, y: 0 });
    finalizeCounts(el);
  }
  function runCounts(els) {
    els.forEach(function (scope) {
      scope.querySelectorAll("[data-count]").forEach(function (n) {
        var end = parseFloat(n.getAttribute("data-count"));
        var dec = parseInt(n.getAttribute("data-decimals") || "0", 10);
        var suf = n.getAttribute("data-suffix") || "";
        var o = { v: 0 };
        gsap.to(o, { v: end, duration: 1.4, ease: "power2.out",
          onUpdate: function () { n.textContent = o.v.toFixed(dec) + suf; },
          onComplete: function () { n.textContent = end.toFixed(dec) + suf; } });
      });
    });
  }

  /* ---------- reveal one element into a timeline ---------- */
  function animateElIn(el, tl, at) {
    var anim = el.dataset.anim || "fade-up";
    if (el.hasAttribute("data-split")) {
      gsap.set(el, { opacity: 1 });
      tl.fromTo(el.querySelectorAll(".char"),
        { opacity: 0, y: 46, rotateX: -90 },
        { opacity: 1, y: 0, rotateX: 0, duration: 0.6, stagger: 0.04, ease: "back.out(1.6)" }, at);
    } else if (anim === "reveal-img") {
      var img = el.querySelector("img") || el;
      gsap.set(el, { opacity: 1 });
      tl.fromTo(img, { opacity: 0, scale: 1.06, clipPath: "inset(0 0 100% 0)" },
        { opacity: 1, scale: 1, clipPath: "inset(0 0 0% 0)", duration: 0.95, ease: "power3.out" }, at);
    } else if (anim === "stagger") {
      gsap.set(el, { opacity: 1 });
      tl.fromTo(el.children, { opacity: 0, y: 28 },
        { opacity: 1, y: 0, duration: 0.55, stagger: 0.07, ease: "power3.out" }, at);
    } else if (anim === "fade-in") {
      tl.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.7 }, at);
    } else {
      tl.fromTo(el, { opacity: 0, y: 34 }, { opacity: 1, y: 0, duration: 0.6, ease: "power3.out" }, at);
    }
  }
  function playReveal(beat) {
    return new Promise(function (res) {
      if (reduce) { beat.els.forEach(finalizeEl); return res(); }
      var tl = gsap.timeline({ onComplete: res });
      beat.els.forEach(function (el, i) { animateElIn(el, tl, i * 0.12); });
      runCounts(beat.els);
    });
  }

  /* ---------- page transitions ---------- */
  function setActiveSlide(i) {
    slides.forEach(function (s, idx) {
      if (idx === i) s.classList.add("is-active");
      else { s.classList.remove("is-active"); gsap.set(s, { clearProps: "transform,opacity,filter,clipPath" }); }
    });
    activeSlide = i;
    dotsNav.dataset.accent = slides[i].dataset.accent || "cyan";
  }
  function doTransition(fromIdx, toIdx, type) {
    return new Promise(function (res) {
      var from = slides[fromIdx], to = slides[toIdx], D = 0.72;
      to.classList.add("is-active");
      veil.setAttribute("data-accent", to.dataset.accent || "cyan");
      var tl = gsap.timeline({ onComplete: function () {
        from.classList.remove("is-active");
        gsap.set([from, to], { clearProps: "transform,opacity,filter,clipPath" });
        gsap.set(veil, { scaleX: 0, opacity: 0, transformOrigin: "left center" });
        res();
      } });
      if (reduce) { gsap.set(to, { opacity: 1 }); gsap.set(from, { opacity: 0 }); tl.to({}, { duration: 0.01 }); return; }
      if (type === "push") {
        gsap.set(to, { xPercent: 100, opacity: 1 });
        tl.to(from, { xPercent: -28, opacity: 0, duration: D, ease: "power2.inOut" }, 0)
          .to(to, { xPercent: 0, opacity: 1, duration: D, ease: "power2.inOut" }, 0);
      } else if (type === "zoom-blur") {
        gsap.set(to, { opacity: 0, scale: 0.94 });
        tl.to(from, { opacity: 0, scale: 1.12, filter: "blur(12px)", duration: D, ease: "power2.in" }, 0)
          .to(to, { opacity: 1, scale: 1, duration: D, ease: "power3.out" }, 0.16);
      } else if (type === "mask-reveal") {
        gsap.set(to, { opacity: 1, clipPath: "inset(0 0 100% 0)" });
        tl.to(from, { opacity: 0, duration: D * 0.8, ease: "power2.in" }, 0)
          .to(to, { clipPath: "inset(0 0 0% 0)", duration: D, ease: "power3.inOut" }, 0);
      } else if (type === "wipe") {
        gsap.set(veil, { scaleX: 0, opacity: 1, transformOrigin: "left center" });
        gsap.set(to, { opacity: 1 });
        tl.to(veil, { scaleX: 1, duration: D * 0.5, ease: "power2.in" }, 0)
          .add(function () { from.classList.remove("is-active"); })
          .to(veil, { transformOrigin: "right center", scaleX: 0, duration: D * 0.5, ease: "power2.out" });
      } else { /* fade-through */
        gsap.set(to, { opacity: 0 });
        tl.to(from, { opacity: 0, duration: D * 0.55, ease: "power2.inOut" }, 0)
          .to(to, { opacity: 1, duration: D * 0.6, ease: "power2.inOut" }, D * 0.35);
      }
    });
  }
  function playTransition(beat) {
    var type = slides[beat.slideIndex].dataset.transition || "fade-through";
    return doTransition(activeSlide, beat.slideIndex, type).then(function () {
      setActiveSlide(beat.slideIndex);
      return playReveal(beat);
    });
  }
  function playBeat(j) {
    var b = beats[j];
    return b.kind === "transition" ? playTransition(b) : playReveal(b);
  }
  function seekInstant(ti) {
    beats.forEach(function (b, j) { b.els.forEach(j <= ti ? finalizeEl : hideEl); });
    setActiveSlide(ti >= 0 ? beats[ti].slideIndex : 0);
    gsap.set(veil, { scaleX: 0, opacity: 0, transformOrigin: "left center" });
    cursor = ti;
  }

  /* ---------- state, queue, events ---------- */
  var cursor = -1, activeSlide = 0, lastSlide = -1, busy = false, queue = [], touched = false, autoTimer = null, recording = false;
  var listeners = { beat: [], slide: [], done: [], ready: [] };
  function on(ev, cb) { (listeners[ev] || (listeners[ev] = [])).push(cb); }
  function off(ev, cb) { if (listeners[ev]) listeners[ev] = listeners[ev].filter(function (f) { return f !== cb; }); }
  function emit(ev, data) {
    (listeners[ev] || []).forEach(function (f) { try { f(data); } catch (e) {} });
    document.dispatchEvent(new CustomEvent("beatsdeck:" + ev, { detail: data }));
  }
  function currentBeat() {
    var b = cursor >= 0 ? beats[cursor] : null;
    return {
      index: cursor, id: b ? b.id : null, kind: b ? b.kind : null,
      slideId: b ? b.slideId : (slides[0] ? slug(slides[0]) : null), slideIndex: b ? b.slideIndex : -1,
      label: b ? b.label : "", total: beats.length, done: cursor >= beats.length - 1,
    };
  }
  function afterBeat() {
    var pct = beats.length ? ((cursor + 1) / beats.length) * 100 : 0;
    if (progressBar) progressBar.style.width = pct.toFixed(2) + "%";
    dots.forEach(function (d, i) { d.classList.toggle("active", i === activeSlide); });
    var cb = currentBeat();
    emit("beat", cb);
    if (cb.slideIndex !== lastSlide) { lastSlide = cb.slideIndex; emit("slide", cb); }
    if (cb.done) emit("done", cb);
  }
  function enqueue(fn) {
    touched = true;
    return new Promise(function (res, rej) { queue.push({ fn: fn, res: res, rej: rej }); drain(); });
  }
  function drain() {
    if (busy || !queue.length) return;
    busy = true;
    var job = queue.shift();
    Promise.resolve().then(job.fn).then(function (r) { busy = false; job.res(r); drain(); })
      .catch(function (e) { busy = false; job.rej(e); drain(); });
  }

  /* ---------- public methods ---------- */
  function next() {
    return enqueue(function () {
      if (cursor >= beats.length - 1) { afterBeat(); return currentBeat(); }
      var j = cursor + 1;
      return Promise.resolve(playBeat(j)).then(function () { cursor = j; afterBeat(); return currentBeat(); });
    });
  }
  function prev() { return enqueue(function () { seekInstant(Math.max(-1, cursor - 1)); afterBeat(); return currentBeat(); }); }
  function goToBeat(target) {
    return enqueue(function () {
      var ti = resolveIndex(target);
      if (ti < 0 || ti === cursor) { afterBeat(); return currentBeat(); }
      if (ti === cursor + 1) { return Promise.resolve(playBeat(ti)).then(function () { cursor = ti; afterBeat(); return currentBeat(); }); }
      seekInstant(ti); afterBeat(); return currentBeat();
    });
  }
  function reset() { return enqueue(function () { seekInstant(-1); afterBeat(); return currentBeat(); }); }

  /* ---------- modes ---------- */
  function setMode(mode) {
    recording = mode === "record";
    document.body.classList.toggle("beatsdeck-record", recording);
    if (recording) { touched = true; if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; } freezeAmbient(); }
    return recording;
  }

  window.beatsdeck = {
    version: "1.0",
    ready: readyPromise,
    meta: function () { return Object.assign({}, META, { totalBeats: beats.length }); },
    beats: function () {
      return beats.map(function (b) { return { index: b.index, id: b.id, kind: b.kind, slideId: b.slideId, slideIndex: b.slideIndex, label: b.label }; });
    },
    get totalBeats() { return beats.length; },
    get recording() { return recording; },
    next: next, prev: prev, goToBeat: goToBeat, reset: reset,
    currentBeat: currentBeat, setMode: setMode, on: on, off: off,
  };

  /* ---------- keyboard ---------- */
  document.addEventListener("keydown", function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key) {
      case "ArrowRight": case "ArrowDown": case " ": case "PageDown": e.preventDefault(); next(); break;
      case "ArrowLeft": case "ArrowUp": case "PageUp": e.preventDefault(); prev(); break;
      case "Home": e.preventDefault(); goToBeat(0); break;
      case "End": e.preventDefault(); goToBeat(beats.length - 1); break;
      case "f": case "F":
        if (!document.fullscreenElement) { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen(); }
        else if (document.exitFullscreen) document.exitFullscreen();
        break;
    }
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-top]"), function (b) {
    b.addEventListener("click", function () { goToBeat(0); });
  });

  /* ---------- ambient: orbiting badges + gradient shimmer (opportunistic) ---------- */
  var ambientTweens = [];
  var orbs = Array.prototype.slice.call(document.querySelectorAll(".orb"));
  (function ambient() {
    orbs.forEach(function (orb, i) {
      gsap.set(orb, { opacity: 1 });
      var st = { a: (i / orbs.length) * Math.PI * 2 };
      ambientTweens.push(gsap.to(st, { a: st.a + Math.PI * 2, duration: 26 + i * 2, repeat: -1, ease: "none",
        onUpdate: function () {
          var r = Math.min(window.innerWidth, window.innerHeight) * 0.32;
          gsap.set(orb, { x: Math.cos(st.a) * r, y: Math.sin(st.a) * r * 0.6 });
        } }));
    });
    var core = document.querySelector(".orb__core");
    if (core) gsap.set(core, { opacity: 1 });
    gsap.utils.toArray(".grad").forEach(function (el) {
      ambientTweens.push(gsap.fromTo(el, { backgroundPosition: "0% 50%" },
        { backgroundPosition: "200% 50%", duration: 6, ease: "sine.inOut", repeat: -1, yoyo: true }));
    });
  })();
  function freezeAmbient() {
    ambientTweens.forEach(function (t) { if (t && t.kill) t.kill(); });
    orbs.forEach(function (orb, i) {
      var a = (i / orbs.length) * Math.PI * 2, r = Math.min(window.innerWidth, window.innerHeight) * 0.32;
      gsap.set(orb, { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.6 });
    });
    gsap.utils.toArray(".grad").forEach(function (el) { gsap.set(el, { backgroundPosition: "0% 50%" }); });
  }

  /* ---------- init: blank, signal ready, auto-play beat 0 for humans ---------- */
  seekInstant(-1);
  var fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
  fontsReady.then(function () { emit("ready", currentBeat()); readyResolve(window.beatsdeck); });
  autoTimer = setTimeout(function () { if (!touched) next(); }, 600);
})();
