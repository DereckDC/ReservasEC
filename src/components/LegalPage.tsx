import React from 'react';
import { ArrowLeft } from 'lucide-react';
import type { LegalDocument } from '../content/legal';
import { WHATSAPP_SALES } from '../content/landing';

interface LegalPageProps {
  document: LegalDocument;
  onBack: () => void;
}

/** Política de privacidad y términos de uso. */
export default function LegalPage({ document: doc, onBack }: LegalPageProps) {
  return (
    <article className="max-w-3xl mx-auto px-4 sm:px-6 py-10 text-slate-700" id="legal-page">
      <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 mb-6 cursor-pointer">
        <ArrowLeft className="w-4 h-4" />
        Volver al inicio
      </button>
      <h1 className="font-display font-bold text-3xl text-slate-900">{doc.title}</h1>
      <p className="text-sm text-slate-500 mt-2">Última actualización: {doc.updated}</p>
      <p className="text-base leading-relaxed mt-5">{doc.intro}</p>
      {doc.sections.map((section) => (
        <section key={section.title} className="mt-8">
          <h2 className="font-display font-bold text-xl text-slate-900">{section.title}</h2>
          {section.items && (
            <ul className="list-disc pl-5 mt-3 space-y-2 text-base leading-relaxed">
              {section.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          )}
          {section.paragraphs?.map((p) => <p key={p} className="text-base leading-relaxed mt-3">{p}</p>)}
        </section>
      ))}
      <a
        href={`https://wa.me/${WHATSAPP_SALES}?text=${encodeURIComponent(`Hola, tengo una consulta sobre: ${doc.title}`)}`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex mt-10 bg-slate-900 hover:bg-slate-700 text-white text-sm font-semibold px-5 py-3 rounded-lg"
      >
        Escribir por WhatsApp
      </a>
    </article>
  );
}
