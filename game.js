/* ==========================================================================
   TAP WAR: ELEMENTAL DOMINATION  —  v2
   Local multiplayer arcade battle. 2 to 4 players, one phone.

   WHAT CHANGED IN v2
     · Element Fusion Ultimates — cores stack in 3 slots, the combination you
       hold decides which ultimate you fire, and you choose when to fire it.
     · Rhythm layer — the soundtrack drives a beat clock. Taps landing on the
       beat hit harder and build GROOVE, so speed alone no longer wins.
     · Charge strike — hold to trade tempo for a heavy hit.
     · Directional pressure (4P) — swipe to aim your push at one rival.
     · Rounds — best of three with a handicap on the round winner.
     · Fake-3D renderer — one vanishing point sits ON the frontline, so the
       horizon itself moves as territory changes; plus a real bloom pass.

   ARCHITECTURE
      0. Util            8. Player
      1. Config          9. Arena (layout + directional territory sim)
      2. Data tables    10. CrystalSystem
      3. AudioSystem    11. Renderer (3D floor, disc, HUD, bloom)
      4. Sprites        12. UI
      5. Particles      13. Input
      6. Bloom          14. Game (match / round / state machine)
      7. FX

   SOUNDTRACK — the supplied tracks are the only music used:
      audio/neon-circuit.mp3  — loops on the main menu
      audio/midnight-axle.mp3 — loops throughout every battle phase
   The battle beat grid is anchored to Midnight Axle while all one-shot effects
   are synthesized locally, including the revised metallic tap pulse.
   ========================================================================== */
'use strict';

/* ======================================================================= */
/* 0. UTIL                                                                 */
/* ======================================================================= */
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[(Math.random() * a.length) | 0];
const norm = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a, b, t) => [lerp(a[0], b[0], t) | 0, lerp(a[1], b[1], t) | 0, lerp(a[2], b[2], t) | 0];
const save = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch (e) { /* private mode */ } };
const load = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };

/* ======================================================================= */
/* 1. CONFIG — every tuning number lives here                              */
/* ======================================================================= */
const CFG = {
  STEP: 1 / 60,
  MAX_PARTICLES: 620,
  MAX_RINGS: 48,
  MAX_SHAKE: 9,
  NIGHTMARE_AT: 60,
  ABYSS_AT: 120,

  /* --- pressure --------------------------------------------------- */
  PRESSURE_DECAY: 2.6,
  PRESSURE_CAP: 45,
  TERRITORY_RATE: { casual: 0.0045, insane: 0.0078 },
  RATE_4P: 0.62,
  MIN_ZONE: 0.11,
  TAP_RATE_CAP: 22,             // sanity limit — blocks scripted tap spam

  /* --- combo ------------------------------------------------------- */
  COMBO_WINDOW: 0.85,

  /* --- rhythm ------------------------------------------------------ */
  BPM: { casual: 124, insane: 138 },
  BEAT_WINDOW: { casual: 0.105, insane: 0.078 },
  ONBEAT_POWER: 1.5,
  GROOVE_BONUS: 0.5,            // extra multiplier at full groove
  GROOVE_RISE: 0.14,
  GROOVE_DECAY: 0.35,           // per second while idle

  /* --- charge strike ----------------------------------------------- */
  CHARGE_MIN: 0.40,             // seconds before a hold counts
  CHARGE_MAX: 1.30,
  CHARGE_BASE: 2.0,
  CHARGE_GAIN: 5.0,

  /* --- ultimate ---------------------------------------------------- */
  ULT_NEED: 320,
  ULT_SLOTS: 3,
  ULT_ORB_R: 30,

  /* --- crystals ---------------------------------------------------- */
  CRYSTAL_INTERVAL: { casual: 13, insane: 9 },
  CRYSTAL_LIFE: 6.0,
  CRYSTAL_NEED: { casual: 22, insane: 30 },

  /* --- comeback ---------------------------------------------------- */
  LAST_STAND_AT: { 2: 0.13, 4: 0.075 },
  LAST_STAND_TIME: 5.0,
  LAST_STAND_COOLDOWN: 14.0,
  LAST_STAND_POWER: 2.2,

  /* --- match ------------------------------------------------------- */
  PHASE_AT: [0.70, 0.80, 0.90],
  WIN_AT: 0.995,
  SUDDEN_DEATH_AT: 150,
  HANDICAP: 0.86,               // round winner's share of an even start

  /* --- targeting (4P) ---------------------------------------------- */
  TARGET_FOCUS: 0.70,           // share of your push aimed at your mark
  SWIPE_MIN: 38,

  /* --- soundtrack: supplied menu and battle loops only -------------- */
  USE_AUDIO_FILES: true,
  TRACKS: {
    menu: { file: 'audio/neon-circuit.mp3', bpm: 112, fullLoop: true },
    battle: { file: 'audio/midnight-axle.mp3', bpm: 124, fullLoop: true }
  },
  MUSIC_GAIN: 0.44,
  REMOTE_SNAPSHOT_MS: 55
};

const AI_PROFILES = {
  rookie:    { label: 'Rookie', reaction: 0.25, jitter: 0.07, floor: 0.12, burst: 2, burstChance: 0.22, burstTempo: 0.58, beatSkill: 0.38, chargeChance: 0.08, chargeWindup: 0.80, chargePower: 1.00, ultDelay: 1.40, ultAggro: 0.05, power: 1.00, catchup: 0.88, mercy: 1.12, ramp: 0.00 },
  tactical:  { label: 'Tactical', reaction: 0.13, jitter: 0.035, floor: 0.07, burst: 4, burstChance: 0.52, burstTempo: 0.42, beatSkill: 0.74, chargeChance: 0.18, chargeWindup: 0.62, chargePower: 1.12, ultDelay: 0.55, ultAggro: 0.16, power: 1.08, catchup: 0.78, mercy: 0.98, ramp: 0.05 },
  elite:     { label: 'Elite', reaction: 0.085, jitter: 0.020, floor: 0.048, burst: 5, burstChance: 0.72, burstTempo: 0.34, beatSkill: 0.91, chargeChance: 0.28, chargeWindup: 0.46, chargePower: 1.25, ultDelay: 0.25, ultAggro: 0.30, power: 1.18, catchup: 0.70, mercy: 0.92, ramp: 0.10 },
  nightmare: { label: 'Nightmare', reaction: 0.058, jitter: 0.012, floor: 0.034, burst: 7, burstChance: 0.90, burstTempo: 0.26, beatSkill: 0.985, chargeChance: 0.38, chargeWindup: 0.34, chargePower: 1.45, ultDelay: 0.08, ultAggro: 1.00, power: 1.34, catchup: 0.60, mercy: 0.82, ramp: 0.18 }
};

/* ======================================================================= */
/* 2. DATA — elements, cores, and the fusion table                         */
/* ======================================================================= */
/* `dir` is the reading rotation for that seat, so text is upright for the
   person physically sitting on that edge of the phone. */
const ELEMENTS = [
  { key: 'blue',   name: 'ELECTRIC', rgb: [63, 169, 255],  hot: [190, 235, 255], dir: Math.PI },
  { key: 'red',    name: 'INFERNO',  rgb: [255, 77, 61],   hot: [255, 214, 170], dir: 0 },
  { key: 'green',  name: 'VERDANT',  rgb: [61, 255, 158],  hot: [210, 255, 235], dir: Math.PI / 2 },
  { key: 'purple', name: 'COSMIC',   rgb: [180, 107, 255], hot: [235, 210, 255], dir: -Math.PI / 2 }
];

const CORES = [
  { id: 'fire',   label: 'FIRE CORE',      glyph: '▲', rgb: [255, 138, 42] },
  { id: 'ice',    label: 'ICE CORE',       glyph: '❉', rgb: [102, 224, 255] },
  { id: 'bolt',   label: 'LIGHTNING CORE', glyph: '⚡', rgb: [255, 230, 77] },
  { id: 'shield', label: 'SHIELD CORE',    glyph: '✦', rgb: [125, 255, 138] }
];
const COREBY = {}; for (const c of CORES) COREBY[c.id] = c;

/* Ultimates are pure data. Keys are the held core ids sorted alphabetically.
     power   self tap-power multiplier for `dur`
     freeze  enemy pressure multiplier for `dur` (0 = frozen solid)
     lock    enemy combos reset on every tap for `dur`
     blind   fog over enemy zones for `dur`
     shield  immune to territory loss for `dur`
     reflect share of incoming enemy pressure converted to yours
     steal   instant territory taken from every rival
     drain   territory siphoned per second for `dur`                       */
const ULTS = {
  '':                     { name: 'SURGE',           rgb: [255, 255, 255], dur: 3.0, power: 1.8 },
  'fire':                 { name: 'FIREBRAND',       rgb: [255, 138, 42],  dur: 5.0, power: 2.4 },
  'ice':                  { name: 'FROSTBITE',       rgb: [102, 224, 255], dur: 4.0, freeze: 0.35 },
  'bolt':                 { name: 'SPARK STRIKE',    rgb: [255, 230, 77],  steal: 0.07 },
  'shield':               { name: 'AEGIS',           rgb: [125, 255, 138], dur: 5.0, shield: 1 },
  'fire+fire':            { name: 'INFERNO WAVE',    rgb: [255, 90, 20],   dur: 5.0, power: 3.2, steal: 0.04 },
  'fire+fire+fire':       { name: 'METEOR STORM',    rgb: [255, 60, 10],   dur: 6.0, power: 3.6, drain: 0.035 },
  'ice+ice':              { name: 'ABSOLUTE ZERO',   rgb: [140, 240, 255], dur: 3.5, freeze: 0 },
  'ice+ice+ice':          { name: 'ETERNAL WINTER',  rgb: [190, 250, 255], dur: 5.0, freeze: 0, shield: 1 },
  'bolt+bolt':            { name: 'CHAIN LIGHTNING', rgb: [255, 240, 120], steal: 0.13 },
  'bolt+bolt+bolt':       { name: 'THUNDER GOD',     rgb: [255, 255, 180], steal: 0.20, dur: 2.0, power: 2.0 },
  'shield+shield':        { name: 'BASTION',         rgb: [150, 255, 170], dur: 6.0, shield: 1, reflect: 0.6 },
  'shield+shield+shield': { name: 'FORTRESS',        rgb: [200, 255, 210], dur: 7.0, shield: 1, reflect: 1.0 },
  'fire+ice':             { name: 'STEAM BURST',     rgb: [210, 230, 255], dur: 3.0, blind: 1, power: 1.6 },
  'bolt+fire':            { name: 'PLASMA LANCE',    rgb: [255, 180, 60],  steal: 0.10, dur: 3.0, power: 2.2 },
  'bolt+ice':             { name: 'STATIC FIELD',    rgb: [180, 240, 255], dur: 3.5, lock: 1, freeze: 0.5 },
  'fire+shield':          { name: 'MAGMA ARMOR',     rgb: [255, 150, 90],  dur: 5.0, shield: 1, power: 2.4 },
  'ice+shield':           { name: 'GLACIER WALL',    rgb: [160, 255, 220], dur: 5.0, shield: 1, freeze: 0.4 },
  'bolt+shield':          { name: 'TESLA COIL',      rgb: [220, 255, 140], dur: 4.0, shield: 1, drain: 0.03 },
  'PRISM':                { name: 'PRISM',           rgb: [255, 200, 255], dur: 5.0, power: 2.6, freeze: 0.5, shield: 1, steal: 0.06 }
};

/* Three cores that aren't all-same and aren't all-different fall back to the
   dominant pair, boosted — so no combination ever feels like a dead end. */
function resolveUlt(cores) {
  const ids = cores.slice().sort();
  const key = ids.join('+');
  if (ULTS[key]) return { def: ULTS[key], boost: 1 };
  if (ids.length === 3) {
    const uniq = new Set(ids);
    if (uniq.size === 3) return { def: ULTS['PRISM'], boost: 1 };
    // a pair plus an odd one out
    const counts = {}; ids.forEach(i => counts[i] = (counts[i] || 0) + 1);
    const pairId = Object.keys(counts).find(k => counts[k] === 2);
    const pd = ULTS[pairId + '+' + pairId];
    if (pd) return { def: pd, boost: 1.25 };
  }
  return { def: ULTS[''], boost: 1 };
}

/* ======================================================================= */
/* 3. AUDIO SYSTEM v2                                                      */
/*    Fixed tempo (so the rhythm mechanic stays honest), layered            */
/*    arrangement that thickens with the battle, sidechain ducking, and a   */
/*    beat clock the gameplay reads from. Drop-in files override the synth. */
/* ======================================================================= */
class AudioSystem {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.voices = 0;
    this.musicOn = false;
    this.intensity = 0;
    this.phase = 0;
    this.bpm = CFG.BPM.casual;
    this.startTime = 0;
    this._next = 0;
    this._beat = 0;
    this.samples = {};
    this.buffers = {};      // track key -> decoded AudioBuffer
    this.loops = {};        // track key -> { start, end } in the decoded timeline
    this.node = null;       // the playing { src, gain, key }
    this.current = null;
    this.musicMode = 'menu';
    this.useFiles = false;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    this.master = this.ctx.createGain(); this.master.gain.value = 0.85;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -13; comp.ratio.value = 11; comp.attack.value = 0.003;
    this.master.connect(comp); comp.connect(this.ctx.destination);

