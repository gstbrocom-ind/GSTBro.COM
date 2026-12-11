import { Helmet } from 'react-helmet-async';
import { useEffect, useState, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import type { SeoMeta } from '@gst/ui';
import { subscribeToSettingsUpdates } from '@gst/ui';
import { LOCALE, API_URL } from "../../seo/meta.config";
import { useSettings } from '../../context/SettingsContext';

interface SeoHeadProps {
  meta: SeoMeta;
}

interface SeoOverride {
  meta_title?: string | null;
  meta_description?: string | null;
  meta_keywords?: string | null;
  og_title?: string | null;
  og_description?: string | null;
  og_image_url?: string | null;
  canonical_url?: string | null;
  robots?: string | null;
}

export function SeoHead({ meta }: SeoHeadProps) {
  const location = useLocation();
  const settings = useSettings();
  const siteName = settings?.siteName?.trim() || 'GSTBro';
  const faviconUrl = settings?.faviconUrl?.trim() || '';
  const [override, setOverride] = useState<SeoOverride | null>(null);

  useEffect(() => {
    if (!faviconUrl || typeof document === 'undefined') return;
    const toVariant = (size: number) =>
      /res\.cloudinary\.com\/.+\/image\/upload\/v\d+\//i.test(faviconUrl)
        ? faviconUrl.replace(
            /\/image\/upload\/(v\d+\/)/i,
            `/image/upload/w_${size},h_${size},c_pad,b_transparent,f_png/$1`
          )
        : faviconUrl;

    const existingLinks = document.head.querySelectorAll(
      'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
    );
    existingLinks.forEach((el) => el.remove());

    const specs: Array<{ rel: string; sizes?: string; href: string; type?: string }> = [
      { rel: 'icon', type: 'image/png', sizes: '96x96', href: toVariant(96) },
      { rel: 'icon', type: 'image/png', sizes: '48x48', href: toVariant(48) },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: toVariant(32) },
      { rel: 'shortcut icon', href: toVariant(96) },
      { rel: 'apple-touch-icon', sizes: '180x180', href: toVariant(180) },
    ];
    for (const s of specs) {
      const link = document.createElement('link');
      link.rel = s.rel;
      if (s.type) link.type = s.type;
      if (s.sizes) link.setAttribute('sizes', s.sizes);
      link.href = s.href;
      document.head.appendChild(link);
    }
  }, [faviconUrl]);

  const fetchSeo = useCallback(async () => {
    const path = location.pathname;
    try {
      const res = await fetch(`${API_URL}/api/settings/seo?path=${encodeURIComponent(path)}&_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (res.ok) {
        const data = await res.json();
        setOverride(data.seo);
      }
    } catch {
      // Fallback to meta defaults
    }
  }, [location.pathname]);

  useEffect(() => {
    fetchSeo();

    const unsubscribe = subscribeToSettingsUpdates((payload) => {
      if (!payload || payload.type === 'SEO_UPDATED' || payload.type === 'SETTINGS_UPDATED') {
        fetchSeo();
      }
    });

    return () => {
      unsubscribe();
    };
  }, [fetchSeo]);

  const rawTitle = override?.meta_title || meta.title;
  const title =
    siteName !== 'GSTBro' && !override?.meta_title
      ? rawTitle.replace(/\bGSTBro\b/g, siteName)
      : rawTitle;
  const description = override?.meta_description || meta.description;
  const keywords = override?.meta_keywords || meta.keywords;
  const canonical = override?.canonical_url || meta.canonical;
  const robots = override?.robots || meta.robots;
  const ogTitle = override?.og_title || meta.ogTitle || title;
  const ogDescription = override?.og_description || meta.ogDescription || description;
  const ogImage = override?.og_image_url || meta.ogImage;

  return (
    <Helmet>
      <title>{title}</title>
      <meta name="description" content={description} />
      {keywords && <meta name="keywords" content={keywords} />}
      <meta name="robots" content={robots} />
      <link rel="canonical" href={canonical} />

      <meta property="og:type" content="website" />
      <meta property="og:site_name" content={siteName} />
      <meta property="og:title" content={ogTitle} />
      <meta property="og:description" content={ogDescription} />
      <meta property="og:url" content={canonical} />
      {ogImage && <meta property="og:image" content={ogImage} />}
      <meta property="og:locale" content={LOCALE} />

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={ogTitle} />
      <meta name="twitter:description" content={ogDescription} />
      {ogImage && <meta name="twitter:image" content={ogImage} />}

      <meta name="apple-mobile-web-app-title" content={siteName} />
    </Helmet>
  );
}
