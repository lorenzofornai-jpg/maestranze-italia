import { afterEach, describe, expect, it } from "vitest";
import type { ConciergeModel } from "../src/concierge/service";
import type { MeasureCoach } from "../src/atelier/measure";
import { SESSION_COOKIE } from "../src/app";
import { activeAccount, approveMaison, setupApp, type TestApp } from "./helpers";

let t: TestApp;
afterEach(async () => {
  await t?.close();
});
type Block = { type: string; [k: string]: unknown };
const as = (c: string) => ({ cookies: { [SESSION_COOKIE]: c } });
const lines = (body: string) => body.trim().split("\n").map((l) => JSON.parse(l));

function scripted(turns: { text?: string; tools?: { name: string; input: unknown }[] }[]) {
  const systems: string[] = [];
  const toolNames: string[][] = [];
  let i = 0;
  const model: ConciergeModel = {
    enabled: true,
    async turn(input, onText) {
      systems.push(input.system);
      toolNames.push(input.tools.map((x) => x.name));
      const step = turns[i++] ?? { text: "…" };
      const content: Block[] = [];
      if (step.text) {
        onText(step.text);
        content.push({ type: "text", text: step.text });
      }
      for (const [k, tool] of (step.tools ?? []).entries()) content.push({ type: "tool_use", id: `tu_${i}_${k}`, name: tool.name, input: tool.input });
      return { content, stop_reason: step.tools?.length ? "tool_use" : "end_turn" };
    },
  };
  return { model, systems, toolNames };
}

async function tailor() {
  const m = await approveMaison(t);
  await t.pool.query("update maisons set accepts_commissions = true, assistant_name = 'Gennaro' where id = $1", [m.maisonId]);
  const { rows } = await t.pool.query("select slug from maisons where id = $1", [m.maisonId]);
  const products = await t.pool.query("select slug from products where maison_id = $1", [m.maisonId]);
  return { ...m, slug: rows[0].slug as string, productSlug: products.rows[0].slug as string };
}

describe("l'assistente di bottega", () => {
  it("conosce la sua bottega, mostra i pezzi, prepara la bozza per la sua Maison", async () => {
    const { model, systems, toolNames } = scripted([]);
    t = await setupApp({ concierge: model });
    const m = await tailor();
    // Copione dopo aver conosciuto lo slug del prodotto
    const script = scripted([
      { text: "Benvenuto in bottega, sono Gennaro, l'assistente: un assistente automatico.", tools: [{ name: "present_products", input: { slugs: [m.productSlug, "inesistente"] } }] },
      { tools: [{ name: "draft_bespoke_brief", input: { slug: "altra-maison", garment: "JACKET", description: "Una giacca per l'estate." } }] },
      { text: "Ecco la bozza." },
    ]);
    Object.assign(model, { turn: script.model.turn });
    const res = await t.app.inject({ method: "POST", url: `/v1/maisons/${m.slug}/assistant`, payload: { text: "Buongiorno", locale: "it" } });
    const events = lines(res.body);
    const items = events.filter((e) => e.type === "item").map((e) => e.item);
    expect(items[0]).toMatchObject({ kind: "products", maison: { slug: m.slug }, products: [{ slug: m.productSlug }] });
    expect(items[0].products).toHaveLength(1);
    expect(items[1]).toMatchObject({ kind: "draft", draft: { maison: { slug: m.slug } } });
    expect(script.systems[0]).toMatch(/You are Gennaro, the workshop assistant of Sartoria Partenopea/);
    expect(script.systems[0]).toMatch(/Tre generazioni di sarti/);
    expect(script.toolNames[0]).toEqual(["present_products", "draft_bespoke_brief"]);

    // La conversazione di bottega non si continua dal Concierge: lì ne nasce una nuova
    const sessionId = events[0].sessionId;
    const other = lines((await t.app.inject({ method: "POST", url: "/v1/concierge", payload: { text: "Salve", sessionId } })).body);
    expect(other[0].sessionId).not.toBe(sessionId);
    expect(systems.length + toolNames.length).toBe(0);
  });

  it("il Concierge conosce il nome dell'assistente e lo presenta", async () => {
    const script = scripted([{ tools: [{ name: "maison_details", input: { slug: "sartoria-partenopea" } }] }, { text: "La accoglierà Gennaro." }]);
    t = await setupApp({ concierge: script.model });
    await tailor();
    await t.app.inject({ method: "POST", url: "/v1/concierge", payload: { text: "Un abito" } });
    expect(script.systems[0]).toMatch(/introduce that assistant by name/);
    const pub = (await t.app.inject({ method: "GET", url: "/v1/maisons/sartoria-partenopea" })).json();
    expect(pub.assistantName).toBe("Gennaro");
  });
});

describe("le misure guidate", () => {
  it("guida nella lingua del cliente, controlla la posa, registra le misure", async () => {
    const coach: MeasureCoach = { enabled: true, check: async ({ step, language }) => ({ ok: false, tip: `[${language}] abbassi il metro (${step.title})` }) };
    t = await setupApp({ coach });
    const m = await tailor();
    const buyer = await activeAccount(t, { subjectType: "PERSON", fiscalCode: "RSSMRA85T10A562S", sector: "PRIVATE" });
    const brief = { garment: "SUIT_2", occasion: "WEDDING", fabric: "WOOL", description: "Abito per il matrimonio, linea morbida e spalla napoletana.", country: "JP" };
    const { id } = (await t.app.inject({ method: "POST", url: "/v1/commissions", payload: { maisonId: m.maisonId, language: "ja", brief }, ...as(buyer.cookie) })).json();

    const guide = (await t.app.inject({ method: "GET", url: `/v1/commissions/${id}/measuring`, ...as(buyer.cookie) })).json();
    expect(guide).toMatchObject({ assistantName: "Gennaro", language: "ja", coach: true });
    expect(guide.steps).toHaveLength(10);
    expect(guide.steps[2]).toMatchObject({ key: "chestCm", title: "[ja] Torace", unit: "cm" });
    expect(guide.phrases.heard).toContain("{n}");
    expect((await t.app.inject({ method: "GET", url: `/v1/commissions/${id}/measuring`, ...as(m.maker.cookie) })).statusCode).toBe(403);

    const tiny = Buffer.alloc(200, 7).toString("base64");
    const check = (await t.app.inject({ method: "POST", url: `/v1/commissions/${id}/measuring/check`, payload: { key: "waistCm", image: tiny }, ...as(buyer.cookie) })).json();
    expect(check).toEqual({ ok: false, tip: "[ja] abbassi il metro ([ja] Vita)" });

    const noConsent = await t.app.inject({ method: "POST", url: `/v1/commissions/${id}/measurements`, payload: { measurements: { chestCm: 102 } }, ...as(buyer.cookie) });
    expect(noConsent.statusCode).toBe(400);
    const saved = (await t.app.inject({ method: "POST", url: `/v1/commissions/${id}/measurements`, payload: { measurements: { chestCm: 102, waistCm: 88, fit: "REGULAR" }, consent: true }, ...as(buyer.cookie) })).json();
    expect(saved.messages.at(-1)).toMatchObject({ event: "MEASUREMENTS_TAKEN", eventData: { count: 2 } });
    const maker = (await t.app.inject({ method: "GET", url: `/v1/commissions/${id}`, ...as(m.maker.cookie) })).json();
    expect(maker.measurements).toMatchObject({ chestCm: 102, waistCm: 88, fit: "REGULAR" });
  });
});