    this.sfx = this.ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);

    // music bus, ducked by every kick (sidechain)
    this.duck = this.ctx.createGain(); this.duck.gain.value = 1;
    this.mus = this.ctx.createGain(); this.mus.gain.value = 0;
    this.mus.connect(this.duck); this.duck.connect(this.master);

    // per-layer gains, faded in as the match escalates
    this.layer = {};
    for (const k of ['bass', 'hat', 'arp', 'lead', 'pad']) {
      const g = this.ctx.createGain(); g.gain.value = 0; g.connect(this.mus);
      this.layer[k] = g;
    }
    this.layer.bass.gain.value = 1;

    const n = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, n, n);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;

    this._loadAssets();
    setInterval(() => this._schedule(), 35);
  }

  /* Loads the soundtrack. Bytes come either from an /audio folder (the
     Netlify build) or from base64 handed over on window.TAPWAR_AUDIO (the
     single-file build). Every failure is silent by design — a missing file
     just means the synth engine keeps the match scored. */
  async _loadAssets() {
    if (!CFG.USE_AUDIO_FILES) return;
    const inline = window.TAPWAR_AUDIO || {};

    const bytes = async (key, url) => {
      if (inline[key]) {
        const bin = atob(inline[key]);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return u8.buffer;
      }
      const r = await fetch(url, { cache: 'force-cache' });
      if (!r.ok) return null;
      return await r.arrayBuffer();
    };

    for (const [k, t] of Object.entries(CFG.TRACKS)) {
      try {
        const raw = await bytes(k, t.file);
        if (!raw) continue;
        const buf = await this.ctx.decodeAudioData(raw);
        this.buffers[k] = buf;
        this.loops[k] = this._findLoop(buf, t);
      } catch (e) { /* keep going — synth covers */ }
    }
    this.useFiles = !!this.buffers.battle;
    // A user gesture may request music while the MP3 is still decoding.
    if (this.musicOn && !this.node) this._crossfade(this.musicMode, 0.6);
  }

  /* MP3 decoders add a few milliseconds of encoder delay, and how much
     differs between browsers. Locating the first audible sample gives the
     true musical zero, so the loop stays welded to the beat grid everywhere.
     The length then comes from bars and bpm, never from the file duration. */
  _findLoop(buf, t) {
    const ch = buf.getChannelData(0);
    const lim = Math.min(ch.length, buf.sampleRate);   // search the first second
    let s = 0;
    while (s < lim && Math.abs(ch[s]) < 0.01) s++;
    const start = s / buf.sampleRate;
    if (t.fullLoop) return { start, end: Math.max(start + 0.25, buf.duration - 0.02) };
    const len = t.bars * 4 * 60 / t.bpm;
    return { start, end: Math.min(start + len, buf.duration) };
  }

  resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume(); }
  get ok() { return this.enabled && this.ctx && this.ctx.state === 'running'; }
  setEnabled(v) {
    this.enabled = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v ? 0.85 : 0, this.ctx.currentTime, 0.05);
  }

  /* ---- beat clock -------------------------------------------------- */
  /* Compensated for output latency so the beat you HEAR is the beat the
     game scores against. Falls back to a wall clock when audio is off. */
  get spb() { return 60 / this.bpm; }
  beatTime() {
    if (this.ctx) {
      const lat = this.ctx.outputLatency || this.ctx.baseLatency || 0;
      return this.ctx.currentTime - lat - this.startTime;
    }
    return (performance.now() / 1000) - this.startTime;
  }
  /* Distance in seconds to the nearest beat — the rhythm mechanic's input. */
  beatError() {
    const t = this.beatTime() / this.spb;
    const f = t - Math.floor(t);
    return Math.min(f, 1 - f) * this.spb;
  }
  beatPhase() {
    const t = this.beatTime() / this.spb;
    return t - Math.floor(t);
  }

  /* ---- primitive voices -------------------------------------------- */
  _osc(freq, dur, type, vol, bus, sweepTo, delay = 0) {
    if (!this.ok) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (sweepTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(bus || this.sfx);
    o.start(t); o.stop(t + dur + 0.02);
  }
  _hit(dur, vol, freq, delay = 0, lp, bus) {
    if (!this.ok) return;
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource(); s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = lp ? 'lowpass' : 'highpass'; f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(bus || this.sfx);
    s.start(t); s.stop(t + dur + 0.02);
  }
  _sample(key, vol, rate) {
    const b = this.samples[key];
    if (!b || !this.ok) return false;
    const s = this.ctx.createBufferSource(); s.buffer = b;
    s.playbackRate.value = rate || 1;
    const g = this.ctx.createGain(); g.gain.value = vol === undefined ? 1 : vol;
    s.connect(g); g.connect(this.sfx); s.start();
    return true;
  }

  /* ---- game sounds -------------------------------------------------- */
  tap(seat, mult, onBeat) {
    if (!this.ok || this.voices > 7) return;
    this.voices++; setTimeout(() => this.voices--, 65);
    // New tap sound: short metallic pulse with a soft low transient. It stays
    // readable under the soundtrack without the old sharp click fatigue.
    const base = [390, 292, 438, 330][seat % 4];
    const f = base * (1 + (mult - 1) * 0.08) * rand(0.985, 1.025);
    this._osc(f * 2.01, 0.045, 'sine', 0.085, null, f * 1.18);
    this._osc(f, 0.085, 'triangle', 0.105, null, f * 0.72);
    this._hit(0.032, 0.055, 3900);
    if (onBeat) { this._osc(f * 3, 0.12, 'sine', 0.095); this._hit(0.045, 0.075, 6200); }
  }
  comboUp(tier) {
    if (this._sample('combo', 0.7, 0.9 + tier * 0.12)) return;
    const root = [440, 587, 784][clamp(tier - 1, 0, 2)];
    [0, 0.055, 0.11].forEach((d, i) => this._osc(root * (1 + i * 0.26), 0.16, 'triangle', 0.16, null, null, d));
  }
  charge(power) {
    this._osc(120, 0.30, 'sawtooth', 0.20, null, 60 + power * 40);
    this._hit(0.24, 0.24, 700, 0, true);
  }
  chargeLoop() { this._osc(90, 0.14, 'sine', 0.07, null, 190); }
  ult(rgbSeed) {
    if (!this._sample('ult', 0.9)) {
      [0, 0.07, 0.14, 0.21].forEach((d, i) => this._osc(180 * (i + 1), 0.7, 'sawtooth', 0.16, null, 60 * (i + 1), d));
      this._osc(60, 1.1, 'sine', 0.4, null, 28);
    }
    this._hit(0.9, 0.3, 420, 0, true);
  }
  critical() { this._osc(880, 0.34, 'sawtooth', 0.22, null, 90); this._hit(0.30, 0.30, 900); }
  pickup() {
    [523, 659, 880, 1174].forEach((f, i) => this._osc(f, 0.2, 'triangle', 0.16, null, null, i * 0.05));
    this._hit(0.2, 0.14, 3000);
  }
  alarm() { this._osc(720, 0.18, 'square', 0.14, null, 520); this._osc(600, 0.18, 'square', 0.13, null, 420, 0.2); }
  heartbeat() { this._osc(58, 0.20, 'sine', 0.42, null, 34); this._osc(52, 0.24, 'sine', 0.34, null, 30, 0.17); }
  crack() { this._hit(0.5, 0.25, 400, 0, true); this._osc(120, 0.4, 'sawtooth', 0.14, null, 40); }
  explode() { if (!this._sample('explode', 0.8)) { this._hit(0.6, 0.3, 500, 0, true); this._osc(140, 0.5, 'sawtooth', 0.16, null, 40); } }
  victory() {
    [523, 659, 784, 1046, 1318].forEach((f, i) => {
      this._osc(f, 0.9, 'triangle', 0.2, null, null, i * 0.08);
      this._osc(f / 2, 1.0, 'sawtooth', 0.08, null, null, i * 0.08);
    });
    this._hit(1.2, 0.3, 500, 0, true);
  }
  countBeep(final) { this._osc(final ? 880 : 440, final ? 0.4 : 0.14, 'square', 0.2, null, final ? 1200 : null); }

  /* ---- music -------------------------------------------------------- */
  startMenuMusic() {
    this.init(); this.resume();
    this.musicMode = 'menu';
    this.musicOn = true;
    if (!this.ok) return;
    this.mus.gain.setTargetAtTime(CFG.MUSIC_GAIN * 0.78, this.ctx.currentTime, 0.25);
    this._crossfade('menu', 0.55);
  }

  startMusic(difficulty) {
    this.musicMode = 'battle';
    this.musicOn = true;
    this._beat = 0;
    this.current = null;
    if (!this.ok) { this.bpm = CFG.BPM[difficulty]; this.startTime = performance.now() / 1000; return; }
    if (this.useFiles) {
      this.mus.gain.setTargetAtTime(CFG.MUSIC_GAIN, this.ctx.currentTime, 0.3);
      this._crossfade('battle', 0.5);
    } else {
      this.bpm = CFG.BPM[difficulty];
      this.startTime = this.ctx.currentTime + 0.08;
      this._next = this.startTime;
      this.mus.gain.setTargetAtTime(0.36, this.ctx.currentTime, 0.5);
    }
  }

  /* Swaps tracks under the match. The incoming loop starts at its own beat 1
     and the beat clock re-anchors to it, so the rhythm mechanic follows the
     music that is actually rising — the outgoing track fades out beneath. */
  _crossfade(key, dur) {
    if (!this.ok || !this.buffers[key] || this.current === key) return;
    const t = this.ctx.currentTime + 0.06;
    const info = this.loops[key];

    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[key];
    src.loop = true;
    src.loopStart = info.start;
    src.loopEnd = info.end;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1, t + dur);
    src.connect(g); g.connect(this.mus);
    src.start(t, info.start);

    const old = this.node;
    if (old) {
      const gp = old.gain.gain;
      if (gp.cancelAndHoldAtTime) gp.cancelAndHoldAtTime(t);
      else { const v = Math.max(0.0001, gp.value); gp.cancelScheduledValues(t); gp.setValueAtTime(v, t); }
      gp.exponentialRampToValueAtTime(0.0001, t + dur * 1.25);
      try { old.src.stop(t + dur * 1.35); } catch (e) { /* already stopped */ }
    }

    this.node = { src, gain: g, key };
    this.current = key;
    this.bpm = CFG.TRACKS[key].bpm;
    this.startTime = t;
  }

  stopMusic() {
    this.musicOn = false;
    this.current = null;
    if (this.node) {
      const t = this.ctx.currentTime;
      const gp = this.node.gain.gain;
      if (gp.cancelAndHoldAtTime) gp.cancelAndHoldAtTime(t);
      gp.exponentialRampToValueAtTime(0.0001, t + 0.35);
      try { this.node.src.stop(t + 0.45); } catch (e) { }
      this.node = null;
    }
    if (this.ok) this.mus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
  }

  setIntensity(v, phase) {
    this.intensity = clamp(v, 0, 1);
    this.phase = phase;
    if (!this.ok || !this.musicOn) return;

    if (this.useFiles) return;

    const t = this.ctx.currentTime, T = 0.5;
    // arrangement thickens with the battle — tempo never changes, so the
    // rhythm mechanic stays learnable while the music still escalates
    this.layer.hat.gain.setTargetAtTime(0.85, t, T);
    this.layer.arp.gain.setTargetAtTime(phase >= 1 ? 0.8 : 0.25, t, T);
    this.layer.lead.gain.setTargetAtTime(phase >= 2 ? 0.9 : 0, t, T);
    this.layer.pad.gain.setTargetAtTime(phase >= 3 ? 1 : 0, t, T);
  }

  _schedule() {
    if (!this.musicOn || !this.ok || this.useFiles) return;
    const t = this.ctx.currentTime, spb = this.spb;
    if (this._next < t) this._next = t + 0.04;
    while (this._next < t + 0.16) {
      const at = this._next - t;
      const b = this._beat % 16;
      const L = this.layer;

      // kick + sidechain duck
      this._osc(92, 0.16, 'sine', 0.55, L.bass, 38, at);
      const dt = this._next;
      this.duck.gain.setValueAtTime(0.42, dt);
      this.duck.gain.linearRampToValueAtTime(1, dt + spb * 0.75);

      // bassline
      const scale = [0, 0, 3, 0, 5, 3, 7, 5, 0, 0, 3, 0, 8, 7, 5, 3];
      this._osc(55 * Math.pow(2, scale[b] / 12), spb * 0.92, 'sawtooth', 0.13, L.bass, null, at);

      // hats — doubled once the arrangement opens up
      this._hit(0.032, 0.09, 6500, at, false, L.hat);
      if (this.phase >= 1) this._hit(0.026, 0.06, 7600, at + spb / 2, false, L.hat);
      if (this.phase >= 2) { this._hit(0.02, 0.05, 8600, at + spb / 4, false, L.hat); this._hit(0.02, 0.05, 8600, at + spb * 0.75, false, L.hat); }

      // arp
      const arp = [12, 15, 19, 22, 19, 15][this._beat % 6];
      this._osc(110 * Math.pow(2, arp / 12), spb * 0.42, 'square', 0.07, L.arp, null, at);
      this._osc(110 * Math.pow(2, (arp + 5) / 12), spb * 0.42, 'square', 0.05, L.arp, null, at + spb / 2);

      // lead stab on the bar
      if (b % 4 === 0) this._osc(440 * Math.pow(2, scale[b] / 12), spb * 1.6, 'sawtooth', 0.09, L.lead, null, at);

      // alarm pad under FINAL ATTACK
      if (b % 8 === 0) this._osc(220, spb * 6, 'sawtooth', 0.07, L.pad, 208, at);

      this._next += spb;
      this._beat++;
    }
  }
}

/* ======================================================================= */
/* 4. SPRITES — pre-rendered glows (far cheaper than shadowBlur on mobile)  */
/* ======================================================================= */
const Sprites = {
  cache: new Map(),
  glow(rgb) {
    const k = rgb.join(',');
    let c = this.cache.get(k);
    if (c) return c;
    const S = 96;
    c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grd.addColorStop(0.00, rgba(rgb, 1));
    grd.addColorStop(0.10, rgba(rgb, 0.92));
    grd.addColorStop(0.28, rgba(rgb, 0.34));
    grd.addColorStop(0.60, rgba(rgb, 0.06));
    grd.addColorStop(1.00, rgba(rgb, 0));
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
    this.cache.set(k, c);
    return c;
  }
};

/* ======================================================================= */
/* 5. PARTICLE SYSTEM — pooled, with a z axis for depth                    */
/* ======================================================================= */
class ParticleSystem {
  constructor() {
    this.p = new Array(CFG.MAX_PARTICLES);
    for (let i = 0; i < CFG.MAX_PARTICLES; i++) {
      this.p[i] = { x: 0, y: 0, z: 1, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 1, rgb: null, kind: 0, drag: 0.97, grav: 0 };
    }
    this.n = 0;
    this.rings = new Array(CFG.MAX_RINGS);
    for (let i = 0; i < CFG.MAX_RINGS; i++) this.rings[i] = { x: 0, y: 0, r: 0, vr: 0, life: 0, max: 1, w: 3, rgb: null, sq: 1 };
    this.rn = 0;
    this.quality = 1;   // scaled down automatically on weak devices
    this.sq = 1;        // shockwave squash: 1 on the flat 2P field, <1 on the 4P disc
  }

  spawn(x, y, vx, vy, life, size, rgb, kind, drag, grav, z, vz) {
    if (this.n >= CFG.MAX_PARTICLES) return;
    const o = this.p[this.n++];
    o.x = x; o.y = y; o.vx = vx; o.vy = vy;
    o.life = o.max = life; o.size = size; o.rgb = rgb;
    o.kind = kind || 0; o.drag = drag === undefined ? 0.97 : drag; o.grav = grav || 0;
    o.z = z === undefined ? 1 : z; o.vz = vz || 0;
  }

  /* `sq` squashes the ring vertically — an ellipse reads as a ring lying flat
     on the arena floor rather than a flat circle stuck to the screen. */
  ring(x, y, r, vr, life, w, rgb, sq) {
    if (this.rn >= CFG.MAX_RINGS) return;
    const o = this.rings[this.rn++];
    o.x = x; o.y = y; o.r = r; o.vr = vr; o.life = o.max = life; o.w = w; o.rgb = rgb;
    o.sq = sq === undefined ? 1 : sq;
  }

