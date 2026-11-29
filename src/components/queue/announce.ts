import { announcementLines } from "@/lib/flow/speech";

const MUTE_KEY = "nanak-announce-muted";

export function isMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    /* storage blocked: the toggle still works for this page */
  }
  if (muted && "speechSynthesis" in window) window.speechSynthesis.cancel();
}

function chime(): Promise<void> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return Promise.resolve();
  try {
    const ctx = new Ctx();
    const tone = (freq: number, start: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      o.connect(g);
      g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 0.45);
      o.start(ctx.currentTime + start);
      o.stop(ctx.currentTime + start + 0.5);
    };
    tone(880, 0);
    tone(660, 0.35);
    return new Promise((r) => setTimeout(() => {
      void ctx.close();
      r();
    }, 900));
  } catch {
    return Promise.resolve();
  }
}

function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  const base = lang.split("-")[0];
  return voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.toLowerCase().startsWith(base)) ?? null;
}

/** Chime, then the ticket and room in English and Kiswahili, with the device's own (offline) voices. Silent when muted or no voice exists. */
export async function announce(label: string, room: string | null): Promise<void> {
  if (typeof window === "undefined" || isMuted()) return;
  await chime();
  if (!("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  if (voices.length === 0) return;
  const { en, sw } = announcementLines(label, room);
  const enVoice = pickVoice(voices, "en-GB") ?? pickVoice(voices, "en-US");
  const swVoice = pickVoice(voices, "sw-KE") ?? pickVoice(voices, "sw-TZ");
  const say = (text: string, voice: SpeechSynthesisVoice | null, lang: string) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang ?? lang;
    if (voice) u.voice = voice;
    u.rate = 0.9;
    synth.speak(u);
  };
  say(en, enVoice, "en-GB");
  say(sw, swVoice ?? enVoice, "sw-KE");
}
