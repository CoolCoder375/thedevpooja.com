/**
 * Swastika loader: the 卐 is drawn stroke by stroke as the page loads and is
 * complete exactly at 100%. Order: vertical line, horizontal line, the four
 * arms (clockwise), then the four dots.
 *
 * Markup: see SwastikaLoader.markup(). Use:
 *   SwastikaLoader.track(el)        - follow this page's real loading, then fade out
 *   SwastikaLoader.lead(el, url)    - homepage: start drawing, fetch url, then go there
 */
(function () {
    'use strict';
    // [path, length] in a 100x100 box, centre 50,50
    var SEGS = [
        ['M50 15V85', 70], ['M15 50H85', 70],
        ['M50 15H85', 35], ['M85 50V85', 35], ['M50 85H15', 35], ['M15 50V15', 35]
    ];
    var DOTS = [[32, 32], [68, 32], [68, 68], [32, 68]];
    var TOTAL = SEGS.reduce(function (s, x) { return s + x[1]; }, 0);
    var LINES = 0.9;            // first 90% draws the lines, last 10% sets the dots
    var KEY = 'swLoaderP';      // hand-off from the homepage to the Pandit page

    function svg() {
        var p = function (cls) { return '<g class="' + cls + '">' + SEGS.map(function (s) { return '<path d="' + s[0] + '"/>'; }).join('') + '</g>'; };
        return '<svg class="sw-svg" viewBox="0 0 100 100" aria-hidden="true">' +
            '<circle class="sw-ring" cx="50" cy="50" r="49"/>' + p('sw-track') + p('sw-ink') +
            DOTS.map(function (d) { return '<circle class="sw-dot" cx="' + d[0] + '" cy="' + d[1] + '" r="5"/>'; }).join('') + '</svg>';
    }

    function Drawing(root) {
        if (!root.querySelector('.sw-svg')) root.insertAdjacentHTML('afterbegin', svg());
        this.root = root;
        this.ink = root.querySelectorAll('.sw-ink path');
        this.dots = root.querySelectorAll('.sw-dot');
        this.pct = root.querySelector('.sw-pct');
        for (var i = 0; i < this.ink.length; i++) {
            this.ink[i].style.strokeDasharray = SEGS[i][1];
            this.ink[i].style.strokeDashoffset = SEGS[i][1];
        }
        this.p = 0;
        this.set(0);
    }
    Drawing.prototype.set = function (p) {
        p = Math.max(0, Math.min(1, p));
        this.p = p;
        var left = Math.min(1, p / LINES) * TOTAL;
        for (var i = 0; i < SEGS.length; i++) {
            var len = SEGS[i][1], take = Math.max(0, Math.min(len, left));
            this.ink[i].style.strokeDashoffset = len - take;
            left -= len;
        }
        for (var d = 0; d < this.dots.length; d++) {
            this.dots[d].classList.toggle('on', p >= LINES + (d + 1) * (1 - LINES) / 4 - 0.001);
        }
        var n = Math.round(p * 100);
        if (this.pct) this.pct.textContent = n + '%';
        this.root.setAttribute('aria-valuenow', n);
    };

    // Smoothly move the drawing toward a target that only ever grows
    function animator(drawing, onDone) {
        var target = drawing.p, raf = 0, finished = false;
        function tick() {
            raf = 0;
            var gap = target - drawing.p;
            if (gap > 0.0005) {
                drawing.set(drawing.p + Math.max(0.006, gap * 0.12));
                if (drawing.p > target) drawing.set(target);
                raf = requestAnimationFrame(tick);
            } else if (target >= 1 && !finished) {
                finished = true;
                drawing.set(1);
                onDone && onDone();
            }
        }
        return function (t) {
            if (t > target) target = Math.min(1, t);
            if (!raf) raf = requestAnimationFrame(tick);
        };
    }

    /** Follow this page's loading: DOM, fonts and (non-lazy) images. */
    function track(root) {
        var start = 0;
        try {
            var h = JSON.parse(sessionStorage.getItem(KEY) || 'null');
            sessionStorage.removeItem(KEY);
            if (h && Date.now() - h.t < 15000) start = Math.min(0.5, h.p);
        } catch (e) {}
        var drawing = new Drawing(root);
        drawing.set(start);
        var done = 0, total = 2;                      // DOMContentLoaded + fonts
        var finish = function () {
            setTimeout(function () {
                root.classList.add('is-done');
                setTimeout(function () { root.hidden = true; }, 500);
            }, 280);
        };
        var go = animator(drawing, finish);
        var real = function () { go(start + (1 - start) * 0.94 * Math.min(1, done / total)); };
        var step = function () { done++; real(); };

        // slow creep so the drawing never looks stuck while a big photo downloads
        var creep = setInterval(function () {
            if (drawing.p >= 0.88) return clearInterval(creep);
            go(drawing.p + 0.01);
        }, 220);

        var watchImages = function () {
            var imgs = Array.prototype.filter.call(document.images, function (i) { return i.loading !== 'lazy'; });
            total += imgs.length;
            imgs.forEach(function (img) {
                if (img.complete) step();
                else { img.addEventListener('load', step, { once: true }); img.addEventListener('error', step, { once: true }); }
            });
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { watchImages(); step(); });
        else { watchImages(); step(); }
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(step, step); else step();

        var complete = function () { clearInterval(creep); go(1); };
        if (document.readyState === 'complete') complete(); else window.addEventListener('load', complete);
        setTimeout(complete, 10000);                  // never trap the visitor
    }

    /** Homepage: show the loader, start drawing while the next page is fetched, then go. */
    function lead(root, url) {
        var drawing = root._sw || (root._sw = new Drawing(root));
        drawing.set(0);
        root.classList.add('active');
        var go = animator(drawing);
        go(0.12);
        var t0 = Date.now(), went = false;
        var navigate = function () {
            if (went) return; went = true;
            try { sessionStorage.setItem(KEY, JSON.stringify({ p: drawing.p, t: Date.now() })); } catch (e) {}
            window.location.href = url;
        };
        fetch(url, { credentials: 'same-origin' }).then(function () {
            go(0.3);
            setTimeout(navigate, Math.max(0, 450 - (Date.now() - t0)));
        }, navigate);
        setTimeout(navigate, 2500);
    }

    // back button (bfcache): don't come back to a covered homepage
    window.addEventListener('pageshow', function (e) {
        if (!e.persisted) return;
        var els = document.querySelectorAll('.sw-loader.sw-standby.active');
        for (var i = 0; i < els.length; i++) els[i].classList.remove('active');
    });

    window.SwastikaLoader = { track: track, lead: lead, markup: svg };
})();
