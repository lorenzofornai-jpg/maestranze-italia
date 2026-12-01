"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AssistantFigure, ConciergeSigil } from "@/components/concierge-emblem";
import { ConciergeRoom } from "@/components/concierge-room";
import { BottegaRoom, type BottegaMaison } from "@/components/bottega-room";
import { useConciergePresence } from "@/lib/concierge-presence";
import { useLocale, useT } from "@/lib/i18n-client";

/**
 * Il cerchio del Concierge, in basso a sinistra su tutte le pagine: il campanello quando attende,
 * lui in persona quando è con il cliente. Toccandolo, la conversazione si apre in un pannello di lato,
 * così si continua a parlargli mentre si visitano le Maison.
 */
export function ConciergeDock() {
  const t = useT();
  const locale = useLocale();
  const pathname = usePathname() ?? "";
  const { active } = useConciergePresence();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  // Dentro una Maison (la sua pagina, la richiesta su misura, la commissione nell'Atelier) il cerchio
  // è del suo assistente di bottega; il Concierge resta fuori, nelle pagine del portale.
  const maisonSlug = pathname.match(/^\/(?:it|en)\/maison\/([^/?#]+)/)?.[1] ?? null;
  const commissionId = pathname.match(/^\/(?:it|en)\/area\/atelier\/([0-9a-f-]{36})/)?.[1] ?? null;
  const [bottega, setBottega] = useState<BottegaMaison | null>(null);
  useEffect(() => {
    setBottega(null);
    setOpen(false);
    const load = async () => {
      let slug = maisonSlug;
      if (!slug && commissionId) {
        const c = await fetch(`/api/v1/commissions/${commissionId}`, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null));
        slug = c?.maison?.slug ?? null;
      }
      if (!slug) return;
      const m = await fetch(`/api/v1/maisons/${encodeURIComponent(slug)}`, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null));
      if (m) setBottega({ slug: m.slug, name: m.name, discipline: m.discipline, assistantName: m.assistantName, assistantVoice: m.assistantVoice, city: m.city });
    };
    load().catch(() => {});
  }, [maisonSlug, commissionId]);

  useEffect(() => {
    fetch("/api/v1/concierge/status")
      .then((r) => r.json())
      .then((r) => setEnabled(!!r.enabled))
      .catch(() => {});
  }, []);
  // Se il Concierge se ne va, il pannello si chiude.
  useEffect(() => {
    if (!active) setOpen(false);
  }, [active]);
  // L'assistente propone di prendere le misure: il pannello si chiude e si apre la sessione.
  useEffect(() => {
    const close = () => setOpen(false);
    window.addEventListener("mi-open-measure", close);
    return () => window.removeEventListener("mi-open-measure", close);
  }, []);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  // Nel salotto il Concierge è già lì, in bottega l'assistente è già al banco; nelle pagine di accesso non serve.
  if (!enabled || /^\/(it|en)\/(concierge|accedi|registrati|attiva|nuova-password|password-dimenticata)(\/|$)/.test(pathname) || /\/bottega$/.test(pathname)) return null;

  if (maisonSlug || commissionId) {
    if (!bottega) return null;
    const who = bottega.assistantName ?? t("bt.assistant");
    const label = t("bt.dock", { name: who });
    return (
      <>
        <button type="button" className={`cg-dock bt-dock ${open ? "open" : ""}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={label}>
          <span className="bt-dock-portrait">
            <AssistantFigure discipline={bottega.discipline} size={40} />
          </span>
          <span className="cg-dock-label">{label}</span>
        </button>
        <div className={`cg-drawer ${open ? "open" : ""}`} aria-hidden={!open}>
          <div className="cg-drawer-backdrop" onClick={() => setOpen(false)} />
          <aside className="cg-drawer-panel bottega" role="dialog" aria-label={who}>
            {open && <BottegaRoom maison={bottega} compact commissionId={commissionId} onClose={() => setOpen(false)} />}
          </aside>
        </div>
      </>
    );
  }

  const label = active ? t("cg.dock.open") : t("cg.dock.call");
  return (
    <>
      {active ? (
        <button type="button" className={`cg-dock ${open ? "open" : ""}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={label}>
          <ConciergeSigil present size={40} />
          <span className="cg-dock-label">{label}</span>
        </button>
      ) : (
        <Link href={`/${locale}/concierge?chiama=1`} className="cg-dock" aria-label={label}>
          <ConciergeSigil present={false} size={40} />
          <span className="cg-dock-label">{label}</span>
        </Link>
      )}
      {active && (
        <div className={`cg-drawer ${open ? "open" : ""}`} aria-hidden={!open}>
          <div className="cg-drawer-backdrop" onClick={() => setOpen(false)} />
          <aside className="cg-drawer-panel concierge" role="dialog" aria-label={t("cg.name")}>
            {open && <ConciergeRoom compact onClose={() => setOpen(false)} />}
          </aside>
        </div>
      )}
    </>
  );
}
