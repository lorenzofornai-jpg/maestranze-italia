"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useRef, useState } from "react";
import { FITS, type CommissionView, type MeasureGuide, type MeasurementKey } from "@maestranze/shared";
import { speechLocale, speechRecognition } from "@/components/atelier-bits";
import { AssistantFigure } from "@/components/concierge-emblem";
import { api, errorMessage } from "@/lib/api";
import { useT } from "@/lib/i18n-client";

type Stage = "loading" | "welcome" | "measure" | "fit" | "saving" | "done";

/** Dove passa il metro, sulla sagoma (viewBox 100×200). */
const LINES: Record<MeasurementKey, string> = {
  heightCm: "M86 8V192",
  weightKg: "",
  chestCm: "M30 62H70",
  waistCm: "M33 82H67",
  hipsCm: "M30 98H70",
  neckCm: "M43 38H57",
  shoulderCm: "M27 47H73",
  sleeveCm: "M27 48L19 104",
  backLengthCm: "M50 40V108",
  inseamCm: "M50 112V190",
};

/** Il primo numero di una frase («centodue» arriva già come 102 dal riconoscimento vocale). */
const numberIn = (s: string) => {
  const m = s.replace(/(\d)[\s.](?=\d{3}\b)/g, "$1").match(/\d+(?:[.,]\d+)?/);
  return m ? Number(m[0].replace(",", ".")) : null;
};

/** Parla e risolve quando ha finito (o subito, se il browser non ha la voce). */
function say(text: string, lang: string) {
  return new Promise<void>((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const v = voices.find((x) => x.lang.toLowerCase().startsWith(lang) && /premium|enhanced|natural/i.test(x.name)) ?? voices.find((x) => x.lang.toLowerCase().startsWith(lang));
    if (v) u.voice = v;
    u.lang = v?.lang ?? lang;
    u.rate = 0.97;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    setTimeout(resolve, Math.min(20_000, 1500 + text.length * 70));
  });
}

/**
 * La presa delle misure con l'assistente di bottega: la videocamera mostra il cliente con la sagoma
 * che indica dove passare il metro; l'assistente spiega a voce, ascolta il numero letto sul metro, lo
 * ripete e lo registra. A richiesta controlla la posizione da un fotogramma (che non si conserva).
 */
