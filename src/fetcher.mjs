import dns from 'node:dns/promises';
import net from 'node:net';

const PRIVATE = [
  /^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

function isPrivate(ip) {
  if (net.isIP(ip) === 0) return true;
  if (ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80')) return true;
  return PRIVATE.some((re) => re.test(ip));
}

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function stripHtml(html) {
  const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  const publishedAt = (html.match(/(?:article:published_time|datePublished|publishdate|pubdate)["'\s:=]+(\d{4}-\d{2}-\d{2})/i) || [])[1] || '';
  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { title, publishedAt, text: decodeEntities(body) };
}

export async function fetchExternalUrl(rawUrl, { timeout = 12000, maxBytes = 2 * 1024 * 1024 } = {}) {
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error('invalid url'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only http/https');
  if (url.username || url.password) throw new Error('userinfo not allowed');
  const addresses = await dns.lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some((a) => isPrivate(a.address))) throw new Error('private address blocked');
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
      accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get('content-type') || '';
  if (!/text\/html|text\/plain/i.test(ct)) throw new Error(`unsupported content-type ${ct}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('response too large');
  const body = buf.toString('utf8');
  const parsed = /text\/plain/i.test(ct) ? { title: '', publishedAt: '', text: body } : stripHtml(body);
  return { url: res.url || url.toString(), title: parsed.title.slice(0, 120), publishedAt: parsed.publishedAt, text: parsed.text.slice(0, 20000) };
}
