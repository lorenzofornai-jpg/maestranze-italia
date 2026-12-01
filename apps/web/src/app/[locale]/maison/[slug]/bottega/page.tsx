import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { PublicMaison } from "@maestranze/shared";
import { BottegaRoom } from "@/components/bottega-room";
import { Footer, Header } from "@/components/header";
import { isLocale, translate } from "@/lib/i18n";
import { serverApi } from "@/lib/server-api";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const m = await serverApi<PublicMaison>(`/maisons/${encodeURIComponent(slug)}`);
  return m ? { title: translate(isLocale(raw) ? raw : "it", "bt.title", { maison: m.name }) } : {};
}

export default async function BottegaPage({ params }: { params: Params }) {
  const { slug } = await params;
  const m = await serverApi<PublicMaison>(`/maisons/${encodeURIComponent(slug)}`);
  if (!m) notFound();
  return (
    <>
      <Header />
      <main className="bottega">
        <div className="wrap">
          <BottegaRoom maison={{ slug: m.slug, name: m.name, discipline: m.discipline, assistantName: m.assistantName, assistantVoice: m.assistantVoice, city: m.city }} />
        </div>
      </main>
      <Footer />
    </>
  );
}
