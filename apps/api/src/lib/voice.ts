import { createHash } from "node:crypto";

/**
 * La voce degli assistenti di bottega. Con ElevenLabs la chiave resta sul server: il browser riceve
 * solo l'audio. Senza chiave il servizio è spento e la pagina usa la voce del dispositivo.
 */
export interface VoiceService {
  readonly enabled: boolean;
  speak(input: { text: string; gender: "male" | "female"; lang: string }): Promise<Buffer | null>;
}

export class NoVoice implements VoiceService {
  readonly enabled = false;
  async speak() {
    return null;
  }
}

type ElVoice = { voice_id: string; name: string; labels?: Record<string, string>; category?: string };

/** Quanto una voce è adatta: genere giusto, timbro caldo e pacato, accento italiano se c'è. */
export function scoreVoice(v: ElVoice, gender: "male" | "female", lang: string) {
  const l = Object.fromEntries(Object.entries(v.labels ?? {}).map(([k, x]) => [k, String(x).toLowerCase()]));
  if (l.gender && l.gender !== gender) return -1;
  let score = l.gender === gender ? 10 : 0;
  const text = `${l.description ?? ""} ${l.descriptive ?? ""} ${l.use_case ?? ""} ${v.name}`.toLowerCase();
  for (const w of ["warm", "calm", "soft", "gentle", "friendly", "pleasant", "smooth", "conversational", "narrat"]) if (text.includes(w)) score += 3;
  for (const w of ["deep", "raspy", "aggressive", "energetic", "excited", "news", "announcer", "child", "teen"]) if (text.includes(w)) score -= 2;
  if (lang === "it" && (l.accent ?? "").includes("ital")) score += 8;
  if ((l.age ?? "").includes("middle")) score += 2;
  return score;
}

export class ElevenLabsVoice implements VoiceService {
  readonly enabled = true;
  private voices: ElVoice[] | null = null;
  private cache = new Map<string, Buffer>();

  constructor(
    private opts: { apiKey: string; model: string; male?: string; female?: string },
    private log: (m: string) => void = () => {},
    private fetchImpl: typeof fetch = fetch,
  ) {}

  private async pick(gender: "male" | "female", lang: string) {
    const fixed = gender === "male" ? this.opts.male : this.opts.female;
    if (fixed) return fixed;
    if (!this.voices) {
      const r = await this.fetchImpl("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": this.opts.apiKey } });
      if (!r.ok) throw new Error(`voices ${r.status}`);
      this.voices = ((await r.json()) as { voices: ElVoice[] }).voices ?? [];
    }
    const best = [...this.voices].map((v) => ({ v, s: scoreVoice(v, gender, lang) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s)[0];
    return best?.v.voice_id ?? null;
  }

  async speak(input: { text: string; gender: "male" | "female"; lang: string }) {
    const text = input.text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim().slice(0, 1200);
    if (!text) return null;
    const key = createHash("sha256").update(`${input.gender}|${input.lang}|${text}`).digest("hex");
    const hit = this.cache.get(key);
    if (hit) return hit;
    try {
      const voice = await this.pick(input.gender, input.lang);
      if (!voice) return null;
      const r = await this.fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": this.opts.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({
          text,
          model_id: this.opts.model,
          // Voce calma e calda: un poco di stabilità in più, espressività moderata.
          voice_settings: { stability: 0.55, similarity_boost: 0.75, style: 0.25, use_speaker_boost: true },
        }),
      });
      if (!r.ok) {
        this.log(`[voce] ElevenLabs ha risposto ${r.status}`);
        return null;
      }
      const audio = Buffer.from(await r.arrayBuffer());
      // Le frasi ripetute (istruzioni delle misure) non si pagano due volte.
      if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, audio);
      return audio;
    } catch (err) {
      this.log(`[voce] non disponibile: ${(err as Error).message}`);
      return null;
    }
  }
}