export function MeasureSession({ commission, discipline, onClose, onSaved }: { commission: string; discipline: string; onClose: () => void; onSaved: (c: CommissionView) => void }) {
  const t = useT();
  const [guide, setGuide] = useState<MeasureGuide | null>(null);
  const [stage, setStage] = useState<Stage>("loading");
  const [consent, setConsent] = useState(false);
  const [index, setIndex] = useState(0);
  const [values, setValues] = useState<Partial<Record<MeasurementKey, number>>>({});
  const [fit, setFit] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [heard, setHeard] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [tip, setTip] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<any>(null);
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);

  useEffect(() => {
    api<MeasureGuide>(`/commissions/${commission}/measuring`)
      .then((g) => {
        setGuide(g);
        setStage("welcome");
      })
      .catch((err) => setError(errorMessage(t, err)));
    return () => {
      live.current = false;
      stream.current?.getTracks().forEach((x) => x.stop());
      try {
        rec.current?.abort?.();
      } catch {}
      window.speechSynthesis?.cancel();
      if (advance.current) clearTimeout(advance.current);
    };
  }, [commission, t]);

  const step = guide?.steps[index];
  const lang = guide?.language ?? "it";
  const fmt = (n: number, unit: string) => (guide?.phrases.heard ?? "{n} {unit}").replace("{n}", String(n)).replace("{unit}", unit === "kg" ? "kg" : "cm");

  const stopListening = () => {
    try {
      rec.current?.abort?.();
    } catch {}
    rec.current = null;
    setListening(false);
  };

  const record = useCallback(
    (n: number) => {
      if (!guide || !step) return;
      if (n < step.min || n > step.max) {
        setHeard(null);
        say(guide.phrases.odd ?? "", lang).then(() => live.current && listen());
        return;
      }
      setHeard(n);
      setValues((v) => ({ ...v, [step.key]: n }));
      say(fmt(n, step.unit), lang);
      // Si passa alla misura seguente da soli; «Correggi» ferma il passaggio.
      advance.current = setTimeout(() => next(), 2200);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [guide, step, lang],
  );

  const listen = useCallback(() => {
    const R = speechRecognition();
    if (!R || !guide) return;
    stopListening();
    const r = new R();
    r.lang = speechLocale(guide.language);
    r.continuous = false;
    r.interimResults = false;
    r.onresult = (e: any) => {
      const said = String(e.results[0]?.[0]?.transcript ?? "");
      const n = numberIn(said);
      if (n != null) record(n);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [guide, record]);

  // A ogni misura: l'assistente spiega, poi ascolta.
  useEffect(() => {
    if (stage !== "measure" || !step || !guide) return;
    setHeard(null);
    setTip(null);
    setTyped("");
    let cancelled = false;
    say(`${step.title}. ${step.how} ${guide.phrases.ask ?? ""}`, lang).then(() => !cancelled && live.current && listen());
    return () => {
      cancelled = true;
      stopListening();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, index]);

  const start = async () => {
    if (!guide) return;
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false });
      if (video.current) video.current.srcObject = stream.current;
    } catch {
      setCameraOff(true);
    }
    await say(guide.phrases.intro ?? "", lang);
    setIndex(0);
    setStage("measure");
  };

  function next() {
    if (advance.current) clearTimeout(advance.current);
    advance.current = null;
    if (!guide) return;
    if (index + 1 < guide.steps.length) setIndex((i) => i + 1);
    else {
      setStage("fit");
      say(guide.phrases.fit ?? "", lang);
    }
  }

  const back = () => {
    if (advance.current) clearTimeout(advance.current);
    setIndex((i) => Math.max(0, i - 1));
  };

  const correct = () => {
    if (advance.current) clearTimeout(advance.current);
    advance.current = null;
    setHeard(null);
    listen();
  };

  const check = async () => {
    if (!video.current || !step || checking) return;
    const v = video.current;
    const w = 640;
    const h = Math.round((v.videoHeight / Math.max(1, v.videoWidth)) * w) || 480;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")?.drawImage(v, 0, 0, w, h);
    const image = canvas.toDataURL("image/jpeg", 0.7).split(",")[1] ?? "";
    setChecking(true);
    stopListening();
    try {
      const r = await api<{ ok: boolean; tip: string }>(`/commissions/${commission}/measuring/check`, { body: { key: step.key, image } });
      setTip({ ok: r.ok, text: r.tip });
      await say(r.tip, lang);
      if (live.current) listen();
    } catch (err) {
      setTip({ ok: false, text: errorMessage(t, err) });
    } finally {
      setChecking(false);
    }
  };

  const save = async () => {
    if (!guide) return;
    setStage("saving");
    try {
      const view = await api<CommissionView>(`/commissions/${commission}/measurements`, { body: { measurements: { ...values, fit }, consent: true } });
      setStage("done");
      await say(guide.phrases.done ?? "", lang);
      onSaved(view);
    } catch (err) {
      setError(errorMessage(t, err));
      setStage("fit");
    }
  };

  const name = guide?.assistantName ?? t("bt.assistant");
  const progress = guide ? `${Math.min(index + 1, guide.steps.length)} / ${guide.steps.length}` : "";

  return (
    <div className="ms" role="dialog" aria-modal="true" aria-label={t("ms.title")}>
      <div className="ms-stage">
        <video ref={video} className={`ms-video ${cameraOff ? "off" : ""}`} autoPlay playsInline muted />
        {stage === "measure" && step && LINES[step.key] && (
          <svg className="ms-silhouette" viewBox="0 0 100 200" aria-hidden="true">
            <path className="ms-body" d="M50 10c-6 0-10 5-10 12s4 13 10 13 10-6 10-13-4-12-10-12zM44 37h12l17 10 6 58-6 2-8-44v40l4 86h-9l-5-74-5 74h-9l4-86V63l-8 44-6-2 6-58z" />
            <path className="ms-line" d={LINES[step.key]} />
          </svg>
        )}
        {(stage === "welcome" || stage === "loading") && <div className="ms-veil" />}
      </div>

      <aside className="ms-panel">
        <div className="ms-head">
          <span className="ms-portrait">
            <AssistantFigure discipline={discipline} mood={stage === "measure" ? "measuring" : "idle"} size={64} />
          </span>
          <span>
            <span className="ms-name">{name}</span>
            <span className="cg-disclosure">{t("ms.role")}</span>
          </span>
          <button type="button" className="cg-close" onClick={onClose} aria-label={t("cg.summary.close")}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {error && <p className="notice error">{error}</p>}

        {stage === "welcome" && guide && (
          <div className="ms-body-text">
            <span className="eyebrow plain">{t("ms.title")}</span>
            <p className="ms-say">{guide.phrases.intro}</p>
            <ul className="ms-list">
              <li>{t("ms.need.tape")}</li>
              <li>{t("ms.need.helper")}</li>
              <li>{t("ms.need.voice")}</li>
            </ul>
            <label className="check">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>{t("ms.consent")}</span>
            </label>
            <button type="button" className="btn" disabled={!consent} onClick={start}>
              {t("ms.start")} <span className="arrow" />
            </button>
          </div>
        )}

        {stage === "measure" && step && (
          <div className="ms-body-text">
            <span className="ms-progress">{progress}</span>
            <h2 className="display ms-title">{step.title}</h2>
            <p className="ms-say">{step.how}</p>
            <div className={`ms-heard ${heard != null ? "on" : ""}`} aria-live="polite">
              {heard != null ? (
                <>
                  <span className="ms-number">{heard}</span>
                  <span className="ms-unit">{step.unit}</span>
                </>
              ) : (
                <span className="ms-listening">
                  {listening && <span className="ms-mic" aria-hidden="true" />}
                  {listening ? t("ms.listening") : t("ms.say_number")}
                </span>
              )}
            </div>
            {tip && <p className={`ms-tip ${tip.ok ? "ok" : ""}`}>{tip.text}</p>}
            <form
              className="ms-typed"
              onSubmit={(e) => {
                e.preventDefault();
                const n = numberIn(typed);
                if (n != null) record(n);
              }}
            >
              <input inputMode="decimal" value={typed} onChange={(e) => setTyped(e.target.value.replace(/[^\d.,]/g, ""))} placeholder={`${step.min}–${step.max} ${step.unit}`} aria-label={step.title} />
              <button type="submit" className="link">
                {t("ms.record")}
              </button>
            </form>
            <div className="ms-actions">
              {heard != null ? (
                <button type="button" className="link" onClick={correct}>
                  {t("ms.correct")}
                </button>
              ) : (
                <button type="button" className="link" onClick={listen}>
                  {t("ms.repeat")}
                </button>
              )}
              {guide?.coach && !cameraOff && step.key !== "weightKg" && (
                <button type="button" className="link" onClick={check} disabled={checking}>
                  {checking ? t("ms.checking") : t("ms.check")}
                </button>
              )}
              <button type="button" className="link" onClick={back} disabled={index === 0}>
                {t("req.back")}
              </button>
              <button type="button" className="link" onClick={next}>
                {heard != null ? t("req.next") : t("ms.skip")}
              </button>
            </div>
          </div>
        )}

        {stage === "fit" && guide && (
          <div className="ms-body-text">
            <span className="eyebrow plain">{t("measure.fit")}</span>
            <p className="ms-say">{guide.phrases.fit}</p>
            <div className="chips">
              {FITS.map((f) => (
                <button key={f} type="button" role="radio" aria-checked={fit === f} className="chip" onClick={() => setFit(f)}>
                  {t(`fit.${f}`)}
                </button>
              ))}
            </div>
            <dl className="facts-list measures">
              {guide.steps
                .filter((s) => values[s.key] != null)
                .map((s) => (
                  <div key={s.key}>
                    <dt>{s.title}</dt>
                    <dd>
                      {values[s.key]} {s.unit}
                    </dd>
                  </div>
                ))}
            </dl>
            <button type="button" className="btn" onClick={save} disabled={Object.keys(values).length === 0}>
              {t("ms.save")} <span className="arrow" />
            </button>
          </div>
        )}

        {(stage === "saving" || stage === "done") && guide && (
          <div className="ms-body-text">
            <p className="ms-say">{stage === "done" ? guide.phrases.done : t("ms.saving")}</p>
            {stage === "done" && (
              <button type="button" className="btn" onClick={onClose}>
                {t("cg.summary.close")}
              </button>
            )}
          </div>
        )}
        <p className="ms-private">{t("ms.private")}</p>
      </aside>
    </div>
  );
}
