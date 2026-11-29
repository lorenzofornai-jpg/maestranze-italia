"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from "react";
import { AssistantFigure } from "@/components/concierge-emblem";
import { Item, Prose, type Guest, type Speaker } from "@/components/concierge-room";
import { useDictation } from "@/components/atelier-bits";
import { useConversationStream } from "@/lib/conversation-stream";
import { useLocale, useT } from "@/lib/i18n-client";

const VOICE_PREF = "mi_bottega_voice";

/** Legge ad alta voce, con la voce del browser nella lingua indicata (se c'è). */
export function speak(text: string, lang: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const clean = text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return;
  const u = new SpeechSynthesisUtterance(clean);
  const voices = window.speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang.toLowerCase().startsWith(lang) && /premium|enhanced|natural/i.test(v.name)) ?? voices.find((v) => v.lang.toLowerCase().startsWith(lang));
  if (voice) u.voice = voice;
  u.lang = voice?.lang ?? lang;
  u.rate = 0.98;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

/**
 * La bottega: una stanza chiara, luce di finestra sul banco. L'assistente accoglie il cliente, lo guida
 * tra i pezzi della Maison e, per la sartoria, prepara con lui la richiesta su misura.
 */
export type BottegaMaison = { slug: string; name: string; discipline: string; assistantName: string | null; city: string };

