import { afterEach, describe, expect, it } from "vitest";
import { ElevenLabsVoice, scoreVoice } from "../src/lib/voice";
import { setupApp, type TestApp } from "./helpers";

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const VOICES: { voice_id: string; name: string; labels: Record<string, string> }[] = [
  { voice_id: "f1", name: "Rachel", labels: { gender: "female", description: "calm", accent: "american" } },
  { voice_id: "m1", name: "Arnold", labels: { gender: "male", description: "raspy", accent: "american" } },
  { voice_id: "m2", name: "Antonio", labels: { gender: "male", description: "warm", accent: "italian", age: "middle aged" } },
];

describe("la voce degli assistenti", () => {
  it("sceglie una voce del genere giusto, calda, con accento italiano se c'è", () => {
    const best = (g: "male" | "female") => [...VOICES].sort((a, b) => scoreVoice(b, g, "it") - scoreVoice(a, g, "it"))[0]!.voice_id;
    expect(best("male")).toBe("m2");
    expect(best("female")).toBe("f1");
    expect(scoreVoice(VOICES[0]!, "male", "it")).toBe(-1);
  });

  it("ElevenLabs: chiave solo sul server, audio in risposta, frasi ripetute dalla memoria", async () => {
    const calls: { url: string; headers: Record<string, string>; body?: string }[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: init?.headers as Record<string, string>, body: init?.body as string });
      if (url.endsWith("/v1/voices")) return new Response(JSON.stringify({ voices: VOICES }));
      return new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), { headers: { "content-type": "audio/mpeg" } });
    }) as typeof fetch;
    const voice = new ElevenLabsVoice({ apiKey: "xi-test", model: "eleven_multilingual_v2" }, () => {}, fakeFetch);
    t = await setupApp({ voice });
    const r = await t.app.inject({ method: "POST", url: "/v1/voice", payload: { text: "Buongiorno, sono Gennaro.", gender: "male", lang: "it" } });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toMatch(/audio\/mpeg/);
    expect(calls[1]!.url).toContain("/text-to-speech/m2");
    expect(calls[1]!.headers["xi-api-key"]).toBe("xi-test");
    expect(JSON.parse(calls[1]!.body!).model_id).toBe("eleven_multilingual_v2");
    await t.app.inject({ method: "POST", url: "/v1/voice", payload: { text: "Buongiorno, sono Gennaro.", gender: "male", lang: "it" } });
    expect(calls).toHaveLength(2);
  });

  it("senza chiave il servizio è spento", async () => {
    t = await setupApp();
    expect((await t.app.inject({ method: "GET", url: "/v1/voice/status" })).json()).toEqual({ enabled: false });
    expect((await t.app.inject({ method: "POST", url: "/v1/voice", payload: { text: "Ciao", gender: "male" } })).statusCode).toBe(503);
  });
});
