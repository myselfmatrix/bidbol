// Every sound is made here from plain waves and noise, so there are no audio files.
// Browsers only allow sound after a tap, and it stays off until somebody turns it on.

let speaker = null;

export const isOn = () => localStorage.sound === "on";

// Must be called inside a tap or key press, or the browser keeps the sound blocked.
export function turn(on) {
  localStorage.sound = on ? "on" : "off";
  if (!on) return speaker?.suspend();
  speaker ??= new AudioContext();
  return speaker.resume();
}

export function play(name, options) {
  if (isOn() && speaker?.state === "running") SOUNDS[name](speaker, speaker.currentTime + 0.01, options);
}

// Somebody who chose sound earlier gets it back with their first tap on a new page.
addEventListener("pointerdown", () => isOn() && speaker?.state !== "running" && turn(true));

/* ---------- Building blocks ---------- */

// Loudness that jumps up and then fades away.
function fade(context, at, loudness, seconds, attack = 0.002) {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(loudness, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + seconds);
  gain.connect(context.destination);
  return gain;
}

function tone(context, at, { from, to = from, seconds, loudness, shape = "sine", attack }) {
  const wave = context.createOscillator();
  wave.type = shape;
  wave.frequency.setValueAtTime(from, at);
  wave.frequency.exponentialRampToValueAtTime(to, at + seconds);
  wave.connect(fade(context, at, loudness, seconds, attack));
  wave.start(at);
  wave.stop(at + seconds + 0.1);
}

function noise(context, at, { from, to = from, sharpness = 1, seconds, loudness, attack }) {
  const length = Math.ceil(context.sampleRate * (seconds + 0.1));
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
  const source = new AudioBufferSourceNode(context, { buffer });
  const filter = new BiquadFilterNode(context, { type: "bandpass", frequency: from, Q: sharpness });
  filter.frequency.setValueAtTime(from, at);
  filter.frequency.exponentialRampToValueAtTime(to, at + seconds);
  source.connect(filter).connect(fade(context, at, loudness, seconds, attack));
  source.start(at);
}

/* ---------- The sounds ---------- */

export const SOUNDS = {
  // Wood on wood: a click, a low thump, and a soft echo from the room.
  knock(context, at, power = 1) {
    power = Math.min(power, 1);
    for (const [delay, level] of [[0, 0.6], [0.11, 0.12]]) {
      tone(context, at + delay, { from: 210, to: 62, seconds: 0.26, loudness: level * power });
      tone(context, at + delay, { from: 430, to: 300, seconds: 0.07, loudness: level * 0.4 * power, shape: "triangle" });
      noise(context, at + delay, { from: 2100, sharpness: 0.8, seconds: 0.035, loudness: level * 0.8 * power });
    }
  },
  coin(context, at) {
    const pitch = 0.92 + Math.random() * 0.2;
    for (const [hertz, seconds, loudness] of [[2950, 0.45, 0.07], [4630, 0.3, 0.05], [6880, 0.16, 0.03]])
      tone(context, at, { from: hertz * pitch, seconds, loudness });
  },
  coins(context, at) {
    for (let i = 0; i < 9; i++) SOUNDS.coin(context, at + 0.05 + i * 0.07 + Math.random() * 0.05);
  },
  whoosh(context, at) {
    noise(context, at, { from: 260, to: 1700, sharpness: 0.9, seconds: 0.36, loudness: 0.5, attack: 0.12 });
  },
  pop(context, at) {
    tone(context, at, { from: 340, to: 760, seconds: 0.07, loudness: 0.22 });
  },
  tick(context, at) {
    tone(context, at, { from: 1250, seconds: 0.04, loudness: 0.14, shape: "triangle" });
  },
  win(context, at) {
    [523, 659, 784, 1047].forEach((from, i) =>
      tone(context, at + i * 0.1, { from, seconds: i === 3 ? 0.7 : 0.22, loudness: 0.22, shape: "triangle", attack: 0.01 }));
  },
};