  burst(x, y, rgb, count, speed, size, z) {
    count = Math.max(3, count * this.quality | 0);
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU), s = rand(speed * 0.35, speed);
      this.spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.35, 0.85), rand(size * 0.5, size), rgb, 0, 0.94, 0,
        z === undefined ? rand(0.6, 1.15) : z, rand(-0.25, 0.35));
    }
  }

  tapSpark(x, y, rgb, hot, power, onBeat) {
    const c = clamp((5 + power * 2) * this.quality, 3, 20) | 0;
    for (let i = 0; i < c; i++) {
      const a = rand(0, TAU), s = rand(70, 200 + power * 26);
      this.spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.25, 0.55), rand(3, 8 + power),
        i % 3 === 0 ? hot : rgb, 0, 0.90, 0, rand(0.8, 1.2), rand(-0.2, 0.5));
    }
    this.ring(x, y, 6, 210 + power * 26, 0.30, 3 + power * 0.5, hot, this.sq);
    if (onBeat) {
      // gold burst is the only place gold appears — it means one thing
      for (let i = 0; i < (6 * this.quality | 0); i++) {
        const a = rand(0, TAU);
        this.spawn(x, y, Math.cos(a) * rand(150, 320), Math.sin(a) * rand(150, 320), rand(0.3, 0.6), rand(4, 9),
          [255, 214, 92], 0, 0.90, 0, 1.15, 0.3);
      }
      this.ring(x, y, 10, 340, 0.36, 4, [255, 214, 92], this.sq);
    }
  }

  stream(x, y, tx, ty, rgb, amount) {
    for (let i = 0; i < amount; i++) {
      const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy) || 1;
      this.spawn(x + rand(-26, 26), y + rand(-26, 26), (dx / d) * rand(120, 300), (dy / d) * rand(120, 300),
        rand(0.3, 0.7), rand(2, 5), rgb, 1, 0.985, 0, rand(0.35, 0.7), rand(0.3, 0.8));
    }
  }

  explode(x, y, rgb, hot, scale) {
    this.burst(x, y, hot, 26 * scale | 0, 620 * scale, 11);
    this.burst(x, y, rgb, 34 * scale | 0, 420 * scale, 9);
    this.ring(x, y, 10, 470 * scale, 0.50, 8, hot, this.sq);
    this.ring(x, y, 4, 280 * scale, 0.72, 4, rgb, this.sq);
  }

  update(dt) {
    for (let i = 0; i < this.n; i++) {
      const o = this.p[i];
      o.life -= dt;
      if (o.life <= 0) { this.p[i] = this.p[--this.n]; this.p[this.n] = o; i--; continue; }
      o.vy += o.grav * dt;
      const d = Math.pow(o.drag, dt * 60);
      o.vx *= d; o.vy *= d;
      o.x += o.vx * dt; o.y += o.vy * dt;
      o.z += o.vz * dt;
      if (o.z < 0.05) o.z = 0.05;
    }
    for (let i = 0; i < this.rn; i++) {
      const o = this.rings[i];
      o.life -= dt;
      if (o.life <= 0) { this.rings[i] = this.rings[--this.rn]; this.rings[this.rn] = o; i--; continue; }
      o.r += o.vr * dt;
      o.vr *= Math.pow(0.93, dt * 60);
    }
  }

  draw(ctx) {
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.n; i++) {
      const o = this.p[i];
      const t = o.life / o.max;
      const s = o.size * (o.kind === 1 ? t * 1.2 + 0.25 : (0.30 + t * 0.85)) * 2.3 * (0.45 + o.z * 0.7);
      ctx.globalAlpha = t * t * clamp(o.z, 0.25, 1.2);
      ctx.drawImage(Sprites.glow(o.rgb), o.x - s, o.y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < this.rn; i++) {
      const o = this.rings[i];
      const t = o.life / o.max;
      ctx.strokeStyle = rgba(o.rgb, t * 0.85);
      ctx.lineWidth = o.w * t;
      ctx.save(); ctx.translate(o.x, o.y); ctx.scale(1, o.sq);
      ctx.beginPath(); ctx.arc(0, 0, o.r, 0, TAU); ctx.stroke();
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  clear() { this.n = 0; this.rn = 0; }
}

/* ======================================================================= */
/* 6. BLOOM — threshold + blur post-process                                */
/*    Downscale the frame, square it (multiply against itself) so only the  */
/*    highlights survive, blur that small buffer, then add it back. Cheap   */
/*    enough for phones, and it's what makes neon read as light rather      */
/*    than as coloured pixels.                                             */
/* ======================================================================= */
class Bloom {
  constructor() {
    this.a = document.createElement('canvas');
    this.b = document.createElement('canvas');
    this.actx = this.a.getContext('2d');
    this.bctx = this.b.getContext('2d');
    this.supported = typeof this.bctx.filter === 'string';
    this.enabled = this.supported;
    this.strength = 0.85;
  }
  resize(w, h) {
    this.w = Math.max(1, Math.round(w / 6));
    this.h = Math.max(1, Math.round(h / 6));
    this.a.width = this.b.width = this.w;
    this.a.height = this.b.height = this.h;
  }
  apply(ctx, src, W, H) {
    if (!this.enabled) return;
    const { actx, bctx, w, h } = this;
    actx.globalCompositeOperation = 'source-over';
    actx.clearRect(0, 0, w, h);
    actx.drawImage(src, 0, 0, w, h);
    // squaring the buffer against itself crushes midtones and keeps highlights
    actx.globalCompositeOperation = 'multiply';
    actx.drawImage(this.a, 0, 0);
    actx.globalCompositeOperation = 'source-over';

    bctx.clearRect(0, 0, w, h);
    bctx.filter = 'blur(3.5px)';
    bctx.drawImage(this.a, 0, 0);
    bctx.filter = 'none';

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = this.strength;
    ctx.drawImage(this.b, 0, 0, W, H);
    ctx.restore();
  }
}

/* ======================================================================= */
/* 7. FX — shake, zoom, flash, slow-mo, hitstop, haptics                   */
/* ======================================================================= */
class FX {
  constructor(flashEl) {
    this.flashEl = flashEl;
    this.shake = 0; this.sx = 0; this.sy = 0;
    this.zoom = 1; this.zoomV = 0;
    this.timeScale = 1; this.tsTarget = 1;
    this.hitstop = 0;
    this.vibrate = true;
  }
  kick(a) { this.shake = Math.min(CFG.MAX_SHAKE, this.shake + a * 0.24); }
  punch(a) { this.zoomV += a; }
  /* A few frames of frozen time on a big hit. The single cheapest trick for
     making an impact feel heavy. */
  stop(sec) { this.hitstop = Math.max(this.hitstop, sec); }
  flash(color, alpha, ms) {
    const e = this.flashEl;
    e.style.background = color;
    e.style.transition = 'none';
    e.style.opacity = alpha;
    requestAnimationFrame(() => { e.style.transition = `opacity ${ms}ms ease-out`; e.style.opacity = 0; });
  }
  slowmo(scale, back) { this.timeScale = scale; this.tsTarget = back === undefined ? 1 : back; }
  buzz(p) { if (this.vibrate && navigator.vibrate) { try { navigator.vibrate(p); } catch (e) { } } }
  update(dt) {
    this.shake *= Math.pow(0.76, dt * 60);
    if (this.shake < 0.15) this.shake = 0;
    this.sx = rand(-1, 1) * this.shake;
    this.sy = rand(-1, 1) * this.shake;
    this.zoomV += (1 - this.zoom) * 26 * dt;
    this.zoomV *= Math.pow(0.80, dt * 60);
    this.zoom = clamp(this.zoom + this.zoomV * dt, 0.985, 1.045);
    this.timeScale += (this.tsTarget - this.timeScale) * Math.min(1, 3 * dt);
  }
  reset() { this.shake = 0; this.zoom = 1; this.zoomV = 0; this.timeScale = this.tsTarget = 1; this.hitstop = 0; }
}

/* ======================================================================= */
/* 8. PLAYER                                                               */
/* ======================================================================= */
class Player {
  constructor(seat) {
    this.seat = seat;
    this.el = ELEMENTS[seat];
    this.baseRgb = this.el.rgb.slice();
    this.baseHot = this.el.hot.slice();
    this.rgb = this.baseRgb.slice();
    this.hot = this.baseHot.slice();
    this.name = 'PLAYER ' + (seat + 1);
    this.wins = 0;
    this.reset(0.5);
  }

  setElement(element) {
    const dir = this.el.dir;
    this.el = { ...element, dir };
    this.baseRgb = element.rgb.slice();
    this.baseHot = element.hot.slice();
    this.rgb = this.baseRgb.slice();
    this.hot = this.baseHot.slice();
  }

  reset(territory) {
    this.rgb = this.baseRgb.slice();
    this.hot = this.baseHot.slice();
    this.territory = territory;
    this.peak = territory;
    this.pressure = 0;
    this.combo = 0; this.comboTimer = 0; this.mult = 1; this.tier = 0;
    this.taps = 0; this.maxCombo = 0; this.onBeatHits = 0; this.ultsFired = 0;
    this.groove = 0;
    this.cores = [];
    this.ultGauge = 0; this.ultReady = false;
    this.ult = null; this.ultTimer = 0;
    this.ultColorTimer = 0;
    this.fire = 0; this.ice = 0; this.shield = 0; this.lock = 0; this.blind = 0; this.reflect = 0;
    this.drain = 0; this.drainTimer = 0;
    this.lastStand = 0; this.lsCooldown = 0;
    this.pulse = 0; this.hitFlash = 0;
    this.crystalClaim = 0;
    this.target = -1;
    this.holdT = 0; this.holdX = 0; this.holdY = 0;
    this.rateWindow = [];
  }

  /* Rate limiter — a human thumb tops out well under this; a script does not. */
  allowTap(now) {
    const w = this.rateWindow;
    while (w.length && now - w[0] > 1) w.shift();
    if (w.length >= CFG.TAP_RATE_CAP) return false;
    w.push(now);
    return true;
  }

  powerFor(onBeat) {
    let p = this.mult;
    if (onBeat) p *= CFG.ONBEAT_POWER;
    p *= 1 + this.groove * CFG.GROOVE_BONUS;
    if (this.fire > 0) p *= 1.7;
    if (this.ult && this.ult.power) p *= this.ult.power;
    if (this.lastStand > 0) p *= CFG.LAST_STAND_POWER;
    return p;
  }

  /* Adds power to pressure and to the ult gauge. Returns the combo tier if
     the player just crossed one. */
  strike(power) {
    this.pressure = Math.min(CFG.PRESSURE_CAP, this.pressure + power);
    if (!this.ultReady) {
      this.ultGauge += power;
      if (this.ultGauge >= CFG.ULT_NEED) { this.ultGauge = CFG.ULT_NEED; this.ultReady = true; return -1; }
    }
    this.pulse = 1;
    return 0;
  }

  tap(onBeat, powerScale = 1) {
    this.taps++;
    if (onBeat) this.onBeatHits++;
    this.groove += ((onBeat ? 1 : 0) - this.groove) * CFG.GROOVE_RISE;
    if (this.lock > 0) { this.combo = 0; this.mult = 1; this.tier = 0; }
    else this.combo++;
    this.comboTimer = CFG.COMBO_WINDOW;
    this.maxCombo = Math.max(this.maxCombo, this.combo);

    const before = this.tier;
    let t = 0;
    if (this.combo >= 50) { this.mult = 5; t = 3; }
    else if (this.combo >= 25) { this.mult = 3; t = 2; }
    else if (this.combo >= 10) { this.mult = 2; t = 1; }
    else { this.mult = 1; t = 0; }
    this.tier = t;

    const power = this.powerFor(onBeat) * powerScale;
    const ready = this.strike(power);
    return { tierUp: t > before ? t : 0, ultReady: ready === -1, power };
  }

  addCore(id) {
    this.cores.push(id);
    if (this.cores.length > CFG.ULT_SLOTS) this.cores.shift();
  }

  update(dt) {
    this.pressure *= Math.exp(-CFG.PRESSURE_DECAY * dt);
    this.pulse *= Math.pow(0.86, dt * 60);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 2.6);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) { this.combo = 0; this.mult = 1; this.tier = 0; }
      this.groove = Math.max(0, this.groove - CFG.GROOVE_DECAY * dt * 0.3);
    } else {
      this.groove = Math.max(0, this.groove - CFG.GROOVE_DECAY * dt);
    }
    this.fire = Math.max(0, this.fire - dt);
    this.ice = Math.max(0, this.ice - dt);
    this.shield = Math.max(0, this.shield - dt);
    this.lock = Math.max(0, this.lock - dt);
    this.blind = Math.max(0, this.blind - dt);
    this.lastStand = Math.max(0, this.lastStand - dt);
    this.lsCooldown = Math.max(0, this.lsCooldown - dt);
    if (this.ultTimer > 0) {
      this.ultTimer -= dt;
      if (this.ultTimer <= 0) { this.ult = null; this.reflect = 0; }
    }
    if (this.ultColorTimer > 0) {
      this.ultColorTimer -= dt;
      if (this.ultColorTimer <= 0) { this.rgb = this.baseRgb.slice(); this.hot = this.baseHot.slice(); }
    }
    this.peak = Math.max(this.peak, this.territory);
  }

  get effective() {
    let e = this.pressure;
    if (this.ice > 0) e *= this.iceFactor === undefined ? 0.45 : this.iceFactor;
    return e;
  }
}

/* ======================================================================= */
/* 9. ARENA — layout, perspective anchors, directional territory sim       */
/* ======================================================================= */
class Arena {
  constructor() { this.W = 0; this.H = 0; this.zones = []; }

  resize(w, h) { this.W = w; this.H = h; }

  layout(players, mode) {
    const W = this.W, H = this.H;
    this.zones = [];
    if (mode === 2) {
      const t = players[0].territory;
      this.frontY = H * t;
      const hit = H * clamp(t, CFG.MIN_ZONE, 1 - CFG.MIN_ZONE);
      this.hitY = hit;
      this.zones.push({ x: 0, y: 0, w: W, h: hit, edge: 'top' });
      this.zones.push({ x: 0, y: hit, w: W, h: H - hit, edge: 'bottom' });
      // the vanishing point sits ON the frontline: the horizon moves as the
      // battle moves, so winning literally expands your world
      this.vpx = W / 2; this.vpy = this.frontY;
      this.arenaX = W / 2;
      this.arenaY = clamp(this.frontY, H * 0.22, H * 0.78);
      this.coreR = Math.min(W, H) * 0.11;
    } else {
      const band = Math.min(H * 0.27, W * 0.62);
      const midY = band, midH = H - band * 2;
      const side = W * 0.30;
      this.zones.push({ x: 0, y: 0, w: W, h: band, edge: 'top' });
      this.zones.push({ x: 0, y: H - band, w: W, h: band, edge: 'bottom' });
      this.zones.push({ x: 0, y: midY, w: side, h: midH, edge: 'left' });
      this.zones.push({ x: W - side, y: midY, w: side, h: midH, edge: 'right' });
      this.vpx = W / 2; this.vpy = H / 2;
      this.arenaX = W / 2; this.arenaY = H / 2;
      this.coreR = Math.min(W - side * 2, midH) * 0.55;
    }
  }

  hitTest(x, y, mode) {
    for (let i = 0; i < (mode === 2 ? 2 : 4); i++) {
      const z = this.zones[i];
      if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) return i;
    }
    return -1;   // the central arena in 4P belongs to nobody
  }

  /* Where a player's ULT orb sits: pushed toward that player's own edge so
     reaching it costs a beat of tapping tempo. */
  orbPos(i, mode) {
    const z = this.zones[i];
    if (!z) return { x: 0, y: 0 };
    const R = CFG.ULT_ORB_R;
    switch (z.edge) {
      case 'top': {
        // 76px keeps the orb clear of the in-game top bar, even for a player
        // squeezed down to their minimum strip
        const off = clamp(z.h * 0.30, 30, 96);
        return { x: z.x + z.w * 0.5, y: Math.max(76, Math.min(z.y + off, z.y + z.h - R)) };
      }
      case 'bottom': {
        const off = clamp(z.h * 0.30, 30, 96);
        return { x: z.x + z.w * 0.5, y: Math.max(z.y + R, z.y + z.h - off) };
      }
      case 'left':   return { x: z.x + Math.min(50, z.w * 0.36), y: z.y + z.h * 0.5 };
      default:       return { x: z.x + z.w - Math.min(50, z.w * 0.36), y: z.y + z.h * 0.5 };
    }
  }

  wedges(players) {
    const order = [0, 3, 1, 2];   // clockwise from "up": P1, P4, P2, P3
    let a = -Math.PI / 2 - players[0].territory * Math.PI;
    const out = [];
    for (const i of order) {
      const w = players[i].territory * TAU;
      out[i] = { a0: a, a1: a + w };
      a += w;
    }
    return out;
  }

  /* Directional pressure. Each player's push is split across rivals: mostly
     onto their mark if they have one. The exchange is antisymmetric, so the
     shares always still total 1 and 4P becomes political — everyone can
     gang up on whoever is running away with it. */
  simulate(players, mode, dt, rate) {
    const n = mode === 2 ? 2 : 4;
    if (n === 4) rate *= CFG.RATE_4P;

    const w = [];
    for (let i = 0; i < n; i++) {
      w[i] = [];
      const p = players[i];
      const hasMark = n > 2 && p.target >= 0 && p.target < n && p.target !== i;
      for (let j = 0; j < n; j++) {
        if (j === i) { w[i][j] = 0; continue; }
        if (hasMark) w[i][j] = j === p.target ? CFG.TARGET_FOCUS : (1 - CFG.TARGET_FOCUS) / (n - 2);
        else w[i][j] = 1 / (n - 1);
      }
    }

    const delta = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        // reflect turns part of an incoming push back onto the attacker
        const ei = players[i].effective * (1 + (players[i].reflect || 0) * 0);
        const ej = players[j].effective;
        let flow = (ei * w[i][j] - ej * w[j][i]) * rate * dt;
        if (flow < 0 && players[i].reflect > 0) flow *= (1 - players[i].reflect);
        if (flow > 0 && players[j].reflect > 0) flow *= (1 - players[j].reflect);
        delta[i] += flow; delta[j] -= flow;
      }
    }

    for (let i = 0; i < n; i++) {
      const p = players[i];
      let d = delta[i];
      if (d < 0 && p.shield > 0) d = 0;
      if (d < -0.0004) p.hitFlash = Math.min(1, p.hitFlash + 0.06);
      p.territory += d;
    }

    let total = 0;
    for (let i = 0; i < n; i++) { players[i].territory = Math.max(0, players[i].territory); total += players[i].territory; }
    if (total <= 0) for (let i = 0; i < n; i++) players[i].territory = 1 / n;
    else for (let i = 0; i < n; i++) players[i].territory /= total;
  }
}

/* ======================================================================= */
/* 10. CRYSTAL SYSTEM                                                      */
/* ======================================================================= */
class CrystalSystem {
  constructor(game) { this.g = game; this.active = null; this.timer = 0; }
  reset(interval) { this.active = null; this.interval = interval; this.timer = interval * 0.7; }

  update(dt) {
    if (this.active) {
      this.active.life -= dt; this.active.spin += dt * 2.2;
      if (this.active.life <= 0) this._fizzle();
      return;
    }
    this.timer -= dt;
    if (this.timer <= 0) this.spawn();
  }

  spawn() {
    const type = pick(CORES);
    this.active = { type, life: CFG.CRYSTAL_LIFE, spin: 0 };
    this.timer = this.interval;
    for (const p of this.g.active) p.crystalClaim = 0;
    const { arenaX: x, arenaY: y } = this.g.arena;
    this.g.ps.ring(x, y, 8, 500, 0.7, 5, type.rgb, 0.62);
    this.g.ps.burst(x, y, type.rgb, 26, 300, 8);
    this.g.ui.announce(type.label, `rgb(${type.rgb.join(',')})`);
    this.g.audio.alarm();
    this.g.fx.buzz(30);
  }

  claim(player, power) {
    if (!this.active) return;
    player.crystalClaim += power * 0.45;
    if (player.crystalClaim >= this.g.crystalNeed) this._capture(player);
  }

  _capture(p) {
    const c = this.active; this.active = null;
    const g = this.g;
    const { arenaX: x, arenaY: y } = g.arena;
    p.addCore(c.type.id);
    g.ps.explode(x, y, c.type.rgb, p.hot, 1.5);
    g.fx.kick(18); g.fx.punch(0.09); g.fx.stop(0.05);
    g.fx.flash(`rgb(${c.type.rgb.join(',')})`, 0.30, 260);
    g.fx.buzz([0, 40, 30, 60]);
    g.audio.pickup();
    const held = p.cores.map(id => COREBY[id].glyph).join(' ');
    g.ui.announce(p.name + '   ' + held, `rgb(${p.rgb.join(',')})`);
  }

