// Polestar interface sounds: a small Web Audio synth with richer, louder presets.
export function createSoundKit(isEnabled) {
  const enabled = typeof isEnabled === "function" ? isEnabled : () => Boolean(isEnabled);
  let ctx = null;
  let bus = null;
  let noiseBuffer = null;

  function ensure() {
    if (ctx) return ctx;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    try {
      ctx = new AudioCtor();
      const input = ctx.createGain();
      input.gain.value = 1.35;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 20;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.16;
      input.connect(compressor);
      compressor.connect(ctx.destination);
      bus = input;
      const length = Math.floor(ctx.sampleRate * 0.5);
      noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    } catch {
      ctx = null;
      bus = null;
    }
    return ctx;
  }

  function tone(start, options) {
    if (!ctx || !bus) return;
    const {
      freq = 520, to = freq, type = "sine", gain = 0.08, dur = 0.12,
      delay = 0, attack = 0.006, detune = 0, pan = 0, glide = dur
    } = options;
    const at = start + delay;
    try {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(1, freq), at);
      if (to !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + Math.max(0.02, glide));
      if (detune) osc.detune.setValueAtTime(detune, at);
      const amp = ctx.createGain();
      const peak = Math.max(0.0003, gain);
      amp.gain.setValueAtTime(0.0001, at);
      amp.gain.linearRampToValueAtTime(peak, at + Math.min(attack, dur * 0.5));
      amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      let tail = amp;
      if (pan && typeof ctx.createStereoPanner === "function") {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        amp.connect(panner);
        tail = panner;
      }
      osc.connect(amp);
      tail.connect(bus);
      osc.start(at);
      osc.stop(at + dur + 0.04);
      osc.onended = () => { try { osc.disconnect(); amp.disconnect(); tail.disconnect?.(); } catch {} };
    } catch {}
  }

  function noise(start, { gain = 0.04, dur = 0.16, delay = 0, freq = 1200, toFreq = freq, q = 0.8, type = "bandpass" } = {}) {
    if (!ctx || !bus || !noiseBuffer) return;
    const at = start + delay;
    try {
      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(Math.max(20, freq), at);
      if (toFreq !== freq) filter.frequency.exponentialRampToValueAtTime(Math.max(20, toFreq), at + dur);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, at);
      amp.gain.linearRampToValueAtTime(Math.max(0.0003, gain), at + Math.min(0.02, dur * 0.3));
      amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      source.connect(filter);
      filter.connect(amp);
      amp.connect(bus);
      source.start(at);
      source.stop(at + dur + 0.03);
      source.onended = () => { try { source.disconnect(); filter.disconnect(); amp.disconnect(); } catch {} };
    } catch {}
  }

  function play(name = "click") {
    if (!enabled()) return;
    const audio = ensure();
    if (!audio) return;
    if (audio.state === "suspended") {
      void audio.resume().catch(() => {});
      // Before the first user gesture the context stays silent; do not queue old notes.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    }
    const t = audio.currentTime + 0.005;
    const sparkle = (at, freq, gain = 0.03, dur = 0.09) => tone(at, { freq, to: freq * 0.94, type: "sine", gain, dur, delay: 0.012 });
    switch (name) {
      case "tap":
        tone(t, { freq: 470, to: 400, type: "sine", gain: 0.1, dur: 0.09 });
        tone(t, { freq: 940, to: 820, type: "triangle", gain: 0.035, dur: 0.07 });
        break;
      case "press":
        tone(t, { freq: 300, to: 620, type: "sine", gain: 0.12, dur: 0.14, attack: 0.004 });
        tone(t, { freq: 900, to: 1300, type: "triangle", gain: 0.045, dur: 0.09, delay: 0.01 });
        noise(t, { gain: 0.018, dur: 0.08, freq: 2400, toFreq: 1800, q: 1.2 });
        break;
      case "tab":
        tone(t, { freq: 560, to: 840, type: "sine", gain: 0.1, dur: 0.12, glide: 0.09 });
        sparkle(t, 1480, 0.03, 0.08);
        break;
      case "tabClose":
        tone(t, { freq: 720, to: 360, type: "sine", gain: 0.1, dur: 0.15, glide: 0.12 });
        noise(t, { gain: 0.02, dur: 0.1, freq: 1600, toFreq: 600, q: 0.9 });
        break;
      case "close":
        tone(t, { freq: 620, to: 340, type: "sine", gain: 0.1, dur: 0.13, glide: 0.1 });
        tone(t, { freq: 1240, to: 760, type: "triangle", gain: 0.03, dur: 0.08 });
        break;
      case "toggleOn":
        tone(t, { freq: 520, to: 540, type: "triangle", gain: 0.09, dur: 0.09 });
        tone(t, { freq: 780, to: 820, type: "sine", gain: 0.11, dur: 0.14, delay: 0.065 });
        sparkle(t, 1640, 0.028, 0.1, 0.08);
        break;
      case "toggleOff":
        tone(t, { freq: 780, to: 740, type: "sine", gain: 0.1, dur: 0.09 });
        tone(t, { freq: 520, to: 470, type: "triangle", gain: 0.09, dur: 0.14, delay: 0.06 });
        break;
      case "open":
        tone(t, { freq: 320, to: 620, type: "sine", gain: 0.11, dur: 0.16, glide: 0.12 });
        noise(t, { gain: 0.03, dur: 0.15, freq: 700, toFreq: 2200, q: 0.7 });
        break;
      case "navigate":
        noise(t, { gain: 0.05, dur: 0.24, freq: 480, toFreq: 2000, q: 0.7 });
        tone(t, { freq: 190, to: 130, type: "sine", gain: 0.12, dur: 0.2, glide: 0.18 });
        tone(t, { freq: 520, to: 780, type: "triangle", gain: 0.05, dur: 0.14, delay: 0.03 });
        break;
      case "success":
        tone(t, { freq: 523.25, type: "triangle", gain: 0.1, dur: 0.2 });
        tone(t, { freq: 659.25, type: "triangle", gain: 0.09, dur: 0.2, delay: 0.07 });
        tone(t, { freq: 783.99, type: "sine", gain: 0.11, dur: 0.24, delay: 0.14 });
        tone(t, { freq: 1046.5, type: "sine", gain: 0.07, dur: 0.3, delay: 0.21 });
        break;
      case "notify":
        tone(t, { freq: 660, to: 700, type: "sine", gain: 0.09, dur: 0.12 });
        tone(t, { freq: 880, to: 930, type: "sine", gain: 0.09, dur: 0.16, delay: 0.08 });
        break;
      case "error":
        tone(t, { freq: 240, to: 190, type: "triangle", gain: 0.12, dur: 0.18 });
        tone(t, { freq: 196, to: 150, type: "sine", gain: 0.12, dur: 0.22, delay: 0.1 });
        break;
      case "boot":
        tone(t, { freq: 392, to: 392, type: "sine", gain: 0.07, dur: 0.42, attack: 0.03 });
        tone(t, { freq: 587.33, type: "sine", gain: 0.07, dur: 0.42, delay: 0.09, attack: 0.03 });
        tone(t, { freq: 783.99, type: "triangle", gain: 0.06, dur: 0.5, delay: 0.18, attack: 0.03 });
        sparkle(t, 1568, 0.025, 0.24, 0.22);
        break;
      case "click":
      default:
        tone(t, { freq: 660, to: 600, type: "triangle", gain: 0.1, dur: 0.075 });
        tone(t, { freq: 1320, to: 1180, type: "sine", gain: 0.04, dur: 0.06 });
        break;
    }
  }

  return { play };
}
