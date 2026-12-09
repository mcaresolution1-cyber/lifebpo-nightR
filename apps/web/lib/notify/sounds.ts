"use client";

import { msg } from "@/lib/i18n/core";

/**
 * Notification sounds, synthesized with Web Audio so the app ships no audio files.
 * Each sound is a short sequence of enveloped tones.
 */

export const SOUND_LABEL: Record<string, string> = {
  chime: msg("Chime"),
  pop: msg("Pop"),
  bell: msg("Bell"),
  soft: msg("Soft knock"),
  none: msg("No sound"),
};

interface Tone {
  freq: number;
  /** Start offset in seconds. */
  at: number;
  dur: number;
  type: OscillatorType;
  gain: number;
  /** Frequency to glide to over the tone's duration. */
  glideTo?: number;
}

const SOUNDS: Record<string, Tone[]> = {
  chime: [
    { freq: 880, at: 0, dur: 0.35, type: "sine", gain: 0.25 },
    { freq: 1318.5, at: 0.12, dur: 0.5, type: "sine", gain: 0.2 },
  ],
  pop: [{ freq: 520, at: 0, dur: 0.09, type: "triangle", gain: 0.35, glideTo: 980 }],
  bell: [
    { freq: 660, at: 0, dur: 0.9, type: "sine", gain: 0.22 },
    { freq: 1650, at: 0, dur: 0.5, type: "sine", gain: 0.08 },
    { freq: 2640, at: 0, dur: 0.25, type: "sine", gain: 0.04 },
  ],
  soft: [
    { freq: 196, at: 0, dur: 0.12, type: "sine", gain: 0.4 },
    { freq: 196, at: 0.16, dur: 0.12, type: "sine", gain: 0.3 },
  ],
  /** Incoming call: two short double rings, repeated while it rings (not offered as a message sound). */
  ring: [
    { freq: 440, at: 0, dur: 0.4, type: "sine", gain: 0.18 },
    { freq: 480, at: 0, dur: 0.4, type: "sine", gain: 0.18 },
    { freq: 440, at: 0.55, dur: 0.4, type: "sine", gain: 0.18 },
    { freq: 480, at: 0.55, dur: 0.4, type: "sine", gain: 0.18 },
  ],
};

let ctx: AudioContext | null = null;
let lastPlayed = 0;

function audio(): AudioContext | null {
  if (typeof window === "undefined" || !("AudioContext" in window)) return null;
  ctx ??= new AudioContext();
  return ctx;
}

/** Plays a sound by name. Rapid repeats (a burst of messages) are collapsed into one. */
export function playSound(name: string, { force = false }: { force?: boolean } = {}): void {
  const tones = SOUNDS[name];
  if (!tones) return;
  const now = Date.now();
  if (!force && now - lastPlayed < 1_500) return;
  lastPlayed = now;
  const ac = audio();
  if (!ac) return;
  // Browsers start the context suspended until a user gesture; resume quietly if allowed.
  if (ac.state === "suspended") void ac.resume().catch(() => {});
  const t0 = ac.currentTime + 0.01;
  for (const t of tones) {
    const osc = ac.createOscillator();
    const env = ac.createGain();
    osc.type = t.type;
    osc.frequency.setValueAtTime(t.freq, t0 + t.at);
    if (t.glideTo) osc.frequency.exponentialRampToValueAtTime(t.glideTo, t0 + t.at + t.dur);
    env.gain.setValueAtTime(0.0001, t0 + t.at);
    env.gain.exponentialRampToValueAtTime(t.gain, t0 + t.at + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + t.at + t.dur);
    osc.connect(env).connect(ac.destination);
    osc.start(t0 + t.at);
    osc.stop(t0 + t.at + t.dur + 0.05);
  }
}
