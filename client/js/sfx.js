// Tiny WebAudio sound effects — no audio assets needed. Everything is
// synthesized: filtered noise bursts, pitched tones with slides, and a
// looping crackle for nearby fire.
(function () {
  let ctx = null;
  function audio() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  // Short filtered noise burst, pitched per action.
  function thud(freq, dur, vol, type = "lowpass") {
    try {
      const ac = audio();
      const len = Math.floor(ac.sampleRate * dur);
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++)
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
      const src = ac.createBufferSource();
      src.buffer = buf;
      const filter = ac.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      const gain = ac.createGain();
      gain.gain.value = vol;
      src.connect(filter).connect(gain).connect(ac.destination);
      src.start();
    } catch (e) { /* audio unavailable — never break the game over sound */ }
  }

  // Pitched tone with attack/decay envelope and optional frequency slide.
  function tone(freq, freqEnd, dur, vol, type = "sine", delay = 0) {
    try {
      const ac = audio();
      const t0 = ac.currentTime + delay;
      const osc = ac.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
      const gain = ac.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.03, dur * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch (e) { /* ignore */ }
  }

  // block id -> footstep material
  const STEP = {
    grass:  () => thud(700, 0.07, 0.1),
    sand:   () => thud(1200, 0.08, 0.08, "highpass"),
    stone:  () => thud(1600, 0.06, 0.12),
    wood:   () => thud(900, 0.07, 0.12),
    snow:   () => thud(450, 0.09, 0.1),
  };
  const STEP_MAT = { 1: "grass", 2: "grass", 43: "grass", 7: "grass",
                     8: "sand", 3: "stone", 4: "stone", 11: "stone", 13: "stone",
                     15: "stone", 16: "stone", 17: "stone",
                     5: "wood", 6: "wood", 12: "wood", 34: "wood", 35: "wood",
                     36: "wood", 37: "wood", 14: "snow" };

  // per-kind mob calls; vol is pre-scaled by distance
  const CALLS = {
    cow:      (v) => tone(190, 120, 0.5, v * 0.5, "sawtooth"),
    sheep:    (v) => { tone(650, 520, 0.16, v * 0.4, "square"); tone(560, 480, 0.22, v * 0.35, "square", 0.18); },
    chicken:  (v) => { tone(950, 700, 0.08, v * 0.3, "square"); tone(1050, 760, 0.08, v * 0.3, "square", 0.12); },
    dog:      (v) => { thud(600, 0.06, v * 0.3); tone(420, 240, 0.12, v * 0.4, "square", 0.02); },
    monkey:   (v) => { tone(520, 700, 0.1, v * 0.35, "square"); tone(560, 760, 0.1, v * 0.35, "square", 0.14); tone(700, 950, 0.16, v * 0.4, "square", 0.3); },
    lion:     (v) => { tone(140, 75, 0.85, v * 0.6, "sawtooth"); thud(300, 0.6, v * 0.25); },
    elephant: (v) => tone(300, 520, 0.55, v * 0.5, "sawtooth"),
    zombie:   (v) => tone(160, 95, 0.6, v * 0.4, "sawtooth"),
    skeleton: (v) => { thud(2000, 0.05, v * 0.25); thud(1800, 0.05, v * 0.25); },
    spider:   (v) => thud(2600, 0.15, v * 0.2, "highpass"),
    snake:    (v) => thud(3400, 0.35, v * 0.22, "highpass"),
    dragon:   (v) => { tone(220, 90, 0.9, v * 0.7, "sawtooth"); thud(500, 0.7, v * 0.3); },
    deer:     (v) => tone(800, 600, 0.1, v * 0.2, "triangle"),
    giraffe:  () => {},   // famously quiet
  };

  // looping fire crackle whose volume follows the nearest fire/torch
  let fireGain = null;
  function ensureFireLoop() {
    const ac = audio();
    if (fireGain) return;
    const len = ac.sampleRate;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      // sparse crackle: mostly silence with random pops
      d[i] = Math.random() < 0.012 ? (Math.random() * 2 - 1) : (Math.random() * 2 - 1) * 0.05;
    }
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1400;
    fireGain = ac.createGain();
    fireGain.gain.value = 0;
    src.connect(filter).connect(fireGain).connect(ac.destination);
    src.start();
  }

  MC.sfx = {
    break: () => thud(900, 0.12, 0.35),
    place: () => thud(500, 0.09, 0.3),
    chat: () => thud(2400, 0.04, 0.15),
    step(blockId) {
      const fn = STEP[STEP_MAT[blockId] || "grass"];
      fn();
    },
    door(open) {
      tone(open ? 280 : 420, open ? 460 : 260, 0.18, 0.25, "sawtooth");
      thud(700, 0.06, 0.2);
    },
    chest(open) {
      thud(420, 0.1, 0.25);
      tone(open ? 180 : 240, open ? 240 : 160, 0.15, 0.2, "triangle", 0.05);
    },
    eat() {
      thud(350, 0.06, 0.25);
      thud(320, 0.06, 0.25);
      tone(220, 90, 0.18, 0.3, "sine", 0.14);
    },
    splash() { thud(600, 0.25, 0.3); thud(1400, 0.18, 0.15, "highpass"); },
    hurt() { tone(240, 120, 0.18, 0.4, "square"); thud(400, 0.12, 0.3); },
    sleep() { tone(500, 250, 0.5, 0.2, "sine"); },
    // mob call, volume scaled by distance (0 beyond ~24 blocks)
    mob(kind, dist) {
      const v = Math.max(0, 1 - dist / 24);
      if (v <= 0.02) return;
      const fn = CALLS[kind];
      if (fn) fn(v);
    },
    // 0..1 — driven by the distance to the nearest burning block/torch
    setFireAmbient(level) {
      try {
        if (level > 0) ensureFireLoop();
        if (fireGain) fireGain.gain.value = level * 0.35;
      } catch (e) { /* ignore */ }
    },
  };
})();
