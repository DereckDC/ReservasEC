import { useEffect } from 'react';

/**
 * Mantiene sincronizadas las meta etiquetas al navegar dentro de la SPA.
 * El servidor ya entrega el HTML con la meta correcta en la primera carga (server/seo.ts);
 * este hook solo actualiza título, descripción, canonical, robots y Open Graph en navegaciones internas.
 */
interface SeoOptions {
  title: string;
  description?: string;
  path?: string;
  image?: string | null;
  noindex?: boolean;
  /** true = otra vista se encarga de la meta (p. ej. la página del negocio) */
  skip?: boolean;
}

const initialPath = typeof window !== 'undefined' ? window.location.pathname : '/';

function setMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function useSeo({ title, description, path, image, noindex, skip }: SeoOptions) {
  useEffect(() => {
    if (skip) return;
    const currentPath = path ?? window.location.pathname;
    document.title = title;
    if (description) {
      setMeta('name', 'description', description);
      setMeta('property', 'og:description', description);
      setMeta('name', 'twitter:description', description);
    }
    setMeta('property', 'og:title', title);
    setMeta('name', 'twitter:title', title);
    setMeta('name', 'robots', noindex ? 'noindex,nofollow' : 'index,follow,max-image-preview:large');
    if (image && /^https?:\/\//.test(image)) {
      setMeta('property', 'og:image', image);
      setMeta('name', 'twitter:image', image);
    }
    const url = `${window.location.origin}${currentPath === '/' ? '' : currentPath}`;
    setMeta('property', 'og:url', url);
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = url;
    // Los datos estructurados del servidor describen la URL inicial; al cambiar de página dejan de aplicar
    if (window.location.pathname !== initialPath) {
      document.head.querySelectorAll('script[data-seo="ssr"]').forEach((s) => s.remove());
    }
  }, [title, description, path, image, noindex, skip]);
}