export function BottegaRoom({ maison, compact = false, onClose, commissionId }: { maison: BottegaMaison; compact?: boolean; onClose?: () => void; commissionId?: string | null }) {
  const t = useT();
  const locale = useLocale();
  const storeKey = `mi_bottega_${maison.slug}`;
  const name = maison.assistantName ?? t("bt.assistant");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [guest, setGuest] = useState<Guest>(undefined);
  const [text, setText] = useState("");
  const [voice, setVoice] = useState(false);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const conv = useConversationStream({
    endpoint: `/api/v1/maisons/${maison.slug}/assistant`,
    locale,
    onSession: (id) => {
      try {
        localStorage.setItem(storeKey, id);
      } catch {}
    },
    messages: { failed: t("cg.failed"), tooLong: t("cg.too_long"), unavailable: t("bt.unavailable") },
    // Nell'Atelier l'assistente riceve la commissione aperta: è il contesto più importante.
    extra: commissionId ? { commissionId } : undefined,
  });
  const { items, setItems, live, busy, notice, sessionId, setSessionId } = conv;
  const dict = useDictation(locale, (s) => setText((v) => (v ? `${v.trimEnd()} ${s}` : s)));

  useEffect(() => {
    fetch("/api/v1/concierge/status")
      .then((r) => r.json())
      .then((r) => setEnabled(!!r.enabled))
      .catch(() => setEnabled(false));
    fetch("/api/v1/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((r) => setGuest(r?.user ? { role: r.user.role } : null))
      .catch(() => setGuest(null));
    try {
      setVoice(localStorage.getItem(VOICE_PREF) === "1");
      const saved = localStorage.getItem(storeKey);
      if (saved)
        fetch(`/api/v1/concierge/sessions/${saved}`, { credentials: "same-origin" })
          .then((r) => (r.ok ? r.json() : null))
          .then((r) => {
            if (r?.items) {
              setItems(r.items);
              setSessionId(r.sessionId);
            }
          })
          .catch(() => {});
    } catch {}
  }, [storeKey, setItems, setSessionId]);

  useEffect(() => {
    if (items.length || live) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [items.length, live]);

  const send = async (raw: string) => {
    if (!raw.trim() || busy) return;
    setText("");
    await conv.send(raw, (reply) => voiceRef.current && speak(reply, locale));
    input.current?.focus();
  };

  const toggleVoice = () => {
    const next = !voice;
    setVoice(next);
    try {
      localStorage.setItem(VOICE_PREF, next ? "1" : "0");
    } catch {}
    if (!next) window.speechSynthesis?.cancel();
    // Il primo tocco «sblocca» la voce su iPhone e iPad.
    else speak(t("bt.voice.on"), locale);
  };

  const leave = () => {
    try {
      localStorage.removeItem(storeKey);
    } catch {}
    window.speechSynthesis?.cancel();
    setItems([]);
    setSessionId(null);
  };

  const speaker: Speaker = { name, figure: (mood) => <AssistantFigure discipline={maison.discipline} mood={mood} size={26} /> };
  const empty = items.length === 0 && !live;
  const tailor = maison.discipline === "TAILORING";
  const suggestions = tailor ? [1, 2, 3] : [4, 5, 6];

  return (
    <div className={`bt-room ${empty ? "empty" : ""} ${compact ? "compact" : ""}`}>
      {compact && (
        <header className="cg-drawer-head bt-drawer-head">
          <span className="ms-portrait">
            <AssistantFigure discipline={maison.discipline} mood={busy ? "writing" : "idle"} size={52} />
          </span>
          <span className="cg-drawer-title">
            <span className="display">{name}</span>
            <span className="cg-disclosure">{t("bt.eyebrow", { maison: maison.name })}</span>
          </span>
          {onClose && (
            <button type="button" className="cg-close" onClick={onClose} aria-label={t("cg.summary.close")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </header>
      )}
      {!compact && (
      <header className="bt-welcome">
        <span className="bt-portrait">
          <AssistantFigure discipline={maison.discipline} mood={busy ? "writing" : empty ? "arrive" : "idle"} size={104} />
        </span>
        <span className="eyebrow">{t("bt.eyebrow", { maison: maison.name })}</span>
        <h1 className="display bt-name">{name}</h1>
        <p className="bt-intro">{t(tailor ? "bt.intro.tailor" : "bt.intro", { name, maison: maison.name, city: maison.city })}</p>
        <p className="cg-disclosure">{t("bt.disclosure")}</p>
      </header>
      )}

      {enabled === false && <p className="bt-notice">{t("bt.unavailable")}</p>}

      {!empty && (
        <ol className="cg-thread bt-thread" aria-live="polite">
          {items.map((item, i) => (
            <Item key={i} item={item} sessionId={sessionId} guest={guest} speaker={speaker} />
          ))}
          {live && (
            <li className="cg-line">
              <span className="cg-who">
                {speaker.figure("writing")}
                {name}
              </span>
              <div className="cg-prose" dir="auto">
                <Prose text={live} />
              </div>
            </li>
          )}
          {busy && !live && (
            <li className="cg-writing">
              <AssistantFigure discipline={maison.discipline} mood="writing" size={32} />
              <span>{t("bt.writing", { name })}</span>
            </li>
          )}
        </ol>
      )}
      <div ref={end} />
      {notice && <p className="bt-notice">{notice}</p>}

      {enabled !== false && (
        <form
          className="cg-input bt-input"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            ref={input}
            rows={1}
            value={text}
            dir="auto"
            maxLength={2000}
            placeholder={dict.listening ? t("at.dictate.listening") : t("bt.placeholder", { name })}
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(e.target.scrollHeight, 220)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(text);
              }
            }}
          />
          {dict.supported && (
            <button type="button" className={`bt-mic ${dict.listening ? "on" : ""}`} onClick={() => (dict.listening ? dict.stop() : dict.start())} aria-label={t("at.dictate")} aria-pressed={dict.listening}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
          )}
          <button type="submit" className="cg-send" disabled={busy || !text.trim()} aria-label={t("cg.send")}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12h15M13 6l6 6-6 6" />
            </svg>
          </button>
        </form>
      )}

      <div className="bt-tools">
        <button type="button" className={`bt-voice ${voice ? "on" : ""}`} onClick={toggleVoice} aria-pressed={voice}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 9h4l5-4v14l-5-4H4z" />
            {voice && <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
          </svg>
          {voice ? t("bt.voice.off") : t("bt.voice")}
        </button>
        {!empty && (
          <button type="button" className="bt-leave" onClick={leave}>
            {t("bt.leave")}
          </button>
        )}
      </div>

      {empty && enabled !== false && (
        <ul className="cg-suggestions bt-suggestions">
          {suggestions.map((n) => (
            <li key={n}>
              <button type="button" onClick={() => send(t(`bt.suggest.${n}`))}>
                {t(`bt.suggest.${n}`)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
