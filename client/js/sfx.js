// Tiny WebAudio sound effects — no audio assets needed.
(function () {
  let ctx = null;
  function audio() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  // Short filtered noise burst, pitched per action.
  function thud(freq, dur, vol) {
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
      filter.type = "lowpass";
      filter.frequency.value = freq;
      const gain = ac.createGain();
      gain.gain.value = vol;
      src.connect(filter).connect(gain).connect(ac.destination);
      src.start();
    } catch (e) { /* audio unavailable — never break the game over sound */ }
  }

  MC.sfx = {
    break: () => thud(900, 0.12, 0.35),
    place: () => thud(500, 0.09, 0.3),
    chat: () => thud(2400, 0.04, 0.15),
  };
})();