  _fizzle() {
    const { arenaX: x, arenaY: y } = this.g.arena;
    this.g.ps.burst(x, y, [140, 150, 170], 14, 160, 6);
    this.active = null;
  }
}

/* ======================================================================= */
/* 11. RENDERER                                                            */
/* ======================================================================= */
class Renderer {
  constructor(canvas, game) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.g = game;
    this.dpr = 1;
    this.t = 0;
    this.bloom = new Bloom();
    this.cracks = [];
    this.emblems = new Image();
    this.emblems.src = 'assets/element-emblems.png';
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.c.width = Math.round(w * this.dpr);
    this.c.height = Math.round(h * this.dpr);
    this.c.style.width = w + 'px';
    this.c.style.height = h + 'px';
    this.W = w; this.H = h;
    this.g.arena.resize(w, h);
    this.bloom.resize(this.c.width, this.c.height);
    this._buildCracks();
    this._buildStars();
  }

  _buildStars() {
    this.stars = [];
    const count = Math.round((this.W * this.H) / 11000);
    for (let i = 0; i < count; i++) {
      this.stars.push({
        x: Math.random() * this.W, y: Math.random() * this.H,
        r: rand(0.5, 1.9), p: Math.random() * TAU, s: rand(0.4, 1.5),
        depth: rand(0.2, 1)          // drives parallax against camera shake
      });
    }
  }

  _buildCracks() {
    this.cracks = [];
    const len = Math.max(this.W, this.H);
    for (let i = 0; i < 7; i++) {
      const pts = [{ x: 0, y: 0 }];
      let a = rand(0, TAU), x = 0, y = 0;
      for (let s = 0; s < 7; s++) {
        a += rand(-0.6, 0.6);
        const d = len * rand(0.07, 0.16);
        x += Math.cos(a) * d; y += Math.sin(a) * d;
        pts.push({ x, y });
      }
      this.cracks.push(pts);
    }
  }

  /* ---- frame -------------------------------------------------------- */
  draw(dt) {
    const ctx = this.ctx, g = this.g;
    this.t += dt;
    const W = this.W, H = this.H;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const z = g.fx.zoom;
    ctx.translate(W / 2 + g.fx.sx, H / 2 + g.fx.sy);
    ctx.scale(z, z);
    ctx.translate(-W / 2, -H / 2);

    this._background();
    if (g.state === 'menu') { this._ambient(); this._post(); return; }

    if (g.mode === 2) this._draw2P(); else this._draw4P();

    this._drawUltimateVfx();
    if (g.phase >= 1 || g.timePhase >= 1) this._danger();
    g.ps.draw(ctx);
    if (g.phase >= 3 || g.timePhase >= 2) this._drawCracks();
    this._drawCrystal();
    this._drawBlind();
    this._drawHUD();
    this._post();
  }

  _post() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.bloom.apply(ctx, this.c, this.c.width, this.c.height);
  }

  _background() {
    const ctx = this.ctx, g = this.g, W = this.W, H = this.H;
    // gradients are rebuilt only when the darkness bucket actually changes —
    // constructing them every frame is a real cost on software renderers
    const bucket = Math.round(g.intensity * 12);
    const timePhase = g.timePhase || 0;
    if (this._bgKey !== bucket + ':' + timePhase + ':' + H) {
      this._bgKey = bucket + ':' + timePhase + ':' + H;
      const dark = lerp(1, 0.40, bucket / 12);
      const base = ctx.createLinearGradient(0, 0, 0, H);
      const violet = timePhase === 1 ? 18 : timePhase >= 2 ? 34 : 0;
      const crimson = timePhase >= 2 ? 20 : 0;
      base.addColorStop(0, `rgb(${8 * dark + crimson | 0},${8 * dark | 0},${26 * dark + violet | 0})`);
      base.addColorStop(0.5, `rgb(${4 * dark + crimson * .45 | 0},${5 * dark | 0},${17 * dark + violet * .62 | 0})`);
      base.addColorStop(1, `rgb(${8 * dark + crimson | 0},${7 * dark | 0},${22 * dark + violet | 0})`);
      this._bgGrad = base;
    }
    ctx.fillStyle = this._bgGrad; ctx.fillRect(0, 0, W, H);

    // parallax starfield — deeper stars move less under camera shake
    ctx.globalCompositeOperation = 'lighter';
    const sx = g.fx.sx, sy = g.fx.sy;
    for (const s of this.stars) {
      const a = (0.16 + 0.24 * (0.5 + 0.5 * Math.sin(this.t * s.s + s.p))) * (1 - g.intensity * 0.4) * s.depth;
      ctx.fillStyle = `rgba(150,190,255,${a})`;
      const px = s.x - sx * (1 - s.depth) * 1.6;
      const py = (s.y + this.t * 6 * s.s) % H - sy * (1 - s.depth) * 1.6;
      const r = s.r * s.depth;
      ctx.fillRect(px, py, r, r);
    }
    ctx.globalCompositeOperation = 'source-over';

    // The leader's colour washes the arena — but only up to DOMINATION, where
    // the danger overlay takes over. Two full-screen fills is one too many.
    if (g.leader && g.intensity > 0 && g.phase < 2) {
      const key = g.leader.seat + ':' + Math.round(g.intensity * 10) + ':' + H;
      if (this._wKey !== key) {
        this._wKey = key;
        const k = Math.round(g.intensity * 10) / 10;
        const grd = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
        grd.addColorStop(0, rgba(g.leader.rgb, 0.02 + k * 0.10));
        grd.addColorStop(1, rgba(g.leader.rgb, 0.02 + k * 0.28));
        this._wGrad = grd;
      }
      ctx.fillStyle = this._wGrad; ctx.fillRect(0, 0, W, H);
    }
  }

  _ambient() {
    const g = this.g;
    if (Math.random() < 0.25) {
      g.ps.spawn(rand(0, this.W), this.H + 10, rand(-8, 8), rand(-26, -10),
        rand(3, 6), rand(2, 5), pick(ELEMENTS).rgb, 1, 0.999, 0, rand(0.4, 1.1), 0);
    }
    g.ps.draw(this.ctx);
  }

  /* ---- energy grid ---------------------------------------------------- */
  /* A flat square lattice that drifts faster the harder its owner is
     pushing. The depth in the scene comes from the horizon glow, the
     bloom and the particle z-axis — the grid stays square so the
     battlefield reads as a clean surface rather than a sunburst. */
  _floor(x, y, w, h, p, speed) {
    const ctx = this.ctx;
    if (h <= 2 || w <= 2) return;
    const step = 44;
    const off = (this.t * (14 + p.pressure * 8) * speed) % step;

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.strokeStyle = rgba(p.rgb, 0.09 + Math.min(0.16, p.pressure * 0.018));
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = x - step; gx < x + w + step; gx += step) { ctx.moveTo(gx + off, y); ctx.lineTo(gx + off, y + h); }
    for (let gy = y - step; gy < y + h + step; gy += step) { ctx.moveTo(x, gy + off); ctx.lineTo(x + w, gy + off); }
    ctx.stroke();
    ctx.restore();
  }

  /* ---- 2 PLAYER ------------------------------------------------------ */
  _draw2P() {
    const ctx = this.ctx, g = this.g, W = this.W, H = this.H;
    const p1 = g.players[0], p2 = g.players[1];
    const A = g.arena, y = A.frontY;

    this._field(0, 0, W, y, p1, 1);
    this._field(0, y, W, H - y, p2, -1);
    this._floor(0, 0, W, y, p1, 1);
    this._floor(0, y, W, H - y, p2, 1);

    if (p1.pressure > 0.2 && Math.random() < 0.8) g.ps.stream(rand(0, W), rand(0, Math.max(20, y)), W / 2, y, p1.rgb, 1);
    if (p2.pressure > 0.2 && Math.random() < 0.8) g.ps.stream(rand(0, W), rand(y, H), W / 2, y, p2.rgb, 1);

    // the frontline: a hot horizon that bows toward whoever is losing ground
    const dominant = p1.effective >= p2.effective ? p1 : p2;
    const power = Math.abs(p1.effective - p2.effective);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const hgt = 30 + power * 7 + Math.sin(this.t * 12) * 4;
    const band = ctx.createLinearGradient(0, y - hgt, 0, y + hgt);
    band.addColorStop(0.00, rgba(dominant.rgb, 0));
    band.addColorStop(0.42, rgba(dominant.rgb, 0.26));
    band.addColorStop(0.50, rgba(dominant.hot, 0.58));
    band.addColorStop(0.58, rgba(dominant.rgb, 0.26));
    band.addColorStop(1.00, rgba(dominant.rgb, 0));
    ctx.fillStyle = band;
    ctx.fillRect(0, y - hgt, W, hgt * 2);

    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = rgba(dominant.hot, 0.95);
    ctx.beginPath();
    for (let x = 0; x <= W; x += 12) {
      const n = Math.sin(x * 0.05 + this.t * 7) * 3 + Math.sin(x * 0.017 - this.t * 4) * (4 + power);
      x === 0 ? ctx.moveTo(x, y + n) : ctx.lineTo(x, y + n);
    }
    ctx.stroke();
    ctx.restore();

    this._zoneFloor(p1, p2);
  }

  _zoneFloor(p1, p2) {
    const ctx = this.ctx, g = this.g, W = this.W;
    const hy = g.arena.hitY, fy = g.arena.frontY;
    if (Math.abs(hy - fy) < 4) return;
    const loser = fy > hy ? p2 : p1;
    ctx.save();
    ctx.setLineDash([10, 9]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = rgba(loser.hot, 0.35 + 0.35 * Math.abs(Math.sin(this.t * 5)));
    ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(W, hy); ctx.stroke();
    ctx.restore();
  }

  _field(x, y, w, h, p, dir) {
    if (h <= 0) return;
    const ctx = this.ctx;
    const edge = dir > 0 ? y + h : y;
    const grd = ctx.createLinearGradient(0, dir > 0 ? y : y + h, 0, edge);
    const heat = Math.min(0.34, p.pressure * 0.028) + (p.lastStand > 0 ? 0.12 : 0);
    grd.addColorStop(0.00, rgba(p.rgb, 0.05));
    grd.addColorStop(0.55, rgba(p.rgb, 0.09 + heat * 0.40));
    grd.addColorStop(0.88, rgba(p.rgb, 0.18 + heat * 0.85));
    grd.addColorStop(1.00, rgba(p.hot, 0.20 + heat * 0.8));
    ctx.fillStyle = grd;
    ctx.fillRect(x, y, w, h);
    if (p.hitFlash > 0.01) { ctx.fillStyle = `rgba(255,60,50,${p.hitFlash * 0.13})`; ctx.fillRect(x, y, w, h); }
    if (p.lastStand > 0) this._lastStandFrame(x, y, w, h);
  }

  _lastStandFrame(x, y, w, h) {
    const ctx = this.ctx;
    const a = 0.35 + 0.45 * Math.abs(Math.sin(this.t * 8));
    ctx.save();
    ctx.strokeStyle = `rgba(255,60,50,${a})`;
    ctx.lineWidth = 5;
    ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
    ctx.restore();
  }

  /* ---- 4 PLAYER: a disc lying on the floor, not a flat pie ----------- */
  _draw4P() {
    const ctx = this.ctx, g = this.g;
    const A = g.arena, cx = A.arenaX, cy = A.arenaY, R = A.coreR;
    const SQ = 0.56;                       // vertical squash = viewing angle
    const LIFT = R * 0.22;                 // extruded thickness

    for (let i = 0; i < 4; i++) {
      const p = g.players[i], z = A.zones[i];
      const a = 0.06 + Math.min(0.30, p.pressure * 0.030) + (p.lastStand > 0 ? 0.14 : 0);
      const outward = (i === 0 || i === 2);
      const grd = ctx.createLinearGradient(z.x, z.y, z.x + (i > 1 ? z.w : 0), z.y + (i > 1 ? 0 : z.h));
      grd.addColorStop(outward ? 0 : 1, rgba(p.hot, a));
      grd.addColorStop(outward ? 1 : 0, rgba(p.rgb, 0.02));
      ctx.fillStyle = grd; ctx.fillRect(z.x, z.y, z.w, z.h);
      this._floor(z.x, z.y, z.w, z.h, p, 0.8);
      if (p.hitFlash > 0.01) { ctx.fillStyle = `rgba(255,60,50,${p.hitFlash * 0.15})`; ctx.fillRect(z.x, z.y, z.w, z.h); }
      if (p.lastStand > 0) this._lastStandFrame(z.x, z.y, z.w, z.h);

      if (p.pressure > 0.2) {
        const ang = [-Math.PI / 2, Math.PI / 2, Math.PI, 0][i];
        const sx = cx + Math.cos(ang) * (R + 60), sy = cy + Math.sin(ang) * (R + 60) * SQ;
        if (Math.random() < 0.85) g.ps.stream(sx, sy, cx, cy, p.rgb, 1);
      }
    }

    // floor plate under the disc
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(1, SQ);
    const floor = ctx.createRadialGradient(0, 0, R * 0.2, 0, 0, R * 2.1);
    floor.addColorStop(0, 'rgba(20,30,54,.95)');
    floor.addColorStop(1, 'rgba(4,7,16,0)');
    ctx.fillStyle = floor;
    ctx.beginPath(); ctx.arc(0, 0, R * 2.1, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(140,190,255,.10)';
    ctx.lineWidth = 1;
    for (let k = 1; k <= 4; k++) { ctx.beginPath(); ctx.arc(0, 0, R * (0.34 * k + 0.20), 0, TAU); ctx.stroke(); }
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU + this.t * 0.15;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5);
      ctx.lineTo(Math.cos(a) * R * 1.5, Math.sin(a) * R * 1.5);
      ctx.stroke();
    }
    ctx.restore();

    const wedges = A.wedges(g.players);

    // extruded side wall — drawn first, darker, offset down
    ctx.save();
    ctx.translate(cx, cy + LIFT); ctx.scale(1, SQ);
    for (let i = 0; i < 4; i++) {
      const p = g.players[i], wd = wedges[i];
      if (!wd || wd.a1 - wd.a0 < 0.001) continue;
      const rr = R * (0.9 + Math.min(0.16, p.pressure * 0.020));
      ctx.fillStyle = rgba(mix(p.rgb, [0, 0, 0], 0.55), 0.9);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, rr, wd.a0, wd.a1); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    // the lit top face
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(1, SQ);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 4; i++) {
      const p = g.players[i], wd = wedges[i];
      if (!wd || wd.a1 - wd.a0 < 0.001) continue;
      const rr = R * (0.9 + 0.06 * Math.sin(this.t * 5 + i) + Math.min(0.16, p.pressure * 0.020));
      const grd = ctx.createRadialGradient(0, 0, R * 0.12, 0, 0, R);
      grd.addColorStop(0, rgba(p.hot, 0.85));
      grd.addColorStop(0.55, rgba(p.rgb, 0.45));
      grd.addColorStop(1, rgba(p.rgb, 0.12));
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, rr, wd.a0, wd.a1); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = rgba(p.hot, 0.85);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, rr, wd.a0, wd.a1); ctx.stroke();
    }
    ctx.restore();

    // the column of light rising from the core
    const lead = g.leader || g.players[0];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const col = ctx.createLinearGradient(cx, cy - R * 1.6, cx, cy + R * 0.4);
    col.addColorStop(0, rgba(lead.hot, 0));
    col.addColorStop(1, rgba(lead.hot, 0.18 + 0.08 * Math.sin(this.t * 6)));
    ctx.fillStyle = col;
    ctx.fillRect(cx - R * 0.26, cy - R * 1.6, R * 0.52, R * 2.0);
    ctx.globalAlpha = 0.20 + 0.10 * Math.sin(this.t * 6);
    const s = R * 0.40;
    ctx.drawImage(Sprites.glow(lead.hot), cx - s, cy - s * SQ, s * 2, s * 2 * SQ);
    ctx.restore();

    // target arrows — who is aiming at whom
    for (let i = 0; i < 4; i++) {
      const p = g.players[i];
      if (p.target < 0 || p.target > 3 || p.target === i) continue;
      const from = A.orbPos(i, 4), to = A.orbPos(p.target, 4);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(p.rgb, 0.22 + 0.14 * Math.sin(this.t * 7 + i));
      ctx.lineWidth = 2; ctx.setLineDash([6, 10]);
      ctx.lineDashOffset = -this.t * 40;
      ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
      ctx.restore();
    }
  }

  /* ---- fog from STEAM BURST ----------------------------------------- */
  _drawBlind() {
    const ctx = this.ctx, g = this.g;
    for (let i = 0; i < g.active.length; i++) {
      const p = g.players[i];
      if (p.blind <= 0) continue;
      const z = g.arena.zones[i];
      if (!z) continue;
      const a = Math.min(0.82, p.blind * 0.5);
      ctx.save();
      ctx.beginPath(); ctx.rect(z.x, z.y, z.w, z.h); ctx.clip();
      ctx.fillStyle = `rgba(220,235,255,${a * 0.5})`;
      ctx.fillRect(z.x, z.y, z.w, z.h);
      ctx.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 7; k++) {
        const bx = z.x + ((k * 97 + this.t * 40) % (z.w + 200)) - 100;
        const by = z.y + ((k * 53 + this.t * 22) % (z.h + 200)) - 100;
        const r = 70 + k * 12;
        ctx.globalAlpha = a * 0.30;
        ctx.drawImage(Sprites.glow([210, 230, 255]), bx - r, by - r, r * 2, r * 2);
      }
      ctx.restore();
    }
  }

  _drawEmblem(id, x, y, size, alpha = 1) {
    const img = this.emblems;
    if (!img.complete || !img.naturalWidth) return false;
    const cellW = img.naturalWidth / 2, cellH = img.naturalHeight / 2;
    const pos = { fire: [0, 0], ice: [1, 0], bolt: [0, 1], shield: [1, 1] }[id] || [0, 1];
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(img, pos[0] * cellW, pos[1] * cellH, cellW, cellH, x - size / 2, y - size / 2, size, size);
    ctx.restore();
    return true;
  }

  _drawUltimateVfx() {
    const g = this.g, ctx = this.ctx;
    for (const p of g.active) {
      if (p.ultColorTimer <= 0) continue;
      const z = g.arena.zones[p.seat];
      if (!z) continue;
      const id = p.ultElement || 'bolt';
      const pulse = 1 + Math.sin(this.t * 7 + p.seat) * 0.045;
      const size = Math.min(z.w * 0.28, z.h * 0.62, 220) * pulse;
      const x = g.mode === 2 ? z.x + z.w * (p.seat === 0 ? 0.72 : 0.28) : z.x + z.w * 0.5;
      const y = z.y + z.h * 0.5;
      ctx.save();
      ctx.beginPath(); ctx.rect(z.x, z.y, z.w, z.h); ctx.clip();
      const wash = ctx.createRadialGradient(x, y, 0, x, y, Math.max(z.w, z.h) * 0.55);
      wash.addColorStop(0, rgba(p.rgb, 0.24));
      wash.addColorStop(1, rgba(p.rgb, 0));
      ctx.fillStyle = wash; ctx.fillRect(z.x, z.y, z.w, z.h);
      this._drawEmblem(id, x, y, size, 0.18 + 0.06 * Math.sin(this.t * 6));
      ctx.restore();
    }
  }

  _danger() {
    const ctx = this.ctx, g = this.g, W = this.W, H = this.H;
    const k = Math.max(g.intensity, g.timePhase === 1 ? 0.45 : g.timePhase >= 2 ? 0.78 : 0);
    const beat = 0.5 + 0.5 * Math.sin(this.t * (5 + k * 9));
    const vb = Math.round(k * 10);
    if (this._vKey !== vb + ':' + H) {
      this._vKey = vb + ':' + H;
      const kk = vb / 10;
      const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * (0.42 - kk * 0.18), W / 2, H / 2, Math.max(W, H) * 0.78);
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, `rgba(0,0,0,${0.25 + kk * 0.55})`);
      this._vGrad = v;
    }
    ctx.fillStyle = this._vGrad; ctx.fillRect(0, 0, W, H);
    if (g.phase >= 2 || g.timePhase >= 1) {
      const deep = g.phase >= 3 || g.timePhase >= 2;
      const a = (deep ? 0.10 : 0.045) * (0.35 + beat * 0.65) * (0.5 + k);
      ctx.fillStyle = g.timePhase >= 1 ? `rgba(${deep ? 150 : 96},20,190,${a})` : `rgba(255,30,20,${a})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (g.phase >= 3 || g.timePhase >= 2) {
      const sy = ((this.t * 320) % (H + 220)) - 110;
      const sg = ctx.createLinearGradient(0, sy - 90, 0, sy + 90);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(255,255,255,.07)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg; ctx.fillRect(0, sy - 90, W, 180);
    }
  }

  _drawCracks() {
    const ctx = this.ctx, g = this.g;
    const grow = Math.max(norm(g.leaderT, 0.90, 1.0), g.timePhase >= 2 ? 0.62 : 0);
    const lead = g.leader;
    ctx.save();
    ctx.translate(g.arena.arenaX, g.arena.arenaY);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < this.cracks.length; i++) {
      const pts = this.cracks[i];
      const upto = 1 + grow * (pts.length - 1);
      const flick = 0.45 + 0.55 * Math.abs(Math.sin(this.t * 7 + i * 1.7));
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let s = 1; s < upto && s < pts.length; s++) {
          const j = Math.sin(this.t * 22 + s * 3 + i) * 2.5 * grow;
          ctx.lineTo(pts[s].x + j, pts[s].y - j);
        }
      };
      ctx.strokeStyle = rgba(lead ? lead.rgb : [255, 255, 255], flick * 0.34);
      ctx.lineWidth = 4 + grow * 6; path(); ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${flick * 0.9})`;
      ctx.lineWidth = 1 + grow * 2.5; path(); ctx.stroke();
    }
    ctx.restore();
  }

  _drawCrystal() {
    const c = this.g.cs.active;
    if (!c) return;
    const ctx = this.ctx, A = this.g.arena;
    const x = A.arenaX, y = A.arenaY;
    const r = 26 * (1 + 0.12 * Math.sin(this.t * 9));

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.85;
    ctx.drawImage(Sprites.glow(c.type.rgb), x - r * 3, y - r * 3, r * 6, r * 6);
    ctx.restore();

    if (!this._drawEmblem(c.type.id, x, y, r * 2.7, 0.96)) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(c.spin);
      ctx.fillStyle = rgba(c.type.rgb, 0.9); ctx.fillRect(-r * 0.55, -r * 0.55, r * 1.1, r * 1.1);
      ctx.restore();
    }

    const need = this.g.crystalNeed, n = this.g.active.length;
    for (let i = 0; i < n; i++) {
      const p = this.g.active[i];
      const frac = clamp(p.crystalClaim / need, 0, 1);
      if (frac <= 0.001) continue;
      ctx.strokeStyle = rgba(p.hot, 0.95);
      ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x, y, r * 1.55 + i * 7, -Math.PI / 2, -Math.PI / 2 + frac * TAU);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';

    ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.35, -Math.PI / 2, -Math.PI / 2 + (c.life / CFG.CRYSTAL_LIFE) * TAU);
    ctx.stroke();

    ctx.save();
    ctx.globalAlpha = 0.5 + 0.4 * Math.abs(Math.sin(this.t * 6));
    ctx.fillStyle = '#fff';
    ctx.font = '700 9px Orbitron, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('TAP YOUR ZONE FAST', x, y + r * 2.35 + n * 7);
    ctx.restore();
  }

  /* ---- HUD ----------------------------------------------------------- */
  _drawHUD() {
    const ctx = this.ctx, g = this.g;
    const n = g.active.length;

    for (let i = 0; i < n; i++) {
      const p = g.players[i], z = g.arena.zones[i];
      if (!z) continue;
      const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
      const small = (g.mode === 2 ? z.h : (i < 2 ? z.h : z.w)) < 130;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(p.el.dir);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

      const pop = 1 + p.pulse * 0.10;
      ctx.save();
      ctx.scale(pop, pop);
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = '#fff';
      ctx.font = `900 ${small ? 26 : 40}px Orbitron, system-ui, sans-serif`;
      ctx.fillText(Math.round(p.territory * 100) + '%', 0, small ? -4 : -10);
      ctx.restore();

      ctx.globalAlpha = 0.55;
      ctx.fillStyle = rgba(p.hot, 1);
      ctx.font = `700 ${small ? 8 : 10}px Orbitron, system-ui, sans-serif`;
      ctx.fillText(p.name + '  ·  ' + p.el.name, 0, small ? 14 : 20);
      ctx.globalAlpha = 1;

      if (p.combo >= 3) {
        const t = clamp(p.comboTimer / CFG.COMBO_WINDOW, 0, 1);
        ctx.save();
        ctx.translate(0, small ? -34 : -58);
        ctx.scale(1 + p.pulse * 0.22, 1 + p.pulse * 0.22);
        ctx.globalAlpha = 0.35 + t * 0.65;
        ctx.fillStyle = p.mult > 1 ? '#fff' : rgba(p.hot, 1);
        ctx.font = `900 ${small ? 16 : 22}px Orbitron, system-ui, sans-serif`;
        ctx.fillText(p.combo + (p.mult > 1 ? '  ×' + p.mult : ''), 0, 0);
        ctx.restore();
      }

      // core slots — what you're holding decides your ultimate
      const slotY = small ? 28 : 40;
      ctx.font = `900 ${small ? 12 : 15}px Orbitron, system-ui, sans-serif`;
      for (let k = 0; k < CFG.ULT_SLOTS; k++) {
        const sx = (k - 1) * (small ? 17 : 21);
        const id = p.cores[k];
        if (id) {
          const c = COREBY[id];
          ctx.globalAlpha = 0.95;
          if (!this._drawEmblem(id, sx, slotY, small ? 18 : 23, 0.92)) {
            ctx.fillStyle = rgba(c.rgb, 1);
            ctx.fillText(c.glyph, sx, slotY);
          }
        } else {
          ctx.globalAlpha = 0.22;
          ctx.strokeStyle = '#8fa3c4'; ctx.lineWidth = 1;
          ctx.strokeRect(sx - 5, slotY - 5, 10, 10);
        }
      }
      ctx.globalAlpha = 1;

      // Compact ultimate meter replaces the old border drawn around the
      // entire player zone, keeping the tap surface visually open.
      const gaugeW = small ? 58 : 78, gaugeY = slotY + (small ? 13 : 17);
      const gauge = p.ultReady ? 1 : clamp(p.ultGauge / CFG.ULT_NEED, 0, 1);
      ctx.fillStyle = 'rgba(255,255,255,.11)';
      ctx.fillRect(-gaugeW / 2, gaugeY, gaugeW, 3);
      ctx.fillStyle = p.ultReady ? '#ffd65c' : rgba(p.hot, 0.9);
      ctx.fillRect(-gaugeW / 2, gaugeY, gaugeW * gauge, 3);

      // status badges
      const badges = [];
      if (p.fire > 0) badges.push(['▲', [255, 138, 42]]);
      if (p.ice > 0) badges.push(['❉', [102, 224, 255]]);
      if (p.shield > 0) badges.push(['✦', [125, 255, 138]]);
      if (p.lock > 0) badges.push(['⊘', [180, 240, 255]]);
      if (p.lastStand > 0) badges.push(['⁂', [255, 60, 50]]);
      if (badges.length) {
        ctx.font = '900 13px Orbitron, system-ui, sans-serif';
        const w = badges.length * 20;
        badges.forEach((b, k) => { ctx.fillStyle = rgba(b[1], 0.95); ctx.fillText(b[0], -w / 2 + 10 + k * 20, slotY + (small ? 27 : 32)); });
      }

      if (p.ult) {
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = rgba(p.ult.rgb, 1);
        ctx.font = `900 ${small ? 10 : 13}px Orbitron, system-ui, sans-serif`;
        ctx.fillText(p.ult.name, 0, small ? -50 : -84);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }

    // Hold Burst is a horizontal meter and auto-fires at full charge.
    for (const [, ptr] of g.input.pointers) {
      if (ptr.seat < 0 || ptr.charge < 0.08 || ptr.fired) continue;
      const p = g.players[ptr.seat];
      const f = clamp(ptr.charge / CFG.CHARGE_MAX, 0, 1);
      const w = clamp(this.W * 0.16, 112, 190), h = 7;
      ctx.save();
      ctx.translate(ptr.x, ptr.y); ctx.rotate(p.el.dir);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(3,8,18,.80)'; ctx.fillRect(-w / 2 - 3, -39, w + 6, h + 6);
      ctx.fillStyle = rgba(p.hot, 0.95); ctx.fillRect(-w / 2, -36, w * f, h);
      ctx.fillStyle = '#fff'; ctx.font = '900 8px Orbitron,system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('HOLD BURST', 0, -49);
      ctx.globalAlpha = 0.30 * f;
      ctx.drawImage(Sprites.glow(p.hot), -34, -70, 68, 68);
      ctx.restore();
    }

    this._ultOrbs();
  }

  /* The zone border IS the ultimate gauge — no extra HUD real estate. */
  _ultBorder(p, z) {
    const ctx = this.ctx;
    const frac = p.ultReady ? 1 : clamp(p.ultGauge / CFG.ULT_NEED, 0, 1);
    if (frac <= 0.002) return;
    const per = (z.w + z.h) * 2;
    let remain = per * frac;
    const pts = [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h], [z.x, z.y]];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const gold = p.ultReady;
    ctx.strokeStyle = gold ? `rgba(255,214,92,${0.6 + 0.4 * Math.abs(Math.sin(this.t * 7))})` : rgba(p.hot, 0.55);
    ctx.lineWidth = gold ? 5 : 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length && remain > 0; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const seg = Math.hypot(x1 - x0, y1 - y0);
      if (remain >= seg) { ctx.lineTo(x1, y1); remain -= seg; }
      else { const f = remain / seg; ctx.lineTo(lerp(x0, x1, f), lerp(y0, y1, f)); remain = 0; }
    }
    ctx.stroke();
    ctx.restore();
  }

  /* Rhythm UI: a ring that contracts onto a fixed target once per beat.
     When they meet, tap. Brightness shows your GROOVE. */
  _beatRing(p, z, i) {
    const ctx = this.ctx, g = this.g;
    if (g.state !== 'play') return;
    const anchorX = z.x + z.w / 2;
    const anchorY = z.y + z.h / 2;
    const ph = g.beatPhase;
    // the target ring encircles the percentage rather than crossing it
    const target = clamp(Math.min(z.w, z.h) * 0.30, 26, 52);
    const r = lerp(target * 1.7, target, ph);
    const near = Math.abs(ph - 1) < 0.16 || ph < 0.16;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.18 + p.groove * 0.5;
    ctx.strokeStyle = near ? 'rgba(255,214,92,1)' : rgba(p.hot, 1);
    ctx.lineWidth = near ? 2.5 : 1.5;
    ctx.beginPath(); ctx.arc(anchorX, anchorY, r, 0, TAU); ctx.stroke();
    ctx.globalAlpha = 0.25 + p.groove * 0.45;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.beginPath(); ctx.arc(anchorX, anchorY, target, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  _ultOrbs() {
    const ctx = this.ctx, g = this.g;
    for (let i = 0; i < g.active.length; i++) {
      const p = g.players[i];
      if (!p.ultReady) continue;
      const o = g.arena.orbPos(i, g.mode);
      const res = resolveUlt(p.cores);
      const elemId = p.cores[0] || 'bolt';
      const pulse = 1 + 0.14 * Math.sin(this.t * 8);
      const r = CFG.ULT_ORB_R * pulse;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.9;
      ctx.drawImage(Sprites.glow(res.def.rgb), o.x - r * 2.4, o.y - r * 2.4, r * 4.8, r * 4.8);
      ctx.restore();

      this._drawEmblem(elemId, o.x, o.y, r * 2.25, 0.98);

      ctx.save();
      ctx.translate(o.x, o.y); ctx.rotate(p.el.dir);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      // the name sits on the arena side of the orb, never off the edge
      ctx.fillStyle = rgba(res.def.rgb, 0.95);
      ctx.font = '900 10px Orbitron, system-ui, sans-serif';
      ctx.fillText(res.def.name, 0, -(r + 14));
      ctx.restore();
    }
  }
}

/* ======================================================================= */
/* 12. ROOM-CODE NETWORKING                                                */
/*    PeerJS supplies internet-safe WebRTC signalling while match data     */
/*    travels directly between both devices. The host stays authoritative. */
/* ======================================================================= */
const PEERJS_SOURCES = [
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js',
  'https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js'
];
let peerJsLoader = null;

function loadPeerJS() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (peerJsLoader) return peerJsLoader;
  peerJsLoader = new Promise(async (resolve, reject) => {
    for (const src of PEERJS_SOURCES) {
      try {
        await new Promise((ok, fail) => {
          const script = document.createElement('script');
          script.src = src; script.async = true; script.crossOrigin = 'anonymous';
          script.onload = () => window.Peer ? ok() : fail(new Error('Peer library did not initialise'));
          script.onerror = () => { script.remove(); fail(new Error('Peer library download failed')); };
          document.head.appendChild(script);
        });
        resolve(window.Peer); return;
      } catch (e) { /* try the fallback CDN */ }
    }
    peerJsLoader = null;
    reject(new Error('Remote PVP could not reach the peer network'));
  });
  return peerJsLoader;
}

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  if (window.crypto && crypto.getRandomValues) {
    const bytes = new Uint8Array(6); crypto.getRandomValues(bytes);
    for (const b of bytes) code += chars[b % chars.length];
  } else {
    for (let i = 0; i < 6; i++) code += chars[(Math.random() * chars.length) | 0];
  }
  return code;
}

