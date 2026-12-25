// Shankh (conch) — synthesised conch call for the order-placed moment.
// Shares the homepage bell's mute setting (localStorage 'mt_bell_sound').
// Browsers only allow audio after a user gesture, and checkout shows the
// success modal after async work (saving the order, Razorpay). So the audio
// context is created/resumed on the Place Order click via Shankh.unlock(),
// and Shankh.blow() can then play later.
(function () {
    var ctx = null;

    function soundOn() {
        try { return localStorage.getItem('mt_bell_sound') !== 'off'; } catch (e) { return true; }
    }
    function setSound(on) {
        try { localStorage.setItem('mt_bell_sound', on ? 'on' : 'off'); } catch (e) {}
    }

    function getCtx() {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        if (!ctx) ctx = new AC();
        if (ctx.state === 'suspended') ctx.resume();
        return ctx;
    }

    function unlock() {
        var c = getCtx();
        if (!c) return;
        // a silent blip keeps iOS Safari's context running
        var o = c.createOscillator(), g = c.createGain();
        g.gain.value = 0.0001;
        o.connect(g); g.connect(c.destination);
        o.start(); o.stop(c.currentTime + 0.02);
    }

    // A conch is a lip-buzzed horn: a reedy tone that swells in, glides up
    // to pitch, holds with a slight waver, then falls off — plus breath noise.
    function blow() {
        if (!soundOn()) return 0;
        var c = getCtx();
        if (!c) return 0;
        var t = c.currentTime + 0.05;
        var f = 311;                     // ~D#4, a typical shankh pitch
        var END = 2.9;

        var master = c.createGain();
        master.gain.setValueAtTime(0.0001, t);
        master.gain.exponentialRampToValueAtTime(0.26, t + 0.45);
        master.gain.setValueAtTime(0.26, t + 2.05);
        master.gain.exponentialRampToValueAtTime(0.0001, t + END);
        master.connect(c.destination);

        var lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.Q.value = 5;
        lp.frequency.setValueAtTime(500, t);
        lp.frequency.exponentialRampToValueAtTime(2400, t + 0.5);
        lp.frequency.setValueAtTime(2400, t + 2.0);
        lp.frequency.exponentialRampToValueAtTime(700, t + END);
        lp.connect(master);

        var vib = c.createOscillator(), vibAmt = c.createGain();
        vib.frequency.value = 5.2;
        vibAmt.gain.value = 2.5;
        vib.connect(vibAmt);

        [[1, 'sawtooth', 0.5], [1.004, 'sawtooth', 0.35], [1, 'sine', 0.6]].forEach(function (v) {
            var o = c.createOscillator(), g = c.createGain();
            o.type = v[1];
            var ff = f * v[0];
            o.frequency.setValueAtTime(ff * 0.93, t);
            o.frequency.exponentialRampToValueAtTime(ff, t + 0.4);
            o.frequency.linearRampToValueAtTime(ff * 1.015, t + 2.0);
            o.frequency.exponentialRampToValueAtTime(ff * 0.88, t + END);
            vibAmt.connect(o.frequency);
            g.gain.value = v[2];
            o.connect(g); g.connect(lp);
            o.start(t); o.stop(t + END + 0.05);
        });
        vib.start(t); vib.stop(t + END + 0.05);

        // breath
        var len = Math.floor(c.sampleRate * (END + 0.1));
        var buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
        for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        var n = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
        n.buffer = buf;
        bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.8;
        ng.gain.setValueAtTime(0.0001, t);
        ng.gain.exponentialRampToValueAtTime(0.06, t + 0.15);
        ng.gain.exponentialRampToValueAtTime(0.02, t + 0.6);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + END);
        n.connect(bp); bp.connect(ng); ng.connect(c.destination);
        n.start(t); n.stop(t + END + 0.05);

        return END;
    }

    var SVG =
        '<svg class="sk-svg" viewBox="0 0 160 90" aria-hidden="true">' +
          '<defs><linearGradient id="skShell" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0" stop-color="#FFFDF6"/><stop offset=".55" stop-color="#F6EAD0"/><stop offset="1" stop-color="#D9C293"/>' +
          '</linearGradient></defs>' +
          // spire: stacked whorls narrowing to the blowing tip
          '<path d="M6 41 C10 37 15 35 20 34 C23 31 27 29 31 28 C36 25 41 22 47 20 L47 60 C41 58 36 55 31 54 C27 53 23 51 20 48 C15 47 10 45 6 41 Z" fill="url(#skShell)" stroke="#2A1A05" stroke-width="2" stroke-linejoin="round"/>' +
          '<path d="M20 34 C22 40 22 44 20 48 M31 28 C34 37 34 46 31 54" fill="none" stroke="#2A1A05" stroke-width="1.6"/>' +
          // body tapering into the siphonal canal
          '<path d="M45 20 C60 6 94 3 114 15 C128 23 141 35 155 44 C141 50 128 58 114 68 C94 82 60 82 45 60 C40 47 40 33 45 20 Z" fill="url(#skShell)" stroke="#2A1A05" stroke-width="2.2" stroke-linejoin="round"/>' +
          // spiral ridges
          '<path d="M62 11 C56 28 56 54 64 75 M80 7 C74 28 74 56 82 79" fill="none" stroke="#B89A5E" stroke-width="2" stroke-linecap="round"/>' +
          // flared mouth (aperture)
          '<path d="M84 62 C104 60 126 53 148 47 C132 61 110 75 90 78 C84 74 82 67 84 62 Z" fill="#EBA48C" stroke="#2A1A05" stroke-width="1.8" stroke-linejoin="round"/>' +
          '<path d="M92 68 C110 64 124 58 138 52" fill="none" stroke="#9E1B1F" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>' +
          // tilak: haldi band with a kumkum dot
          '<path d="M98 26 L98 50" stroke="#D4A72C" stroke-width="5" stroke-linecap="round"/>' +
          '<circle cx="98" cy="38" r="3.8" fill="#9E1B1F"/>' +
        '</svg>';

    // Markup for the success modal's hero: tap the shankh to blow it again.
    function markup() {
        return '' +
            '<div class="sk-stage">' +
              '<button type="button" class="sk-btn" aria-label="Blow the shankh">' + SVG + '</button>' +
              '<span class="sk-waves" aria-hidden="true"><i></i><i></i><i></i></span>' +
              '<button type="button" class="sk-mute" aria-pressed="' + soundOn() + '" aria-label="Shankh sound">' +
                '<svg class="on" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>' +
                '<svg class="off" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>' +
              '</button>' +
            '</div>';
    }

    function play(stage) {
        var dur = blow() || 2.2;               // animate even when muted
        stage.classList.remove('is-blowing');
        void stage.offsetWidth;
        stage.style.setProperty('--sk-dur', dur + 's');
        stage.classList.add('is-blowing');
        clearTimeout(stage._skT);
        stage._skT = setTimeout(function () { stage.classList.remove('is-blowing'); }, dur * 1000);
    }

    function wire(root) {
        var stage = root.querySelector('.sk-stage');
        if (!stage) return;
        var mute = stage.querySelector('.sk-mute');
        function paint() {
            var on = soundOn();
            mute.setAttribute('aria-pressed', on ? 'true' : 'false');
            mute.setAttribute('aria-label', on ? 'Shankh sound on' : 'Shankh sound off');
            mute.classList.toggle('is-off', !on);
        }
        paint();
        mute.addEventListener('click', function () { setSound(!soundOn()); paint(); });
        stage.querySelector('.sk-btn').addEventListener('click', function () { unlock(); play(stage); });
        setTimeout(function () { play(stage); }, 350);   // once the modal has risen in
    }

    window.Shankh = { unlock: unlock, blow: blow, markup: markup, wire: wire };
})();
