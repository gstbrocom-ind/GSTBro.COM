const API_BASE = 'https://gstbro-api.onrender.com';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildFaviconVariant(faviconUrl: string, size: number): string {
  if (/res\.cloudinary\.com\/.+\/image\/upload\/v\d+\//i.test(faviconUrl)) {
    return faviconUrl.replace(
      /\/image\/upload\/(v\d+\/)/i,
      `/image/upload/w_${size},h_${size},c_pad,b_transparent,f_png/$1`
    );
  }
  return faviconUrl;
}

function injectFaviconIntoHtml(html: string, faviconUrl: string): string {
  const cleanUrl = faviconUrl.trim();
  if (!cleanUrl) return html;

  const icon96 = escapeHtml(buildFaviconVariant(cleanUrl, 96));
  const icon48 = escapeHtml(buildFaviconVariant(cleanUrl, 48));
  const icon192 = escapeHtml(buildFaviconVariant(cleanUrl, 192));
  const icon32 = escapeHtml(buildFaviconVariant(cleanUrl, 32));
  const icon16 = escapeHtml(buildFaviconVariant(cleanUrl, 16));
  const icon180 = escapeHtml(buildFaviconVariant(cleanUrl, 180));

  // Remove static icon links so browsers and Googlebot use the active Super Admin favicon
  let out = html
    .replace(/<link[^>]*rel="(?:shortcut )?icon"[^>]*>\s*/gi, '')
    .replace(/<link[^>]*rel="apple-touch-icon"[^>]*>\s*/gi, '');

  const iconTags = [
    `<link rel="icon" type="image/png" sizes="96x96" href="${icon96}" />`,
    `<link rel="icon" type="image/png" sizes="48x48" href="${icon48}" />`,
    `<link rel="icon" type="image/png" sizes="192x192" href="${icon192}" />`,
    `<link rel="icon" type="image/png" sizes="32x32" href="${icon32}" />`,
    `<link rel="icon" type="image/png" sizes="16x16" href="${icon16}" />`,
    `<link rel="shortcut icon" href="${icon96}" />`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${icon180}" />`,
  ].join('\n    ');

  return out.replace('</head>', `    ${iconTags}\n  </head>`);
}

function injectSeoIntoHtml(html: string, seo: Record<string, any>): string {
  let out = html;
  const title = typeof seo.meta_title === 'string' ? seo.meta_title.trim() : '';
  const desc = typeof seo.meta_description === 'string' ? seo.meta_description.trim() : '';
  const keywords = typeof seo.meta_keywords === 'string' ? seo.meta_keywords.trim() : '';
  const canonical = typeof seo.canonical_url === 'string' ? seo.canonical_url.trim() : '';
  const robots = typeof seo.robots === 'string' ? seo.robots.trim() : '';
  const ogTitle = (typeof seo.og_title === 'string' ? seo.og_title.trim() : '') || title;
  const ogDesc = (typeof seo.og_description === 'string' ? seo.og_description.trim() : '') || desc;
  const ogImage = typeof seo.og_image_url === 'string' ? seo.og_image_url.trim() : '';

  if (title) {
    out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title data-rh="true">${escapeHtml(title)}</title>`);
  }
  if (desc) {
    out = out.replace(/(<meta[^>]*name="description"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(desc)}$2`);
  }
  if (keywords) {
    if (/name="keywords"/i.test(out)) {
      out = out.replace(/(<meta[^>]*name="keywords"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(keywords)}$2`);
    } else {
      out = out.replace('</head>', `<meta data-rh="true" name="keywords" content="${escapeHtml(keywords)}"/></head>`);
    }
  }
  if (robots) {
    out = out.replace(/(<meta[^>]*name="robots"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(robots)}$2`);
  }
  if (canonical) {
    out = out.replace(/(<link[^>]*rel="canonical"[^>]*href=")[^"]*(")/i, `$1${escapeHtml(canonical)}$2`);
    out = out.replace(/(<meta[^>]*property="og:url"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(canonical)}$2`);
  }
  if (ogTitle) {
    out = out.replace(/(<meta[^>]*property="og:title"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(ogTitle)}$2`);
    out = out.replace(/(<meta[^>]*name="twitter:title"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(ogTitle)}$2`);
  }
  if (ogDesc) {
    out = out.replace(/(<meta[^>]*property="og:description"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(ogDesc)}$2`);
    out = out.replace(/(<meta[^>]*name="twitter:description"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(ogDesc)}$2`);
  }
  if (ogImage) {
    out = out.replace(/(<meta[^>]*property="og:image"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(ogImage)}$2`);
    out = out.replace(/(<meta[^>]*name="twitter:image"[^>]*content=")[^"]*(")/i, `$1${escapeHtml(ogImage)}$2`);
  }
  return out;
}

export const config = {
  matcher: [
    '/',
    '/services',
    '/services/:path*',
    '/pricing',
    '/how-it-works',
    '/resources',
    '/hsn-sac-search',
    '/contact',
    '/about',
    '/refund-policy',
    '/privacy',
    '/terms',
  ],
};

export default async function middleware(request: Request): Promise<Response | undefined> {
  if (request.method !== 'GET' || request.headers.get('x-seo-bypass') === '1') {
    return undefined;
  }

  const url = new URL(request.url);
  if (url.hostname === 'www.gstbro.com') {
    return undefined;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const [seoRes, pubRes] = await Promise.all([
      fetch(`${API_BASE}/api/settings/seo?path=${encodeURIComponent(url.pathname)}`, {
        signal: controller.signal,
      }).catch(() => null),
      fetch(`${API_BASE}/api/settings/public`, {
        signal: controller.signal,
      }).catch(() => null),
    ]);
    clearTimeout(timeout);

    const seoJson = seoRes && seoRes.ok
      ? ((await seoRes.json()) as { seo?: Record<string, any> | null })
      : null;
    const pubJson = pubRes && pubRes.ok
      ? ((await pubRes.json()) as { faviconUrl?: string | null })
      : null;

    const seoData = seoJson?.seo || null;
    const faviconUrl = typeof pubJson?.faviconUrl === 'string' ? pubJson.faviconUrl.trim() : '';

    if (!seoData && !faviconUrl) return undefined;

    const originRes = await fetch(request.url, {
      headers: {
        'x-seo-bypass': '1',
        'accept': request.headers.get('accept') || 'text/html',
      },
    });
    const contentType = originRes.headers.get('content-type') || '';
    if (!originRes.ok || !contentType.includes('text/html')) {
      return undefined;
    }

    let updatedHtml = await originRes.text();
    if (seoData) {
      updatedHtml = injectSeoIntoHtml(updatedHtml, seoData);
    }
    if (faviconUrl) {
      updatedHtml = injectFaviconIntoHtml(updatedHtml, faviconUrl);
    }
    const headers = new Headers(originRes.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    headers.delete('etag');

    return new Response(updatedHtml, {
      status: originRes.status,
      headers,
    });
  } catch {
    return undefined;
  }
}