const peerRoomId = code => 'tap-war-' + code.trim().toLowerCase();

class NetworkClient {
  constructor(game) {
    this.g = game;
    this.active = false;
    this.role = null;
    this.code = null;
    this.peerReady = false;
    this.peer = null;
    this.conn = null;
    this.closing = false;
  }

  async create() {
    await loadPeerJS();
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeRoomCode();
      try { return await this._host(code); }
      catch (e) {
        lastError = e;
        if (e.type !== 'unavailable-id') throw e;
      }
    }
    throw lastError || new Error('Could not create a unique room code');
  }

  async _host(code) {
    this.close(false);
    this.role = 'host'; this.code = code;
    const peer = this.peer = new window.Peer(peerRoomId(code), { debug: 0 });
    try { await this._waitForPeer(peer, 12000); }
    catch (e) { this.close(false); throw e; }
    this.active = true;
    peer.on('connection', conn => {
      if (this.conn && this.conn.open) { conn.close(); return; }
      this._bindConnection(conn);
    });
    peer.on('error', e => this._onPeerError(e));
    return { code };
  }

  async join(code) {
    code = code.trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) throw new Error('Enter a valid 6-character room code');
    await loadPeerJS();
    this.close(false);
    this.role = 'guest'; this.code = code;
    const peer = this.peer = new window.Peer(undefined, { debug: 0 });
    try {
      await this._waitForPeer(peer, 12000);
      this.active = true;
      const conn = peer.connect(peerRoomId(code), { reliable: true, metadata: { game: 'tap-war', version: 1 } });
      this._bindConnection(conn);
      await this._waitForConnection(conn, peer, 15000);
      this.peerReady = true;
      return { code };
    } catch (e) {
      this.close(false);
      if (e.type === 'peer-unavailable') throw new Error('Room not found · check the code and host connection');
      throw e;
    }
  }

  _waitForPeer(peer, timeout) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => finish(new Error('Peer network timed out')), timeout);
      const finish = (error, value) => {
        if (settled) return; settled = true; clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      };
      peer.on('open', id => finish(null, id));
      peer.on('error', e => finish(e));
    });
  }

  _waitForConnection(conn, peer, timeout) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => finish(new Error('Could not connect to that room')), timeout);
      const finish = error => {
        if (settled) return; settled = true; clearTimeout(timer);
        if (error) reject(error); else resolve();
      };
      if (conn.open) { finish(); return; }
      conn.on('open', () => finish());
      conn.on('error', e => finish(e));
      peer.on('error', e => finish(e));
    });
  }

  _bindConnection(conn) {
    this.conn = conn;
    conn.on('open', () => {
      this.peerReady = true;
      this.g.ui.setRemoteStatus(this.role === 'host' ? 'Rival connected · ready to start' : 'Connected · waiting for host', true);
    });
    conn.on('data', data => {
      if (data && typeof data === 'object' && typeof data.type === 'string') this._handle(data);
    });
    conn.on('close', () => this._connectionLost());
    conn.on('error', () => this._connectionLost());
  }

  _connectionLost() {
    if (this.closing || !this.active) return;
    this.peerReady = false; this.conn = null;
    if (this.g.state === 'menu') this.g.ui.setRemoteStatus('Rival disconnected · room remains open', false);
    else this._handle({ type: 'quit', payload: {} });
  }

  _onPeerError(error) {
    if (!this.active || this.closing) return;
    if (error && error.type === 'network') this.g.ui.setRemoteStatus('Peer network interrupted · reconnecting…', this.peerReady);
  }

  send(type, payload = {}) {
    if (!this.active || !this.conn || !this.conn.open) return false;
    try { this.conn.send({ type, payload, sentAt: Date.now() }); return true; }
    catch (e) { this.g.ui.setRemoteStatus('Connection interrupted', false); return false; }
  }

  _handle(ev) {
    if (ev.type === 'peer-joined') {
      this.peerReady = true;
      this.g.ui.setRemoteStatus('Rival connected · ready to start', true);
      return;
    }
    if (ev.type === 'peer-left') {
      this.peerReady = false;
      this.g.ui.setRemoteStatus('Rival disconnected', false);
      return;
    }
    if (ev.type === 'start' && this.role === 'guest') { this.g.beginRemoteGuest(); return; }
    if (ev.type === 'tap' && this.role === 'host') {
      const point = this.g.remotePoint(ev.payload); this.g._performTap(1, point.x, point.y); return;
    }
    if (ev.type === 'charge' && this.role === 'host') {
      const point = this.g.remotePoint(ev.payload); this.g._performCharge(1, point.x, point.y, 1); return;
    }
    if (ev.type === 'snapshot' && this.role === 'guest') { this.g.applyRemoteSnapshot(ev.payload); return; }
    if (ev.type === 'round-win' && this.role === 'guest') { this.g.remoteRoundWon(ev.payload); return; }
    if (ev.type === 'announce') this.g.ui.announce(ev.payload.text, ev.payload.color);
    if (ev.type === 'quit') {
      this.peerReady = false;
      this.g.ui.setRemoteStatus('Rival disconnected', false);
      if (this.g.state !== 'menu') {
        this.g.ui.announce('RIVAL LEFT THE MATCH', '#ff6b5c');
        setTimeout(() => this.g.toMenu(), 900);
      }
    }
  }

  close(notify = true) {
    this.closing = true;
    if (notify && this.active) this.send('quit');
    try { if (this.conn) this.conn.close(); } catch (e) { }
    try { if (this.peer) this.peer.destroy(); } catch (e) { }
    this.active = false; this.peerReady = false;
    this.conn = null; this.peer = null; this.role = null; this.code = null;
    this.closing = false;
  }
}

