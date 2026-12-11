import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');
const distDir = path.join(webRoot, 'dist');
const serverDir = path.join(webRoot, 'dist-server');

const template = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
const { render, indexableRoutes } = await import(
  pathToFileURL(path.join(serverDir, 'entry-server.js')).href
);

function stripDefaultSeoTags(html) {
  return html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[\s\S]*?\/>\s*/gi, '')
    .replace(/<meta\s+name="robots"[\s\S]*?\/>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[\s\S]*?\/>\s*/gi, '')
    .replace(/<meta\s+property="og:[^"]*"[\s\S]*?\/>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[\s\S]*?\/>\s*/gi, '')
    .replace(/<meta\s+name="apple-mobile-web-app-title"[\s\S]*?\/>\s*/gi, '');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchDbSeoMap() {
  const apiBase = process.env.VITE_API_URL || 'https://gstbro-api.onrender.com';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${apiBase}/api/settings/seo/all`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return new Map();
    const json = await res.json();
    const map = new Map();
    for (const row of json.pages || []) {
      if (row?.route_path) map.set(row.route_path, row);
    }
    console.log(`Loaded ${map.size} live page_seo records for prerendering.`);
    return map;
  } catch {
    console.warn('Could not fetch live page_seo during build; using static defaults.');
    return new Map();
  }
}

function applySeoOverrides(headTags, override) {
  if (!override) return headTags;
  let out = headTags;
  const title = override.meta_title?.trim();
  const desc = override.meta_description?.trim();
  const keywords = override.meta_keywords?.trim();
  const canonical = override.canonical_url?.trim();
  const robots = override.robots?.trim();
  const ogTitle = override.og_title?.trim() || title;
  const ogDesc = override.og_description?.trim() || desc;
  const ogImage = override.og_image_url?.trim();

  if (title) {
    out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  }
  if (desc) {
    out = out.replace(
      /(<meta[^>]*name="description"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(desc)}$2`
    );
  }
  if (keywords) {
    if (/name="keywords"/i.test(out)) {
      out = out.replace(
        /(<meta[^>]*name="keywords"[^>]*content=")[^"]*(")/i,
        `$1${escapeHtml(keywords)}$2`
      );
    } else {
      out += `\n    <meta name="keywords" content="${escapeHtml(keywords)}"/>`;
    }
  }
  if (robots) {
    out = out.replace(
      /(<meta[^>]*name="robots"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(robots)}$2`
    );
  }
  if (canonical) {
    out = out.replace(
      /(<link[^>]*rel="canonical"[^>]*href=")[^"]*(")/i,
      `$1${escapeHtml(canonical)}$2`
    );
    out = out.replace(
      /(<meta[^>]*property="og:url"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(canonical)}$2`
    );
  }
  if (ogTitle) {
    out = out.replace(
      /(<meta[^>]*property="og:title"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(ogTitle)}$2`
    );
    out = out.replace(
      /(<meta[^>]*name="twitter:title"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(ogTitle)}$2`
    );
  }
  if (ogDesc) {
    out = out.replace(
      /(<meta[^>]*property="og:description"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(ogDesc)}$2`
    );
    out = out.replace(
      /(<meta[^>]*name="twitter:description"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(ogDesc)}$2`
    );
  }
  if (ogImage) {
    out = out.replace(
      /(<meta[^>]*property="og:image"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(ogImage)}$2`
    );
    out = out.replace(
      /(<meta[^>]*name="twitter:image"[^>]*content=")[^"]*(")/i,
      `$1${escapeHtml(ogImage)}$2`
    );
  }
  return out;
}

const dbSeoMap = await fetchDbSeoMap();

let count = 0;
for (const route of indexableRoutes) {
  const routePath = route.path;
  const { html: appHtml, helmet } = render(routePath);

  let headTags = [
    helmet?.title?.toString() ?? '',
    helmet?.meta?.toString() ?? '',
    helmet?.link?.toString() ?? '',
    helmet?.script?.toString() ?? '',
  ]
    .filter(Boolean)
    .join('\n    ');

  headTags = applySeoOverrides(headTags, dbSeoMap.get(routePath));

  let pageHtml = stripDefaultSeoTags(template);
  pageHtml = pageHtml.replace('</head>', `    ${headTags}\n  </head>`);
  pageHtml = pageHtml.replace('<div id="root"></div>', `<div id="root">${appHtml}</div>`);

  const outFile =
    routePath === '/'
      ? path.join(distDir, 'index.html')
      : path.join(distDir, routePath.replace(/^\//, ''), 'index.html');

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, pageHtml, 'utf-8');
  count += 1;
}

try {
  fs.rmSync(serverDir, { recursive: true, force: true });
} catch {
  // Ignore transient Windows file locks on dist-server cleanup
}
console.log(`Prerendered ${count} static routes into ${distDir}`);
