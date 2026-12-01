"use client";

/**
 * La voce dell'assistente. I browser non dicono se una voce è maschile o femminile: la si riconosce
 * dal nome, con l'elenco delle voci più diffuse (iPhone/iPad/Mac, Windows/Edge, Chrome, Android).
 */
const MALE = [
  // italiano
  "luca", "cosimo", "diego", "giuseppe", "benigno", "rinaldo",
  // inglese
  "daniel", "alex", "arthur", "aaron", "fred", "tom", "rishi", "oliver", "david", "guy", "mark", "ryan", "christopher", "eric", "andrew", "brian", "george", "james", "thomas", "uk english male",
  // altre lingue
  "thomas", "henri", "paul", "claude", "yannick", "markus", "stefan", "conrad", "killian", "jorge", "pablo", "alvaro", "juan", "carlos", "felipe", "duarte", "antonio", "xander", "maged", "naayf", "carmit", "otoya", "hattori", "keita", "kangkang", "yunxi", "yunyang", "injoon", "rahul", "hemant", "dmitri", "pavel", "yuri", "filip", "krzysztof", "tolga", "ahmet", "oskar", "magnus", "gerasimos",
  "male",
];
const FEMALE = [
  "alice", "federica", "paola", "elsa", "isabella", "elena", "chiara", "giorgia", "palmira", "pierina",
  "samantha", "karen", "moira", "tessa", "victoria", "fiona", "serena", "kate", "susan", "zira", "hazel", "libby", "sonia", "jenny", "aria", "emma", "female",
  "amelie", "audrey", "marie", "anna", "petra", "katja", "monica", "paulina", "luciana", "joana", "kyoko", "o-ren", "nanami", "ting-ting", "xiaoxiao", "yuna", "lekha", "milena", "zuzana", "yelda", "nora", "melina", "mariska", "zosia", "sara", "laila", "hoda", "salma",
];

const named = (v: SpeechSynthesisVoice, list: string[]) => {
  const n = v.name.toLowerCase();
  // Le voci «Google …» senza «Male» sono femminili.
  if (list === FEMALE && /^google/.test(n) && !/male/.test(n.replace("female", ""))) return true;
  return list.some((w) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(n));
};

let cache: SpeechSynthesisVoice[] = [];
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  cache = window.speechSynthesis.getVoices();
  // Chrome carica le voci in ritardo.
  window.speechSynthesis.addEventListener?.("voiceschanged", () => {
    cache = window.speechSynthesis.getVoices();
  });
}

/** La voce migliore per lingua e genere; se manca quella del genere giusto, il tono va corretto. */
export function pickVoice(lang: string, gender: "male" | "female" | null | undefined) {
  const all = cache.length ? cache : typeof window !== "undefined" ? window.speechSynthesis?.getVoices() ?? [] : [];
  const inLang = all.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(lang.toLowerCase()));
  const good = (v: SpeechSynthesisVoice) => /premium|enhanced|natural|neural|online/i.test(v.name);
  const sorted = [...inLang].sort((a, b) => Number(good(b)) - Number(good(a)));
  if (!gender) return { voice: sorted[0] ?? null, pitch: 1 };
  const want = sorted.find((v) => named(v, gender === "male" ? MALE : FEMALE) && !named(v, gender === "male" ? FEMALE : MALE));
  if (want) return { voice: want, pitch: 1 };
  // Nessuna voce del genere giusto: si usa la migliore disponibile con il tono spostato.
  return { voice: sorted[0] ?? null, pitch: gender === "male" ? 0.8 : 1.15 };
}

/** Prepara una frase con la voce dell'assistente. */
export function utterance(text: string, lang: string, gender: "male" | "female" | null | undefined) {
  const u = new SpeechSynthesisUtterance(text);
  const { voice, pitch } = pickVoice(lang, gender);
  if (voice) u.voice = voice;
  u.lang = voice?.lang ?? lang;
  u.pitch = pitch;
  u.rate = 0.97;
  return u;
}

// --- La voce professionale (ElevenLabs, dal portale) ---------------------------------------------

let serverVoice: Promise<boolean> | null = null;
const serverEnabled = () =>
  (serverVoice ??= fetch("/api/v1/voice/status")
    .then((r) => r.json())
    .then((r) => !!r.enabled)
    .catch(() => false));

let player: HTMLAudioElement | null = null;
const audio = () => (player ??= new Audio());

/**
 * Su iPhone e iPad l'audio parte solo dopo un tocco: lo si «sblocca» al primo gesto (inizio delle misure,
 * «Ascolta le risposte»), poi le frasi successive possono essere lette senza altri tocchi.
 */
export function unlockAudio() {
  const a = audio();
  a.muted = true;
  a.src = "data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4LjI5LjEwMAAAAAAAAAAAAAAA//tQAAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAACAAABhgC7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjU0AAAAAAAAAAAAAAAAJAAAAAAAAAAAAYYoRBqpAAAAAAD/+xBkAA/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV";
  a.play()
    .then(() => {
      a.pause();
      a.muted = false;
    })
    .catch(() => {
      a.muted = false;
    });
  void serverEnabled();
}

/** Interrompe la voce in corso (dell'una o dell'altra fonte). */
export function stopSpeaking() {
  player?.pause();
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}

/**
 * Fa parlare l'assistente: voce professionale del portale se attiva, altrimenti la voce del dispositivo
 * del genere giusto. Risolve quando la frase è finita.
 */
export async function speakText(text: string, lang: string, gender: "male" | "female" | null | undefined): Promise<void> {
  const clean = text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  if (!clean || typeof window === "undefined") return;
  stopSpeaking();
  if (await serverEnabled()) {
    try {
      const r = await fetch("/api/v1/voice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ text: clean.slice(0, 1200), gender: gender ?? "male", lang }),
      });
      if (r.ok) {
        const url = URL.createObjectURL(await r.blob());
        const a = audio();
        a.src = url;
        await new Promise<void>((resolve) => {
          const done = () => {
            URL.revokeObjectURL(url);
            resolve();
          };
          a.onended = done;
          a.onerror = done;
          a.onpause = () => a.ended || done();
          a.play().catch(done);
        });
        return;
      }
    } catch {}
  }
  // Voce del dispositivo, come riserva.
  if (!("speechSynthesis" in window)) return;
  await new Promise<void>((resolve) => {
    const u = utterance(clean, lang, gender);
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
    setTimeout(resolve, Math.min(20_000, 1500 + clean.length * 70));
  });
}
