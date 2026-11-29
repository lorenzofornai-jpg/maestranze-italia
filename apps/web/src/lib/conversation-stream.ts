"use client";

import { useRef, useState } from "react";
import type { ConciergeEvent, ConciergeItem } from "@maestranze/shared";

/**
 * Conversazione trasmessa riga per riga (NDJSON) con il Concierge o con un assistente di bottega:
 * il testo compare mentre viene scritto, schede e bozze arrivano al loro posto.
 */
export function useConversationStream(opts: {
  endpoint: string;
  locale: string;
  onSession?: (id: string) => void;
  messages: { failed: string; tooLong: string; unavailable: string };
  /** Campi in più per ogni messaggio (es. la commissione aperta nell'Atelier). */
  extra?: Record<string, unknown>;
}) {
  const [items, setItems] = useState<ConciergeItem[]>([]);
  const [live, setLive] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const session = useRef<string | null>(null);
  session.current = sessionId;

  const send = async (raw: string, onReply?: (text: string) => void) => {
    const message = raw.trim();
    if (!message || busy) return false;
    setBusy(true);
    setNotice(null);
    setItems((list) => [...list, { kind: "guest", text: message }]);
    let buffer = "";
    let replied = "";
    const flush = () => {
      const said = buffer.trim();
      buffer = "";
      setLive("");
      if (said) {
        replied += (replied ? " " : "") + said;
        setItems((list) => [...list, { kind: "concierge", text: said }]);
      }
    };
    try {
      const res = await fetch(opts.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ text: message, sessionId: session.current, locale: opts.locale, ...opts.extra }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.code ?? "generic");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const e = JSON.parse(line) as ConciergeEvent;
          if (e.type === "session") {
            setSessionId(e.sessionId);
            session.current = e.sessionId;
            opts.onSession?.(e.sessionId);
          } else if (e.type === "text") {
            buffer += e.delta;
            setLive(buffer);
          } else if (e.type === "item") {
            flush();
            setItems((list) => [...list, e.item]);
          } else if (e.type === "error") {
            throw new Error(e.code);
          } else if (e.type === "done") finished = true;
        }
      }
      flush();
      if (!finished) setNotice(opts.messages.failed);
      else if (replied) onReply?.(replied);
    } catch (err) {
      flush();
      const code = (err as Error).message;
      setNotice(code === "CONCIERGE_LONG_CONVERSATION" ? opts.messages.tooLong : code === "CONCIERGE_UNAVAILABLE" ? opts.messages.unavailable : opts.messages.failed);
    } finally {
      setBusy(false);
    }
    return true;
  };

  return { items, setItems, live, busy, notice, setNotice, sessionId, setSessionId, send };
}
