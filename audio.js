const saved = name => localStorage.getItem('tile-garden-' + name) !== 'off';
const enabled = { music: saved('music'), effects: saved('effects') };
const chords = [[48, 55, 60, 64], [45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59]];
const melody = [
  [72, null, 76, 79, 76, null, 74, null],
  [72, null, 69, 72, 76, null, 72, null],
  [69, null, 72, 77, 76, null, 72, null],
  [71, 74, null, 79, 74, null, 71, null]
];
const effects = {
  pick: [79], place: [64, 71], confirm: [67, 72, 76],
  draw: [65, 60], turn: [72, 76], error: [57, 53], win: [72, 76, 79, 84]
};
let context, musicBus, effectBus, timer, step = 0, next = 0;

function note(bus, midi, start, duration, volume, shape = 'sine') {
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  oscillator.type = shape;
  oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12);
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(volume, start + 0.018);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(envelope).connect(bus);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.025);
}

function schedule() {
  if (!enabled.music || !context || context.state !== 'running' || document.hidden) return;
  if (next < context.currentTime) next = context.currentTime + 0.06;
  while (next < context.currentTime + 0.22) {
    const bar = Math.floor(step / 8) % chords.length;
    const beat = step % 8;
    const tune = melody[bar][beat];
    if (beat % 2 === 0) note(musicBus, chords[bar][beat / 2], next, 0.36, 0.034, 'triangle');
    if (tune) note(musicBus, tune, next, 0.28, 0.04);
    step++;
    next += 0.285;
  }
}

export function unlockAudio() {
  if (!context) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    context = new Audio();
    musicBus = context.createGain();
    effectBus = context.createGain();
    musicBus.connect(context.destination);
    effectBus.connect(context.destination);
    updateVolume();
    timer = setInterval(schedule, 85);
    window.addEventListener('pagehide', event => {
      if (!event.persisted) clearInterval(timer);
    });
  }
  if (context.state !== 'running') context.resume().catch(() => {});
}

function updateVolume() {
  if (!context) return;
  musicBus.gain.setTargetAtTime(enabled.music && !document.hidden ? 0.62 : 0, context.currentTime, 0.04);
  effectBus.gain.setTargetAtTime(enabled.effects && !document.hidden ? 0.72 : 0, context.currentTime, 0.03);
}

export function sound(name) {
  if (!enabled.effects || context?.state !== 'running' || document.hidden) return;
  effects[name].forEach((pitch, i) => note(effectBus, pitch, context.currentTime + 0.012 + i * 0.082,
    name === 'win' ? 0.56 : 0.17, name === 'pick' ? 0.055 : 0.105, 'triangle'));
}

export function setupSound() {
  for (const name of Object.keys(enabled)) {
    const button = document.getElementById(name);
    const label = button.textContent;
    const render = () => {
      button.setAttribute('aria-pressed', String(enabled[name]));
      button.textContent = label + (enabled[name] ? ' 켬' : ' 끔');
    };
    button.addEventListener('click', () => {
      enabled[name] = !enabled[name];
      localStorage.setItem('tile-garden-' + name, enabled[name] ? 'on' : 'off');
      unlockAudio();
      updateVolume();
      render();
    });
    render();
  }
  document.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  document.addEventListener('click', unlockAudio, { once: true, capture: true });
  document.addEventListener('keydown', unlockAudio, { once: true, capture: true });
  document.addEventListener('visibilitychange', updateVolume);
}