/* ======================================================================= */
/* 13. UI                                                                  */
/* ======================================================================= */
class UI {
  constructor(game) {
    this.g = game;
    this.menu = document.getElementById('menu');
    this.result = document.getElementById('result');
    this.countdown = document.getElementById('countdown');
    this.countText = document.getElementById('countText');
    this.announceEl = document.getElementById('announce');
    this.announceText = document.getElementById('announceText');
    this.topbar = document.getElementById('topbar');
    this.clock = document.getElementById('clock');
    this.score = document.getElementById('score');
    this.netStatus = document.getElementById('netStatus');
    this.menuHome = document.getElementById('menuHome');
    this.menuConfig = document.getElementById('menuConfig');
    this._annTimer = null;
    this._bind();
  }

  _bind() {
    const g = this.g;
    const seg = (id, attr, fn) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('click', e => {
        const b = e.target.closest('.opt'); if (!b) return;
        el.querySelectorAll('.opt').forEach(o => o.classList.remove('active'));
        b.classList.add('active');
        fn(b.dataset[attr]);
        g.audio.countBeep(false);
      });
    };
    seg('segMode', 'mode', v => { g.mode = +v; g.arena.layout(g.players, g.mode); });
    seg('segAI', 'ai', v => {
      g.aiLevel = v;
      const copy = {
        rookie: 'A sharp warm-up rival with steady reactions and occasional burst attacks.',
        tactical: 'Fast, rhythm-aware pressure with smart bursts, charges and decisive ultimates.',
        elite: 'High-speed adaptive pressure, near-perfect rhythm and ruthless comeback reads.',
        nightmare: 'Extreme tap speed, perfect beat hunting and relentless finishing pressure.'
      };
      document.getElementById('aiDescription').textContent = copy[v];
    });
    seg('segPlayerColor', 'color', v => { g.playerColor = v; });
    seg('segSingleRounds', 'rounds', v => { g.roundsToWin = +v; });
    seg('segLocalRounds', 'rounds', v => { g.roundsToWin = +v; });

    const ts = document.getElementById('tglSound');
    ts.addEventListener('click', () => {
      const on = ts.classList.toggle('on'); g.audio.setEnabled(on); save('tw_sound', on);
      if (on && g.state === 'menu') g.audio.startMenuMusic();
    });
    const tv = document.getElementById('tglVibe');
    tv.addEventListener('click', () => { const on = tv.classList.toggle('on'); g.fx.vibrate = on; save('tw_vibe', on); if (on) g.fx.buzz(24); });
    const tb = document.getElementById('tglBloom');
    if (tb) {
      if (!g.renderer.bloom.supported) { tb.classList.remove('on'); tb.classList.add('disabled'); }
      tb.addEventListener('click', () => {
        if (!g.renderer.bloom.supported) return;
        const on = tb.classList.toggle('on'); g.renderer.bloom.enabled = on; save('tw_bloom', on);
      });
    }

    document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => {
      g.audio.startMenuMusic();
      this.openConfig(b.dataset.open);
    }));
    document.getElementById('btnConfigBack').addEventListener('click', () => this.openHome());
    document.getElementById('btnSinglePlay').addEventListener('click', () => { g.playMode = 'single'; g.mode = 2; g.startMatch(); });
    document.getElementById('btnLocalPlay').addEventListener('click', () => { g.playMode = 'local'; g.startMatch(); });
    document.getElementById('btnAgain').addEventListener('click', () => g.playAgain());
    document.getElementById('btnMenu').addEventListener('click', () => g.toMenu());
    document.getElementById('btnQuit').addEventListener('click', () => g.toMenu());
    const help = document.getElementById('btnHelp');
    if (help) help.addEventListener('click', () => document.getElementById('howto').classList.toggle('active'));
    const close = document.getElementById('btnCloseHelp');
    if (close) close.addEventListener('click', () => document.getElementById('howto').classList.remove('active'));

    document.getElementById('btnCreateRoom').addEventListener('click', async () => {
      try {
        g.playMode = 'remote'; g.mode = 2;
        this.setRemoteStatus('Opening secure peer network…', false);
        const room = await g.net.create();
        this.showRoom(room.code, 'host');
      } catch (e) { this.setRemoteStatus(e.message, false); }
    });
    document.getElementById('btnJoinRoom').addEventListener('click', async () => {
      const code = document.getElementById('remoteCode').value;
      if (code.trim().length !== 6) { this.setRemoteStatus('Enter the 6-character room code', false); return; }
      try {
        g.playMode = 'remote'; g.mode = 2;
        this.setRemoteStatus('Finding rival over the internet…', false);
        const room = await g.net.join(code);
        this.showRoom(room.code, 'guest');
        this.setRemoteStatus('Connected · waiting for host', false);
      } catch (e) { this.setRemoteStatus(e.message, false); }
    });
    document.getElementById('btnRemoteStart').addEventListener('click', () => g.startRemoteMatch());
    document.getElementById('btnCancelRoom').addEventListener('click', () => { g.net.close(); this.resetRemote(); });
    document.getElementById('btnCopyRoom').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(g.net.code); this.setRemoteStatus('Code copied · send it to your rival', g.net.peerReady); }
      catch (e) { this.setRemoteStatus('Copy unavailable · select the code manually', g.net.peerReady); }
    });

    let installPrompt = null;
    const installButton = document.getElementById('btnInstall');
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; installButton.hidden = false; });
    installButton.addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; installButton.hidden = true;
    });

    if (load('tw_sound') === '0') { ts.classList.remove('on'); g.audio.enabled = false; }
    if (load('tw_vibe') === '0') { tv.classList.remove('on'); g.fx.vibrate = false; }
    if (tb && load('tw_bloom') === '0') { tb.classList.remove('on'); g.renderer.bloom.enabled = false; }
  }

  openConfig(name) {
    const titles = { single: 'SINGLE PLAYER', local: 'LOCAL DUEL', remote: 'REMOTE PVP', settings: 'SETTINGS' };
    this.menuHome.classList.remove('active');
    this.menuConfig.classList.add('active');
    document.getElementById('configTitle').textContent = titles[name] || 'MODE SETUP';
    for (const id of ['single', 'local', 'remote', 'settings']) document.getElementById(id + 'Config').hidden = id !== name;
  }

  openHome() {
    this.menuConfig.classList.remove('active');
    this.menuHome.classList.add('active');
  }

  showRoom(code, role) {
    document.getElementById('roomCard').hidden = false;
    document.getElementById('roomCodeDisplay').textContent = code;
    document.getElementById('btnCancelRoom').hidden = false;
    document.querySelector('.remote-actions').hidden = true;
    const start = document.getElementById('btnRemoteStart');
    start.hidden = role !== 'host'; start.disabled = true; start.textContent = 'WAITING FOR RIVAL';
    this.setRemoteStatus(role === 'host' ? 'Waiting for rival…' : 'Connected · waiting for host', false);
  }

  setRemoteStatus(text, ready) {
    const status = document.getElementById('remoteStatus');
    status.textContent = text;
    const start = document.getElementById('btnRemoteStart');
    if (this.g.net.role === 'host') { start.disabled = !ready; start.textContent = ready ? 'START REMOTE MATCH' : 'WAITING FOR RIVAL'; }
  }

  resetRemote() {
    document.getElementById('roomCard').hidden = true;
    document.getElementById('btnCancelRoom').hidden = true;
    document.querySelector('.remote-actions').hidden = false;
    document.getElementById('btnRemoteStart').hidden = false;
    document.getElementById('remoteCode').value = '';
  }

  show(which) {
    this.menu.classList.toggle('active', which === 'menu');
    this.result.classList.toggle('active', which === 'result');
    this.topbar.classList.toggle('show', which === 'play');
    this.netStatus.hidden = !(which === 'play' && this.g.playMode === 'remote');
  }

  count(n, roundLabel) {
    this.countdown.classList.add('show');
    this.countText.textContent = n > 0 ? n : 'FIGHT';
    const rl = document.getElementById('roundLabel');
    if (rl) rl.textContent = roundLabel || '';
    this.countText.style.animation = 'none';
    void this.countText.offsetWidth;
    this.countText.style.animation = '';
  }
  hideCount() { this.countdown.classList.remove('show'); }

  announce(text, color) {
    this.announceText.textContent = text;
    this.announceText.style.color = color || '#fff';
    this.announceEl.classList.add('show');
    this.announceText.style.animation = 'none';
    void this.announceText.offsetWidth;
    this.announceText.style.animation = '';
    clearTimeout(this._annTimer);
    this._annTimer = setTimeout(() => this.announceEl.classList.remove('show'), 950);
  }

  setClock(sec) {
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    this.clock.textContent = m + ':' + String(s).padStart(2, '0');
  }

  setScore(players, roundsToWin, round) {
    if (!this.score) return;
    this.score.innerHTML = `<span class="rd">R${round}</span>` + players.map(p =>
      `<span class="sc" style="color:rgb(${p.rgb.join(',')})">${p.wins}</span>`).join('<span class="dv">·</span>');
  }

  showResult(winner, players, duration, rounds) {
    document.getElementById('winnerName').textContent = winner.name;
    document.getElementById('winnerName').style.color = `rgb(${winner.rgb.join(',')})`;
    document.getElementById('winnerTag').textContent = winner.el.name + ' DOMINATION';
    document.querySelector('.crown').style.color = `rgb(${winner.hot.join(',')})`;

    let html = `<div class="statHead"><span>BATTLE REPORT</span><span>${duration.toFixed(1)}s${rounds > 1 ? ' · ' + rounds + ' ROUNDS' : ''}</span></div>`;
    for (const p of players) {
      const acc = p.taps ? Math.round((p.onBeatHits / p.taps) * 100) : 0;
      const statLabel = this.g.playMode === 'single' ? p.name : `P${p.seat + 1}`;
      html += `
      <div class="statRow">
        <div class="statChip" style="color:rgb(${p.rgb.join(',')})"></div>
        <div class="statName">${statLabel}${p.wins ? ' <b>' + p.wins + '</b>' : ''}</div>
        <div class="statNums">
          <div><b>${p.taps}</b><span>TAPS</span></div>
          <div><b>×${p.maxCombo}</b><span>COMBO</span></div>
          <div><b>${acc}%</b><span>ON BEAT</span></div>
          <div><b>${p.ultsFired}</b><span>ULTS</span></div>
        </div>
      </div>`;
    }
    document.getElementById('statTable').innerHTML = html;
    this.show('result');
  }
}

/* ======================================================================= */
/* 13. INPUT — multi-touch taps, hold-to-charge, swipe-to-target           */
/* ======================================================================= */
class Input {
  constructor(game) {
    this.g = game;
    this.pointers = new Map();
    const c = game.renderer.c;
    const opt = { passive: false };

    const local = e => {
      const r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const down = e => {
      game.audio.init(); game.audio.resume();
      if (game.state !== 'play') return;
      e.preventDefault();
      const { x, y } = local(e);
      const seat = game.onPointerDown(x, y);
      this.pointers.set(e.pointerId, { seat, x0: x, y0: y, x, y, charge: 0, moved: 0, fired: false });
    };
    const move = e => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      e.preventDefault();
      const { x, y } = local(e);
      p.moved = Math.max(p.moved, Math.hypot(x - p.x0, y - p.y0));
      p.x = x; p.y = y;
    };
    const up = e => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      game.onPointerUp(p);
    };

