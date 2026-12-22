import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

const PRIVATE_V4 = [
  /^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^198\.(1[8-9])\./, /^192\.0\.0\./, /^192\.0\.2\./, /^198\.51\.100\./, /^203\.0\.113\./,
  /^22[4-9]\./, /^2[3-9]\d\./,
];

function bareHost(hostname) {
  return String(hostname || '').replace(/^\[|\]$/g, '');
}

function isPrivate(ip) {
  let addr = String(ip || '').split('%')[0].toLowerCase();
  if (net.isIP(addr) === 0) return true;
  if (addr === '::1' || addr === '::') return true;
  if (addr.startsWith('fc') || addr.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(addr)) return true; // fe80::/10
  if (addr.startsWith('64:ff9b::')) return true;
  if (addr.startsWith('2001:db8:')) return true;
  if (addr.startsWith('::ffff:')) {
    const mapped = addr.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) return isPrivate(mapped);
    const hex = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
      return isPrivate(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return true;
  }
  return PRIVATE_V4.some((re) => re.test(addr));
}

function decodeEntities(s) {
  const named = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (raw, ent) => {
    if (ent[0] === '#') {
      const n = ent[1].toLowerCase() === 'x' ? parseInt(ent.slice(2), 16) : Number(ent.slice(1));
      return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
    }
    return Object.prototype.hasOwnProperty.call(named, ent.toLowerCase()) ? named[ent.toLowerCase()] : raw;
  });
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

async function resolveSafe(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error('invalid url'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only http/https');
  if (url.username || url.password) throw new Error('userinfo not allowed');
  const host = bareHost(url.hostname);
  let addresses;
  try { addresses = await dns.lookup(host, { all: true }); } catch { throw new Error('dns lookup failed'); }
  if (!addresses.length || addresses.some((a) => isPrivate(a.address))) throw new Error('private address blocked');
  return { url, host, addresses };
}

function requestHop({ url, host, addresses }, { timeout, maxBytes }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const options = {
      method: 'GET',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
        'accept-encoding': 'gzip, deflate, br',
      },
      // 把连接固定到刚刚校验过的 IP，避免校验后 DNS 重新解析造成 rebinding。
      lookup: (hostname, opts, cb) => {
        if (opts && opts.all) return cb(null, addresses);
        return cb(null, addresses[0].address, addresses[0].family);
      },
      servername: net.isIP(host) ? undefined : host,
    };
    const req = mod.request(url, options, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        return resolve({ redirect: res.headers.location, status });
      }
      const ct = String(res.headers['content-type'] || '');
      const ok = status >= 200 && status < 300;
      if (!ok || !/text\/html|text\/plain|application\/xhtml\+xml/i.test(ct)) {
        res.resume();
        return reject(new Error(!ok ? `HTTP ${status}` : `unsupported content-type ${ct}`));
      }
      let stream = res;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      const chunks = [];
      let size = 0;
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          stream.destroy(new Error('response too large'));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('error', reject);
      stream.on('end', () => resolve({ status, ct, body: Buffer.concat(chunks), finalUrl: url.toString() }));
    });
    req.setTimeout(timeout, () => req.destroy(new Error('request timeout')));
    req.on('error', reject);
    req.end();
  });
}

export async function fetchExternalUrl(rawUrl, { timeout = 12000, maxBytes = 2 * 1024 * 1024 } = {}) {
  let { url } = await resolveSafe(rawUrl);
  for (let hop = 0; hop <= 5; hop += 1) {
    const safe = await resolveSafe(url.toString());
    const r = await requestHop(safe, { timeout, maxBytes });
    if (r.redirect) {
      if (hop === 5) throw new Error('too many redirects');
      url = new URL(r.redirect, safe.url);
      continue;
    }
    const ct = r.ct || '';
    const charset = (ct.match(/charset=["']?([^;"'\s]+)/i) || [])[1] || '';
    let body;
    try { body = new TextDecoder(charset || 'utf-8', { fatal: false }).decode(r.body); }
    catch { body = r.body.toString('utf8'); }
    const parsed = /text\/plain/i.test(ct) ? { title: '', publishedAt: '', text: body } : stripHtml(body);
    return { url: r.finalUrl || safe.url.toString(), title: parsed.title.slice(0, 120), publishedAt: parsed.publishedAt, text: parsed.text.slice(0, 20000) };
  }
  throw new Error('too many redirects');
}
