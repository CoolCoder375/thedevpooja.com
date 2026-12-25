// DevPooja homepage scroll story.
// Scroll progress p (0 → 1 across the pinned .ds-story) drives:
//   0.00–0.14  intro title + scroll hint fade away
//   0.08–0.40  mandala opens out and fades
//   0.12–0.48  Ganesh ji glides into the top-left corner medallion
//   0.18–0.50  darkness gives way to warm light
//   0.42–0.66  the thali rises and turns into place
//   0.55–0.80  samagri pop onto the thali one by one; thali becomes clickable
// A temple bell rings when the thali arrives (only once the visitor has tapped
// or pressed a key, since browsers block sound before that). Mute is shared
// with the shankh on checkout (localStorage 'mt_bell_sound').
(function () {
    var root = document.documentElement;
    var story = document.querySelector('.ds-story');
    var stage = document.getElementById('dsStage');
    var dev = document.getElementById('dsDev');
    if (!story || !stage || !dev) return;

    var header = document.getElementById('dsHeader');
    var introCopy = document.getElementById('dsIntroCopy');
    var hint = document.getElementById('dsHint');
    var mandala = dev.querySelector('.ds-mandala');
    var thaliBlock = document.getElementById('thali');
    var thaliHead = document.getElementById('dsThaliHead');
    var thali = document.getElementById('dsThali');
    var items = Array.prototype.slice.call(document.querySelectorAll('.ds-item'));
    var canvas = document.getElementById('dsDust');
    var pandit = document.getElementById('dsPandit');
    var panditShown = false;

    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) root.classList.add('ds-static');

    // ── sound: temple bell ────────────────────────────────────────────
    var soundBtn = document.getElementById('dsSound');
    var soundOn = true;
    try { soundOn = localStorage.getItem('mt_bell_sound') !== 'off'; } catch (e) {}
    function paintSound() {
        if (!soundBtn) return;
        soundBtn.classList.toggle('is-off', !soundOn);
        soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
        soundBtn.setAttribute('aria-label', soundOn ? 'Temple sounds on' : 'Temple sounds off');
    }
    paintSound();
    if (soundBtn) soundBtn.addEventListener('click', function () {
        soundOn = !soundOn;
        try { localStorage.setItem('mt_bell_sound', soundOn ? 'on' : 'off'); } catch (e) {}
        paintSound();
    });

    var actx = null;
    function unlock() {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!actx) actx = new AC();
        if (actx.state === 'suspended') actx.resume();
    }
    ['pointerdown', 'keydown'].forEach(function (ev) {
        window.addEventListener(ev, unlock, { passive: true });
    });

    var PARTIALS = [
        [0.50, 0.30, 4.5], [1.00, 0.45, 3.6], [1.19, 0.22, 2.8], [1.51, 0.18, 2.2],
        [2.00, 0.16, 1.8], [2.51, 0.10, 1.3], [2.66, 0.08, 1.1], [3.01, 0.06, 0.9]
    ];
    function bell() {
        if (!soundOn || !actx || actx.state !== 'running') return;
        var now = actx.currentTime, base = 560 + Math.random() * 30;
        var master = actx.createGain();
        master.gain.value = 0.2;
        master.connect(actx.destination);
        PARTIALS.forEach(function (p) {
            var o = actx.createOscillator(), g = actx.createGain();
            o.type = 'sine';
            o.frequency.value = base * p[0];
            g.gain.setValueAtTime(0.0001, now);
            g.gain.exponentialRampToValueAtTime(p[1], now + 0.006);
            g.gain.exponentialRampToValueAtTime(0.0001, now + p[2]);
            o.connect(g); g.connect(master);
            o.start(now); o.stop(now + p[2] + 0.05);
        });
    }

    // ── helpers ───────────────────────────────────────────────────────
    function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
    function seg(p, a, b) { return clamp((p - a) / (b - a)); }
    function inOut(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    function outCubic(t) { return 1 - Math.pow(1 - t, 3); }
    function outBack(t) { var c = 1.6; return t === 0 ? 0 : 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

    // ── eased scroll used for every programmatic move. A free glide (corner
    //    Ganesh ji → top) stops on any visitor input; a scene glide is locked. ──
    var glide = null, locked = false;
    function stopGlide() {
        if (locked) return;
        if (glide) { cancelAnimationFrame(glide); glide = null; }
    }
    ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) {
        window.addEventListener(ev, stopGlide, { passive: true });
    });
    function glideTo(y, dur, done) {
        if (glide) { cancelAnimationFrame(glide); glide = null; }
        var from = window.scrollY, dist = y - from;
        if (Math.abs(dist) < 2) { if (done) done(); return; }
        // default: ~1.1 s per screen height, between 2.5 s and 6 s
        dur = dur || Math.min(6000, Math.max(2500, Math.abs(dist) / window.innerHeight * 1100));
        var t0 = null;
        function step(now) {
            if (t0 === null) t0 = now;
            var t = Math.min(1, (now - t0) / dur);
            window.scrollTo(0, from + dist * inOut(t));
            if (t < 1) glide = requestAnimationFrame(step);
            else { glide = null; if (done) done(); }
        }
        glide = requestAnimationFrame(step);
    }

    var cornered = false;

    // Tap Ganesh ji: a silent blessing glow (in the sanctum) or go back up (from the corner)
    dev.addEventListener('click', function () {
        if (cornered) { if (reduce) window.scrollTo(0, story.offsetTop); else glideTo(story.offsetTop); return; }
        dev.classList.remove('is-blessing');
        void dev.offsetWidth;
        dev.classList.add('is-blessing');
    });

    // Pandit Ji: hover (mouse) or touch rings his bell; the link opens his page
    if (pandit) {
        var lastRing = 0;
        var ringPandit = function () {
            var now = Date.now();
            if (now - lastRing < 1400) return;
            lastRing = now;
            unlock();
            setTimeout(bell, actx && actx.state === 'running' ? 0 : 60);
            pandit.classList.remove('is-ringing');
            void pandit.offsetWidth;
            pandit.classList.add('is-ringing');
        };
        pandit.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') ringPandit(); });
        pandit.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') ringPandit(); });
        pandit.addEventListener('animationend', function (e) {
            if (e.animationName === 'dsPanditRing') pandit.classList.remove('is-ringing');
        });
    }

    // ── static layout (reduced motion): only header colour changes ────
    if (reduce) {
        var intro = document.querySelector('.ds-intro');
        var onStatic = function () {
            if (header) header.classList.toggle('is-dark', window.scrollY < intro.offsetHeight - 80);
        };
        window.addEventListener('scroll', onStatic, { passive: true });
        onStatic();
        if (hint) hint.addEventListener('click', function () { thaliBlock.scrollIntoView(); });
        if (pandit) pandit.tabIndex = 0;
        return;
    }

    // ── geometry ──────────────────────────────────────────────────────
    var base, target, range = 1, top0 = 0;
    function measure() {
        dev.style.transform = 'none';
        var r = dev.getBoundingClientRect();
        var mobile = window.innerWidth < 640;
        var size = mobile ? 64 : 88;
        var headH = header ? header.offsetHeight : 64;
        base = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
        target = {
            x: (mobile ? 12 : 22) + size / 2,
            y: headH + (mobile ? 8 : 14) + size / 2,
            s: size / r.width
        };
        dev.style.setProperty('--ring', (2.5 / target.s).toFixed(2) + 'px');
        top0 = story.getBoundingClientRect().top + window.scrollY;
        range = Math.max(1, story.offsetHeight - window.innerHeight);
        sizeCanvas();
    }

    // ── one gesture = one scene ──────────────────────────────────────
    // Inside the story, a single swipe / wheel turn / arrow key glides all the
    // way from Ganesh ji to the thali (or back). Input is swallowed while the
    // glide runs, so phone momentum can't leave it stuck half-way.
    var THALI_P = 0.8, coolUntil = 0;
    function thaliY() { return top0 + range * THALI_P; }
    function wants(dir) {
        var y = window.scrollY, ty = thaliY();
        return dir > 0 ? (y >= top0 - 2 && y < ty - 3) : (y > top0 + 3 && y <= ty + 4);
    }
    function sceneGlide(dir) {
        locked = true;
        var mobile = window.innerWidth < 640;
        glideTo(dir > 0 ? thaliY() : top0, mobile ? 1300 : 1500, function () {
            locked = false;
            coolUntil = Date.now() + 450;      // let trailing trackpad inertia die out
        });
    }

    window.addEventListener('wheel', function (e) {
        if (e.ctrlKey) return;                 // pinch-zoom
        if (locked || Date.now() < coolUntil) {
            if (window.scrollY <= thaliY() + 4) e.preventDefault();
            return;
        }
        var dir = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
        if (dir && wants(dir)) { e.preventDefault(); sceneGlide(dir); }
    }, { passive: false });

    var touchY = null, touchMode = null;      // null = undecided, 'scene', 'native'
    window.addEventListener('touchstart', function (e) {
        touchY = e.touches[0].clientY;
        touchMode = locked ? 'scene' : null;
    }, { passive: true });
    window.addEventListener('touchmove', function (e) {
        if (touchY === null) return;
        if (e.touches.length > 1) { if (!locked) touchMode = 'native'; return; }   // pinch-zoom
        if (touchMode === 'scene' || locked) { e.preventDefault(); return; }
        if (touchMode === 'native') return;
        var dy = touchY - e.touches[0].clientY;
        if (!dy) return;
        var dir = dy > 0 ? 1 : -1;
        if (wants(dir)) { touchMode = 'scene'; e.preventDefault(); sceneGlide(dir); }
        else touchMode = 'native';
    }, { passive: false });
    window.addEventListener('touchend', function () { touchY = null; }, { passive: true });

    window.addEventListener('keydown', function (e) {
        var t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        var down = /^(ArrowDown|PageDown| |Spacebar)$/.test(e.key) && !e.shiftKey;
        var up = /^(ArrowUp|PageUp)$/.test(e.key) || (e.key === ' ' && e.shiftKey);
        if (locked && (down || up)) { e.preventDefault(); return; }
        var dir = down ? 1 : up ? -1 : 0;
        if (dir && wants(dir)) { e.preventDefault(); sceneGlide(dir); }
    });

    // Safety net: if anything (a scrollbar drag, momentum, a link) leaves the
    // page parked mid-transition, finish the move in the direction it was going.
    var lastY = window.scrollY, lastDir = 1, settleT = null;
    window.addEventListener('scroll', function () {
        var y = window.scrollY;
        if (y !== lastY) lastDir = y > lastY ? 1 : -1;
        lastY = y;
        clearTimeout(settleT);
        if (locked) return;
        settleT = setTimeout(function () {
            if (locked || touchY !== null) return;
            var p = (window.scrollY - top0) / range;
            if (p > .02 && p < THALI_P - .03) sceneGlide(lastDir);
        }, 160);
    }, { passive: true });

    if (hint) hint.addEventListener('click', function () { sceneGlide(1); });

    var rang = false, dustAlpha = 1;
    function update() {
        ticking = false;
        var p = clamp((window.scrollY - top0) / range);

        // Ganesh ji → corner
        var e = inOut(seg(p, .12, .48));
        var s = 1 + (target.s - 1) * e;
        dev.style.transform = 'translate3d(' + ((target.x - base.x) * e).toFixed(1) + 'px,' +
            ((target.y - base.y) * e).toFixed(1) + 'px,0) scale(' + s.toFixed(4) + ')';
        dev.style.setProperty('--e', e.toFixed(3));
        var nowCornered = e > .98;
        if (nowCornered !== cornered) {
            cornered = nowCornered;
            dev.classList.toggle('is-cornered', cornered);
            dev.setAttribute('aria-label', cornered ? 'Shri Ganesh ji: back to the top' : 'Shri Ganesh ji: tap for a blessing');
        }

        // light
        var light = seg(p, .18, .5);
        stage.style.setProperty('--light', light.toFixed(3));
        stage.style.setProperty('--dark', (1 - light).toFixed(3));
        dev.style.setProperty('--dark', (1 - light).toFixed(3));
        dustAlpha = 1 - light;
        if (header) header.classList.toggle('is-dark', light < .5);

        // intro copy & hint
        var fade = seg(p, .02, .14);
        if (introCopy) {
            introCopy.style.opacity = (1 - fade).toFixed(3);
            introCopy.style.transform = 'translateY(' + (-30 * fade).toFixed(1) + 'px)';
        }
        if (hint) {
            hint.style.opacity = (1 - seg(p, 0, .06)).toFixed(3);
            hint.style.visibility = p > .07 ? 'hidden' : '';
        }

        // mandala opens out
        if (mandala) {
            var m = seg(p, .08, .4);
            mandala.style.setProperty('--mscale', (1 + m * 1.5).toFixed(3));
            mandala.style.setProperty('--mop', (1 - seg(p, .08, .34)).toFixed(3));
        }

        // thali
        var t = outCubic(seg(p, .42, .66));
        thali.style.opacity = t.toFixed(3);
        thali.style.transform = 'scale(' + (.7 + .3 * t).toFixed(4) + ') rotate(' + (-55 * (1 - t)).toFixed(2) + 'deg)';
        var h = seg(p, .55, .68);
        thaliHead.style.opacity = h.toFixed(3);
        thaliHead.style.transform = 'translateY(' + (16 * (1 - h)).toFixed(1) + 'px)';
        items.forEach(function (it, i) {
            var v = outBack(seg(p, .56 + i * .03, .66 + i * .03));
            it.style.setProperty('--pop', v.toFixed(3));
            it.tabIndex = v > .5 ? 0 : -1;
        });
        thaliBlock.classList.toggle('is-live', p > .62);

        // Pandit Ji settles beside the thali, after the samagri
        if (pandit) {
            var pan = outCubic(seg(p, .66, .78));
            pandit.style.setProperty('--pan', pan.toFixed(3));
            pandit.classList.toggle('is-shown', pan > 0);
            pandit.classList.toggle('is-live', pan > .6);
            pandit.tabIndex = pan > .6 ? 0 : -1;
            var on = pan > .3;
            if (on !== panditShown) { panditShown = on; document.body.classList.toggle('ds-pandit-on', on); }
        }

        // bell when the thali arrives
        if (p > .66 && !rang) { rang = true; bell(); }
        if (p < .4) rang = false;
    }

    var ticking = false;
    function onScroll() {
        if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }

    // ── golden dust drifting in the sanctum ──────────────────────────
    var ctx = canvas ? canvas.getContext('2d') : null;
    var W = 0, H = 0, dpr = 1, motes = [], visible = true, running = false;
    function sizeCanvas() {
        if (!ctx) return;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        W = canvas.offsetWidth; H = canvas.offsetHeight;
        canvas.width = W * dpr; canvas.height = H * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        var n = Math.round(Math.min(70, W * H / 16000));
        motes = [];
        for (var i = 0; i < n; i++) motes.push(newMote(true));
    }
    function newMote(anywhere) {
        return {
            x: Math.random() * W,
            y: anywhere ? Math.random() * H : H + 10,
            r: .6 + Math.random() * 1.8,
            vy: .12 + Math.random() * .35,
            ph: Math.random() * Math.PI * 2,
            tw: .01 + Math.random() * .03
        };
    }
    function drawDust() {
        if (!visible || dustAlpha < .02) { running = false; ctx.clearRect(0, 0, W, H); return; }
        ctx.clearRect(0, 0, W, H);
        for (var i = 0; i < motes.length; i++) {
            var m = motes[i];
            m.y -= m.vy; m.ph += m.tw;
            m.x += Math.sin(m.ph) * .25;
            if (m.y < -10) motes[i] = m = newMote(false);
            var a = (.35 + .45 * Math.sin(m.ph * 1.7)) * dustAlpha;
            if (a <= 0) continue;
            ctx.globalAlpha = a;
            ctx.fillStyle = '#F1DCA0';
            ctx.beginPath();
            ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
        requestAnimationFrame(drawDust);
    }
    function kickDust() {
        if (ctx && !running && visible && dustAlpha >= .02) { running = true; requestAnimationFrame(drawDust); }
    }
    if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (en) { visible = en[0].isIntersecting; kickDust(); }).observe(stage);
    }

    root.classList.add('ds-ready');
    measure();
    update();
    kickDust();
    window.addEventListener('scroll', function () { onScroll(); kickDust(); }, { passive: true });
    window.addEventListener('resize', function () { measure(); update(); });
    window.addEventListener('load', function () { measure(); update(); });
})();