    if (window.PointerEvent) {
      c.addEventListener('pointerdown', down, opt);
      c.addEventListener('pointermove', move, opt);
      c.addEventListener('pointerup', up, opt);
      c.addEventListener('pointercancel', up, opt);
    } else {
      // very old browsers: taps only, no charge or swipe
      c.addEventListener('touchstart', e => {
        game.audio.init(); game.audio.resume();
        if (game.state !== 'play') return;
        e.preventDefault();
        const r = c.getBoundingClientRect();
        for (const t of e.changedTouches) game.onPointerDown(t.clientX - r.left, t.clientY - r.top);
      }, opt);
    }
    document.addEventListener('gesturestart', e => e.preventDefault());
    document.addEventListener('dblclick', e => e.preventDefault(), opt);

    // desktop testing
    const keys = { f: 0, j: 1, d: 2, k: 3 };
    window.addEventListener('keydown', e => {
      if (e.repeat || game.state !== 'play') return;
      const i = keys[e.key.toLowerCase()];
      if (i === undefined || i >= game.active.length) return;
      const z = game.arena.zones[i];
      game.onPointerDown(z.x + z.w / 2 + rand(-z.w / 3, z.w / 3), z.y + z.h / 2 + rand(-z.h / 3, z.h / 3));
    });
  }

  update(dt) {
    for (const [, p] of this.pointers) {
      if (p.seat < 0 || p.fired) continue;
      p.charge += dt;
      if (p.charge >= CFG.CHARGE_MAX) {
        p.fired = true;
        this.g.onHoldFull(p);
      }
    }
  }
  clear() { this.pointers.clear(); }
}

