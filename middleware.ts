const API_BASE = 'https://gstbro-api.onrender.com';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
    const seoController = new AbortController();
    const seoTimeout = setTimeout(() => seoController.abort(), 1500);
    const seoRes = await fetch(
      `${API_BASE}/api/settings/seo?path=${encodeURIComponent(url.pathname)}`,
      { signal: seoController.signal }
    );
    clearTimeout(seoTimeout);

    if (!seoRes.ok) return undefined;
    const seoJson = (await seoRes.json()) as { seo?: Record<string, any> | null };
    if (!seoJson?.seo) return undefined;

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

    const html = await originRes.text();
    const updatedHtml = injectSeoIntoHtml(html, seoJson.seo);
    const headers = new Headers(originRes.headers);
    headers.delete('content-length');

    return new Response(updatedHtml, {
      status: originRes.status,
      headers,
    });
  } catch {
    return undefined;
  }
}