/* ======================================================================= */
/* 14. GAME                                                                */
/* ======================================================================= */
class Game {
  constructor() {
    this.mode = 2;
    this.difficulty = 'casual';
    this.playMode = 'local';
    this.aiLevel = 'tactical';
    this.humanSeat = 1;
    this.aiSeat = 0;
    this.playerColor = 'red';
    this.roundsToWin = 1;
    this.round = 1;
    this.state = 'menu';

    this.audio = new AudioSystem();
    this.fx = new FX(document.getElementById('flash'));
    this.ps = new ParticleSystem();
    this.arena = new Arena();
    this.players = [new Player(0), new Player(1), new Player(2), new Player(3)];
    this.active = this.players.slice(0, 2);
    this.renderer = new Renderer(document.getElementById('stage'), this);
    this.cs = new CrystalSystem(this);
    this.net = new NetworkClient(this);
    this.ui = new UI(this);
    this.input = new Input(this);

    this.phase = 0; this.timePhase = 0; this.intensity = 0;
    this.leader = null; this.leaderT = 0.5;
    this.elapsed = 0; this.matchTime = 0;
    this.beatPhase = 0;
    this.heartTimer = 0; this.shakeTimer = 0;
    this.aiTimer = 0; this.aiCharge = 0; this.aiUltTimer = 0; this.aiBurstLeft = 0;
    this.remoteSnapshotTimer = 0;
    this.acc = 0; this.last = performance.now();

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.audio.stopMusic();
      else {
        this.last = performance.now();
        if (this.state === 'play') {
          this.audio.startMusic(this.difficulty);
          this.audio.setIntensity(this.intensity, this.phase);   // resume on the right track
        }
      }
    });

    this.resize();
    this.arena.layout(this.players, this.mode);
    this.ui.show('menu');
    requestAnimationFrame(t => this.loop(t));
  }

  resize() {
    this.renderer.resize();
    this.arena.layout(this.players, this.mode);
  }

  /* ---- match / round lifecycle -------------------------------------- */
  startMatch() {
    this.audio.init(); this.audio.resume();
    const n = this.playMode === 'local' && this.mode === 4 ? 4 : 2;
    this.mode = n;
    this.active = this.players.slice(0, n);
    for (const p of this.players) {
      p.setElement(ELEMENTS[p.seat]);
      p.name = 'PLAYER ' + (p.seat + 1);
    }
    if (this.playMode === 'single') {
      const blue = ELEMENTS.find(e => e.key === 'blue');
      const red = ELEMENTS.find(e => e.key === 'red');
      this.players[this.humanSeat].setElement(this.playerColor === 'blue' ? blue : red);
      this.players[this.aiSeat].setElement(this.playerColor === 'blue' ? red : blue);
      this.players[this.humanSeat].name = 'PLAYER 1';
      this.players[this.aiSeat].name = 'COMPUTER';
    }
    for (const p of this.active) { p.wins = 0; p.reset(1 / n); }
    this.round = 1;
    this.matchTime = 0;
    this._startRound(null);
  }

  _startRound(prevWinner) {
    const n = this.active.length;
    for (const p of this.active) p.reset(1 / n);
    // handicap: last round's winner starts with slightly less ground
    if (prevWinner && this.roundsToWin > 1) {
      const cut = (1 / n) * (1 - CFG.HANDICAP);
      prevWinner.territory = (1 / n) - cut;
      for (const p of this.active) if (p !== prevWinner) p.territory += cut / (n - 1);
    }
    this.rate = CFG.TERRITORY_RATE[this.difficulty];
    this.crystalNeed = CFG.CRYSTAL_NEED[this.difficulty];
    this.beatWindow = CFG.BEAT_WINDOW[this.difficulty];
    this.cs.reset(CFG.CRYSTAL_INTERVAL[this.difficulty]);
    this.ps.sq = this.mode === 4 ? 0.62 : 1;
    this.ps.clear(); this.fx.reset(); this.input.clear();
    this.phase = 0; this.timePhase = 0; this.intensity = 0; this.elapsed = 0;
    this.heartTimer = 0; this.shakeTimer = 0; this._sd = false;
    this.aiTimer = 0; this.aiCharge = 0; this.aiUltTimer = 0; this.aiBurstLeft = 0;
    this.remoteSnapshotTimer = 0;
    this.winner = null;
    document.body.classList.remove('phase3', 'nightmare1', 'nightmare2');
    document.getElementById('nightmareLabel').textContent = '';
    this.arena.layout(this.players, this.mode);
    this.ui.setScore(this.active, this.roundsToWin, this.round);

    this.ui.show('play');
    this.state = 'count';
    this.countValue = 3; this.countTimer = 0;
    this.ui.count(3, this.roundsToWin > 1 ? 'ROUND ' + this.round : '');
    this.audio.countBeep(false);
  }

  toMenu() {
    this.state = 'menu';
    if (this.net.active) this.net.close(true);
    this.ps.clear(); this.fx.reset(); this.input.clear();
    document.body.classList.remove('phase3', 'nightmare1', 'nightmare2');
    document.getElementById('nightmareLabel').textContent = '';
    this.ui.hideCount();
    this.ui.resetRemote();
    this.ui.openHome();
    this.ui.show('menu');
    this.audio.startMenuMusic();
  }

  playAgain() {
    if (this.playMode === 'remote') { this.toMenu(); this.ui.openConfig('remote'); return; }
    this.startMatch();
  }

  startRemoteMatch() {
    if (!this.net.active || this.net.role !== 'host' || !this.net.peerReady) return;
    this.playMode = 'remote'; this.mode = 2; this.roundsToWin = 1;
    this.net.send('start', { at: Date.now() });
    this.startMatch();
  }

  beginRemoteGuest() {
    this.playMode = 'remote'; this.mode = 2; this.roundsToWin = 1;
    this.audio.init(); this.audio.resume();
    this.active = this.players.slice(0, 2);
    for (const p of this.active) { p.wins = 0; p.reset(0.5); }
    this.round = 1; this.matchTime = 0;
    this._startRound(null);
  }

  remotePoint(payload = {}) {
    if (Number.isFinite(payload.u) && Number.isFinite(payload.v)) {
      return {
        x: clamp(payload.u, 0, 1) * this.renderer.W,
        y: clamp(payload.v, 0, 1) * this.renderer.H
      };
    }
    return {
      x: Number.isFinite(payload.x) ? payload.x : this.renderer.W * 0.5,
      y: Number.isFinite(payload.y) ? payload.y : this.renderer.H * 0.75
    };
  }

  /* ---- input handling ------------------------------------------------ */
  onPointerDown(x, y) {
    const i = this.arena.hitTest(x, y, this.mode);
    if (i < 0 || i >= this.active.length) return -1;
    if (this.playMode === 'single' && i !== this.humanSeat) return -1;
    if (this.playMode === 'remote') {
      const allowed = this.net.role === 'host' ? 0 : 1;
      if (i !== allowed) return -1;
      if (this.net.role === 'guest') {
        this.net.send('tap', { u: x / this.renderer.W, v: y / this.renderer.H });
        this.audio.tap(i, this.players[i].mult, false);
        this.ps.tapSpark(x, y, this.players[i].rgb, this.players[i].hot, 1, false);
        return i;
      }
    }
    return this._performTap(i, x, y);
  }

  _performTap(i, x, y, powerScale = 1) {
    if (i < 0 || i >= this.active.length || this.state !== 'play') return -1;
    const p = this.players[i];

    // an ultimate orb intercepts the tap — reaching for it costs you tempo
    if (p.ultReady) {
      const o = this.arena.orbPos(i, this.mode);
      if (Math.hypot(x - o.x, y - o.y) < CFG.ULT_ORB_R * 1.7) { this._fireUlt(p, o); return i; }
    }

    const now = performance.now() / 1000;
    if (!p.allowTap(now)) return i;

    const err = this.audio.beatError();
    const onBeat = err <= this.beatWindow;
    const r = p.tap(onBeat, powerScale);

    this.audio.tap(i, p.mult, onBeat);
    this.ps.tapSpark(x, y, p.rgb, p.hot, p.mult + (p.lastStand > 0 ? 3 : 0), onBeat);
    if (p.mult >= 3) this.fx.kick(p.mult * 0.7);
    if (onBeat) this.fx.kick(1.5);

    if (r.tierUp) {
      this.audio.comboUp(r.tierUp);
      this.ps.explode(x, y, p.rgb, p.hot, 0.6 + r.tierUp * 0.2);
      this.fx.kick(6 + r.tierUp * 3);
      this.fx.punch(0.02 + r.tierUp * 0.012);
      this.fx.stop(0.03);
      this.fx.buzz(r.tierUp >= 3 ? [0, 30, 20, 50] : 22);
      this.ui.announce('×' + p.mult + '  ' + p.name, `rgb(${p.hot.join(',')})`);
    } else if (p.taps % 6 === 0) this.fx.buzz(8);

    if (r.ultReady) {
      this.audio.critical();
      this.ui.announce(p.name + '  ·  ULT READY', '#ffd65c');
      this.fx.kick(12); this.fx.buzz([0, 50, 40, 70]);
    }

    this.cs.claim(p, r.power);
    return i;
  }

  onPointerUp(ptr) {
    if (ptr.seat < 0 || ptr.seat >= this.active.length) return;
    const p = this.players[ptr.seat];

    // swipe → mark a rival (4P only)
    if (this.mode === 4 && ptr.moved > CFG.SWIPE_MIN) {
      const dx = ptr.x - ptr.x0, dy = ptr.y - ptr.y0;
      const t = this._seatInDirection(ptr.seat, dx, dy);
      if (t >= 0 && t !== p.target) {
        p.target = t;
        this.ui.announce(p.name + '  ▸  ' + this.players[t].name, `rgb(${p.hot.join(',')})`);
        this.audio.countBeep(false);
        this.fx.buzz(18);
      }
      return;
    }

  }

  onHoldFull(ptr) {
    if (ptr.seat < 0 || this.state !== 'play') return;
    if (this.playMode === 'remote' && this.net.role === 'guest') {
      this.net.send('charge', { u: ptr.x / this.renderer.W, v: ptr.y / this.renderer.H });
      this.audio.charge(1);
      this.ps.explode(ptr.x, ptr.y, this.players[ptr.seat].rgb, this.players[ptr.seat].hot, 1.25);
      return;
    }
    this._performCharge(ptr.seat, ptr.x, ptr.y, 1);
  }

  _performCharge(seat, x, y, f = 1, powerScale = 1) {
    if (seat < 0 || seat >= this.active.length || this.state !== 'play') return;
    const p = this.players[seat];
    const onBeat = this.audio.beatError() <= this.beatWindow;
    let power = (CFG.CHARGE_BASE + f * CFG.CHARGE_GAIN) * (1 + p.groove * CFG.GROOVE_BONUS) * powerScale;
    if (p.fire > 0) power *= 1.7;
    if (p.lastStand > 0) power *= CFG.LAST_STAND_POWER;
    if (onBeat) power *= 2;
    p.strike(power);
    this.audio.charge(f);
    this.ps.explode(x, y, p.rgb, onBeat ? [255, 214, 92] : p.hot, 1.35);
    this.fx.kick(12); this.fx.punch(0.035); this.fx.stop(0.035);
    this.fx.buzz([0, 70]);
    this.cs.claim(p, power);
    this.ui.announce(onBeat ? 'PERFECT HOLD BURST' : 'HOLD BURST', onBeat ? '#ffd65c' : `rgb(${p.hot.join(',')})`);
  }

  _updateAI(dt) {
    if (this.playMode !== 'single' || this.state !== 'play') return;
    const profile = AI_PROFILES[this.aiLevel] || AI_PROFILES.tactical;
    const ai = this.players[this.aiSeat], human = this.players[this.humanSeat], z = this.arena.zones[this.aiSeat];
    if (!z) return;

    if (this.aiCharge > 0) {
      this.aiCharge -= dt;
      if (this.aiCharge <= 0) this._performCharge(this.aiSeat, z.x + z.w * 0.5, z.y + z.h * 0.55, 1, profile.chargePower);
    }

    if (ai.ultReady) {
      this.aiUltTimer += dt;
      const tacticalMoment = ai.territory < 0.54 || human.pressure > ai.pressure * 0.88 || Math.random() < profile.ultAggro * dt || this.aiLevel === 'nightmare';
      if (this.aiUltTimer >= profile.ultDelay && tacticalMoment) {
        this._fireUlt(ai, this.arena.orbPos(this.aiSeat, 2));
        this.aiUltTimer = 0;
      }
    } else this.aiUltTimer = 0;

    this.aiTimer -= dt;
    if (this.aiTimer > 0 || this.aiCharge > 0) return;
    const adaptive = ai.territory < 0.43 ? profile.catchup : ai.territory > 0.60 ? profile.mercy : 1;
    const ramp = 1 - Math.min(profile.ramp, (this.elapsed / 90) * profile.ramp);
    this.aiTimer = Math.max(profile.floor, profile.reaction * adaptive * ramp + rand(-profile.jitter, profile.jitter));

    // Strong profiles rapidly sample the beat instead of wasting an off-beat hit.
    if (this.audio.beatError() > this.beatWindow * 1.3 && Math.random() < profile.beatSkill) {
      this.aiTimer = Math.min(this.aiTimer, profile.floor);
      return;
    }

    const x = z.x + z.w * rand(0.30, 0.70), y = z.y + z.h * rand(0.24, 0.76);
    this._performTap(this.aiSeat, x, y, profile.power);

    if (this.aiBurstLeft > 0) {
      this.aiBurstLeft--;
      this.aiTimer = Math.max(profile.floor, profile.reaction * profile.burstTempo + rand(-profile.jitter * 0.35, profile.jitter * 0.35));
    } else if (Math.random() < profile.burstChance) {
      this.aiBurstLeft = profile.burst - 1;
      this.aiTimer = Math.max(profile.floor, profile.reaction * profile.burstTempo);
    }

    const comebackCharge = ai.territory < 0.48 ? 1.55 : human.groove > ai.groove ? 1.25 : 1;
    if (Math.random() < profile.chargeChance * comebackCharge) {
      this.aiCharge = CFG.CHARGE_MAX * profile.chargeWindup;
      this.aiBurstLeft = 0;
    }
  }

  /* Which rival sits in the direction of a swipe, from this seat's view. */
  _seatInDirection(seat, dx, dy) {
    const A = this.arena;
    const from = A.orbPos(seat, 4);
    let best = -1, bestDot = 0.35;   // require a reasonably intentional flick
    const len = Math.hypot(dx, dy) || 1;
    for (let j = 0; j < 4; j++) {
      if (j === seat) continue;
      const to = A.orbPos(j, 4);
      const vx = to.x - from.x, vy = to.y - from.y;
      const vl = Math.hypot(vx, vy) || 1;
      const dot = (dx / len) * (vx / vl) + (dy / len) * (vy / vl);
      if (dot > bestDot) { bestDot = dot; best = j; }
    }
    return best;
  }

  /* ---- ultimates ------------------------------------------------------ */
  _fireUlt(p, o) {
    const { def, boost } = resolveUlt(p.cores);
    const held = p.cores.slice();
    p.ultElement = held[0] || 'bolt';
    p.ultReady = false; p.ultGauge = 0; p.cores = [];
    p.ultsFired++;

    const dur = (def.dur || 0);
    p.rgb = def.rgb.slice();
    p.hot = mix(def.rgb, [255, 255, 255], 0.72);
    p.ultColorTimer = Math.max(2.2, dur);
    if (def.power) { p.ult = { name: def.name, rgb: def.rgb, power: def.power * boost }; p.ultTimer = dur; }
    else if (dur) { p.ult = { name: def.name, rgb: def.rgb }; p.ultTimer = dur; }
    if (def.shield) p.shield = Math.max(p.shield, dur);
    if (def.reflect) { p.reflect = def.reflect; p.ultTimer = Math.max(p.ultTimer, dur); }
    if (def.drain) { p.drain = def.drain * boost; p.drainTimer = dur; }

    const others = this.active.filter(q => q !== p);
    if (def.freeze !== undefined) for (const q of others) { q.ice = Math.max(q.ice, dur); q.iceFactor = def.freeze; }
    if (def.lock) for (const q of others) q.lock = Math.max(q.lock, dur);
    if (def.blind) for (const q of others) q.blind = Math.max(q.blind, dur);
    if (def.steal) {
      const total = def.steal * boost;
      const each = total / others.length;
      let got = 0;
      for (const q of others) { const take = Math.min(q.territory, each); q.territory -= take; got += take; q.hitFlash = 1; }
      p.territory += got;
    }

    // the cast itself
    this.audio.ult();
    this.ui.announce(def.name, `rgb(${def.rgb.join(',')})`);
    if (this.playMode === 'remote' && this.net.role === 'host') this.net.send('announce', { text: def.name, color: `rgb(${def.rgb.join(',')})` });
    this.fx.kick(40); this.fx.punch(0.15); this.fx.stop(0.10);
    this.fx.slowmo(0.30, 1);
    this.fx.flash(`rgb(${def.rgb.join(',')})`, 0.55, 520);
    this.fx.buzz([0, 120, 60, 160]);
    this.ps.explode(o.x, o.y, def.rgb, [255, 255, 255], 2.4);
    const A = this.arena;
    this.ps.ring(A.arenaX, A.arenaY, 12, 900, 0.8, 10, def.rgb, this.mode === 4 ? 0.56 : 1);
    for (const q of others) {
      const z = this.arena.zones[q.seat];
      if (z) this.ps.burst(z.x + z.w / 2, z.y + z.h / 2, def.rgb, 22, 320, 8);
    }
  }

  /* ---- simulation ----------------------------------------------------- */
  update(dt) {
    if (this.state === 'count') {
      this.countTimer += dt;
      if (this.countTimer >= 0.8) {
        this.countTimer = 0;
        this.countValue--;
        if (this.countValue >= 0) {
          this.ui.count(this.countValue, this.roundsToWin > 1 ? 'ROUND ' + this.round : '');
          this.audio.countBeep(this.countValue === 0);
          if (this.countValue === 0) this.fx.buzz(40);
        } else {
          this.ui.hideCount();
          this.state = 'play';
          this.audio.startMusic(this.difficulty);
          this.audio.setIntensity(0, 0);
          this.fx.punch(0.07);
        }
      }
      this.fx.update(dt); this.ps.update(dt);
      return;
    }

    if (this.state !== 'play') { this.fx.update(dt); this.ps.update(dt); return; }

    if (this.playMode === 'remote' && this.net.role === 'guest') {
      this.input.update(dt);
      this.fx.update(dt); this.ps.update(dt);
      this.ui.setClock(this.elapsed);
      return;
    }

    this.elapsed += dt; this.matchTime += dt;
    this.beatPhase = this.audio.beatPhase();
    const n = this.active.length;

    for (let i = 0; i < n; i++) {
      const p = this.players[i];
      p.update(dt);
      if (p.drainTimer > 0) {
        p.drainTimer -= dt;
        const per = (p.drain * dt) / (n - 1);
        for (let j = 0; j < n; j++) {
          if (j === i) continue;
          const q = this.players[j];
          const take = Math.min(q.territory, per);
          q.territory -= take; p.territory += take;
        }
        if (p.drainTimer <= 0) p.drain = 0;
      }
    }

    let rate = this.rate;
    if (this.elapsed > CFG.SUDDEN_DEATH_AT) {
      rate *= 2;
      if (!this._sd) { this._sd = true; this.ui.announce('SUDDEN DEATH', '#ff4d3d'); this.audio.alarm(); this.fx.kick(20); }
    }

    this.arena.simulate(this.players, this.mode, dt, rate);
    this.arena.layout(this.players, this.mode);
    this.cs.update(dt);
    this.input.update(dt);
    this._updateAI(dt);

    const nextTimePhase = this.elapsed >= CFG.ABYSS_AT ? 2 : this.elapsed >= CFG.NIGHTMARE_AT ? 1 : 0;
    if (nextTimePhase !== this.timePhase) this._setTimePhase(nextTimePhase);

    let lead = this.players[0];
    for (let i = 1; i < n; i++) if (this.players[i].territory > lead.territory) lead = this.players[i];
    this.leader = lead; this.leaderT = lead.territory;
    this.intensity = norm(lead.territory, CFG.PHASE_AT[0], 1.0);

    let ph = 0;
    if (lead.territory >= CFG.PHASE_AT[2]) ph = 3;
    else if (lead.territory >= CFG.PHASE_AT[1]) ph = 2;
    else if (lead.territory >= CFG.PHASE_AT[0]) ph = 1;
    if (ph !== this.phase) this._setPhase(ph, lead);
    this.audio.setIntensity(this.intensity, this.phase);

    if (this.phase >= 2) {
      this.shakeTimer -= dt;
      if (this.shakeTimer <= 0) {
        this.shakeTimer = this.phase >= 3 ? 0.9 : 2.0;
        this.fx.kick(this.phase >= 3 ? 16 : 8);
        if (this.phase >= 3) this.fx.buzz([0, 60, 40, 60]);
      }
      if (Math.random() < 0.6) {
        const z = this.arena.zones[lead.seat];
        if (z) this.ps.spawn(z.x + Math.random() * z.w, z.y + Math.random() * z.h,
          rand(-40, 40), rand(-60, -10), rand(0.6, 1.3), rand(3, 7), lead.hot, 1, 0.97, 0, rand(0.6, 1.2), 0.2);
      }
    }
    if (this.phase >= 3) {
      this.heartTimer -= dt;
      if (this.heartTimer <= 0) {
        this.heartTimer = lerp(0.85, 0.42, norm(lead.territory, 0.9, 1));
        this.audio.heartbeat();
        this.fx.punch(0.035);
        this.fx.flash(`rgb(${lead.rgb.join(',')})`, 0.10, 220);
      }
      this.fx.tsTarget = 0.9;
    } else this.fx.tsTarget = 1;

    const threshold = CFG.LAST_STAND_AT[this.mode === 2 ? 2 : 4];
    for (let i = 0; i < n; i++) {
      const p = this.players[i];
      if (p.territory < threshold && p.lastStand <= 0 && p.lsCooldown <= 0) {
        p.lastStand = CFG.LAST_STAND_TIME;
        p.lsCooldown = CFG.LAST_STAND_COOLDOWN;
        this.ui.announce(p.name + '  ·  LAST STAND', '#ff4d3d');
        this.audio.alarm();
        this.fx.kick(14);
        this.fx.flash('#ff2a1e', 0.28, 300);
        this.fx.buzz([0, 70, 50, 70, 50, 90]);
        const z = this.arena.zones[i];
        if (z) this.ps.explode(z.x + z.w / 2, z.y + z.h / 2, [255, 60, 50], [255, 200, 170], 1.1);
      }
    }

    for (let i = 0; i < n; i++) {
      if (this.players[i].territory >= CFG.WIN_AT) { this._roundWon(this.players[i]); break; }
    }

    this.fx.update(dt);
    this.ps.update(dt);
    this.ui.setClock(this.elapsed);

    if (this.playMode === 'remote' && this.net.role === 'host') {
      this.remoteSnapshotTimer -= dt;
      if (this.remoteSnapshotTimer <= 0) {
        this.remoteSnapshotTimer = CFG.REMOTE_SNAPSHOT_MS / 1000;
        this.net.send('snapshot', this.makeRemoteSnapshot());
      }
    }
  }

  _setTimePhase(level) {
    this.timePhase = level;
    document.body.classList.toggle('nightmare1', level === 1);
    document.body.classList.toggle('nightmare2', level >= 2);
    const label = document.getElementById('nightmareLabel');
    label.textContent = level === 1 ? 'NIGHTMARE MODE' : level >= 2 ? 'ABYSS MODE' : '';
    if (level === 1) {
      this.ui.announce('NIGHTMARE MODE', '#c18bff');
      this.fx.flash('#7a24bd', 0.20, 600); this.fx.kick(16);
    } else if (level >= 2) {
      this.ui.announce('ABYSS MODE', '#ff5b9d');
      this.fx.flash('#e72b7d', 0.28, 700); this.fx.kick(22); this.audio.crack();
    }
  }

  makeRemoteSnapshot() {
    const keys = ['territory','peak','pressure','combo','comboTimer','mult','tier','taps','maxCombo','onBeatHits','ultsFired','groove','ultGauge','ultReady','ult','ultTimer','ultColorTimer','ultElement','fire','ice','shield','lock','blind','reflect','lastStand','lsCooldown','pulse','hitFlash','crystalClaim','wins','rgb','hot','cores'];
    return {
      elapsed: this.elapsed, matchTime: this.matchTime, phase: this.phase, timePhase: this.timePhase,
      intensity: this.intensity, leaderSeat: this.leader ? this.leader.seat : 0, round: this.round,
      players: this.active.map(p => Object.fromEntries(keys.map(k => [k, p[k]]))),
      crystal: this.cs.active ? { id: this.cs.active.type.id, life: this.cs.active.life, spin: this.cs.active.spin } : null
    };
  }

  applyRemoteSnapshot(s) {
    if (!s || !Array.isArray(s.players)) return;
    this.elapsed = s.elapsed || 0; this.matchTime = s.matchTime || 0;
    this.phase = s.phase || 0; this.timePhase = s.timePhase || 0; this.intensity = s.intensity || 0; this.round = s.round || 1;
    s.players.forEach((data, i) => {
      const p = this.players[i];
      for (const [k, v] of Object.entries(data)) p[k] = Array.isArray(v) ? v.slice() : v;
    });
    this.active = this.players.slice(0, 2);
    this.leader = this.players[s.leaderSeat || 0]; this.leaderT = this.leader.territory;
    this.cs.active = s.crystal ? { type: COREBY[s.crystal.id], life: s.crystal.life, spin: s.crystal.spin } : null;
    document.body.classList.toggle('nightmare1', this.timePhase === 1);
    document.body.classList.toggle('nightmare2', this.timePhase >= 2);
    document.body.classList.toggle('phase3', this.phase >= 3);
    document.getElementById('nightmareLabel').textContent = this.timePhase === 1 ? 'NIGHTMARE MODE' : this.timePhase >= 2 ? 'ABYSS MODE' : '';
    this.arena.layout(this.players, 2);
  }

  remoteRoundWon(data) {
    const p = this.players[data.winnerSeat || 0];
    p.wins = data.wins || 1;
    this.winner = p; this.matchOver = true; this.state = 'win'; this.winTimer = 0;
    this.audio.stopMusic(); this.audio.victory();
    this.fx.flash('#ffffff', 0.72, 650); this.fx.kick(28);
    this.ui.announce('VICTORY', `rgb(${p.hot.join(',')})`);
  }

  _setPhase(ph, lead) {
    const prev = this.phase;
    this.phase = ph;
    document.body.classList.toggle('phase3', ph >= 3);
    if (ph <= prev) return;

    if (ph === 1) {
      this.ui.announce('DANGER  ·  ' + lead.name + ' 70%', `rgb(${lead.hot.join(',')})`);
      this.audio.alarm(); this.fx.kick(10);
    } else if (ph === 2) {
      this.ui.announce('DOMINATION MODE', `rgb(${lead.hot.join(',')})`);
      this.audio.critical();
      this.fx.kick(24); this.fx.punch(0.08); this.fx.stop(0.05);
      this.fx.flash(`rgb(${lead.rgb.join(',')})`, 0.3, 380);
      this.fx.buzz([0, 80, 60, 80]);
    } else if (ph === 3) {
      this.ui.announce('FINAL ATTACK', '#ffffff');
      this.audio.crack();
      this.fx.kick(34); this.fx.punch(0.13); this.fx.stop(0.09);
      this.fx.slowmo(0.35, 0.9);
      this.fx.flash('#ffffff', 0.6, 520);
      this.fx.buzz([0, 120, 60, 120, 60, 200]);
      this.ps.explode(this.arena.arenaX, this.arena.arenaY, lead.rgb, lead.hot, 2.2);
    }
  }

  /* ---- round / match resolution --------------------------------------- */
  _roundWon(p) {
    p.wins++;
    this.cs.active = null;
    this.audio.stopMusic();
    this.audio.victory();
    this.fx.kick(52); this.fx.punch(0.16); this.fx.stop(0.12);
    this.fx.slowmo(0.28, 1);
    this.fx.flash('#ffffff', 0.95, 800);
    this.fx.buzz([0, 200, 80, 200, 80, 400]);
    document.body.classList.remove('phase3', 'nightmare1', 'nightmare2');
    document.getElementById('nightmareLabel').textContent = '';
    this.input.clear();

    const x = this.arena.arenaX, y = this.renderer.H / 2;
    this.ps.explode(x, y, p.rgb, p.hot, 3.2);
    for (let i = 0; i < 5; i++) {
      setTimeout(() => {
        if (this.state !== 'win') return;
        const e = ELEMENTS[i % 4];
        this.ps.explode(rand(0, this.renderer.W), rand(0, this.renderer.H), e.rgb, e.hot, 1.6);
        this.fx.kick(20);
      }, 180 * i + 120);
    }

    this.ui.hideCount();
    this.ui.setScore(this.active, this.roundsToWin, this.round);
    this.state = 'win';
    this.winner = p;
    this.winTimer = 0;
    this.matchOver = p.wins >= this.roundsToWin;
    this.ui.announce(this.matchOver ? 'VICTORY' : 'ROUND ' + this.round, `rgb(${p.hot.join(',')})`);
    if (this.playMode === 'remote' && this.net.role === 'host') this.net.send('round-win', { winnerSeat: p.seat, wins: p.wins });
  }

  /* ---- loop ------------------------------------------------------------ */
  loop(ts) {
    requestAnimationFrame(t => this.loop(t));
    let dt = (ts - this.last) / 1000;
    this.last = ts;
    if (dt > 0.06) dt = 0.06;
    if (document.hidden) return;

    // adaptive quality — thin the particles and drop bloom before dropping frames
    this._fpsAvg = this._fpsAvg ? this._fpsAvg * 0.94 + (1 / Math.max(dt, 0.001)) * 0.06 : 60;
    const q = this._fpsAvg < 34 ? 0.35 : this._fpsAvg < 48 ? 0.65 : 1;
    this.ps.quality += (q - this.ps.quality) * 0.02;
    // bloom is the first thing to go on a struggling device, and it stays off
    // for the session — toggling it back and forth would pop visibly
    if (this._fpsAvg < 29 && this.renderer.bloom.enabled && this.matchTime > 3) {
      this.renderer.bloom.enabled = false;
      this._bloomDropped = true;
    }

    if (this.state === 'win') {
      this.winTimer += dt;
      if (this.winTimer > 2.2) {
        if (this.matchOver) {
          this.state = 'result';
          this.ui.showResult(this.winner, this.active, this.matchTime, this.round);
        } else {
          this.round++;
          this._startRound(this.winner);
        }
      }
    }

    // hitstop: freeze the simulation for a few frames on heavy impacts
    if (this.fx.hitstop > 0) { this.fx.hitstop -= dt; dt *= 0.12; }

    this.acc += dt * this.fx.timeScale;
    let steps = 0;
    while (this.acc >= CFG.STEP && steps < 5) { this.update(CFG.STEP); this.acc -= CFG.STEP; steps++; }
    if (steps === 5) this.acc = 0;

    if (this.state !== 'result') this.renderer.draw(dt * this.fx.timeScale);
  }
}

/* --------------------------------------------------------------------- */
function boot() {
  if (!window.TAPWAR) window.TAPWAR = new Game();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./service-worker.js').catch(() => { /* game still runs without install support */ });
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
