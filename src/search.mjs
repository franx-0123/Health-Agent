const UA = 'Mozilla/5.0 (compatible; HealthAgent/1.0; +https://example.invalid)';

function decode(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ').trim();
}

function parseRss(xml) {
  const items = [];
  for (const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = m[1];
    const title = decode((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = decode((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]);
    const desc = decode((block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1]);
    if (title && /^https?:\/\//i.test(link)) items.push({ title, url: link, snippet: desc.slice(0, 240) });
  }
  return items;
}

async function bing(query, limit) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss&count=${Math.min(10, limit)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': UA, accept: 'application/rss+xml,application/xml,text/xml' } });
  if (!res.ok) throw new Error(`Bing RSS HTTP ${res.status}`);
  return parseRss(await res.text()).slice(0, limit);
}

async function duckduckgo(query, limit) {
  const res = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ q: query }),
  });
  if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`);
  const html = await res.text();
  const out = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    let href = decode(m[1]);
    const u = new URL(href, 'https://duckduckgo.com');
    if (u.hostname.endsWith('duckduckgo.com') && u.searchParams.get('uddg')) href = u.searchParams.get('uddg');
    if (!/^https?:\/\//i.test(href)) continue;
    out.push({ title: decode(m[2]), url: href, snippet: '' });
    if (out.length >= limit) break;
  }
  return out;
}

async function sogou(query, limit) {
  const res = await fetch(`https://www.sogou.com/web?query=${encodeURIComponent(query)}`, {
    signal: AbortSignal.timeout(15000),
    headers: { 'user-agent': UA, accept: 'text/html' },
  });
  if (!res.ok) throw new Error(`Sogou HTTP ${res.status}`);
  const html = await res.text();
  const out = [];
  for (const m of html.matchAll(/<h3[^>]*class="[^"]*vr-title[^"]*"[^>]*>([\s\S]*?)<\/h3>/gi)) {
    const block = m[1];
    const a = block.match(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const href = decode(a[1]);
    if (!/^https?:\/\//i.test(href)) continue;
    const title = decode(a[2]);
    if (!title) continue;
    out.push({ title, url: href, snippet: '' });
    if (out.length >= limit) break;
  }
  return out;
}

function queryCore(query) {
  return String(query || '')
    .replace(/20\d{2}\s*年?/g, '')
    .replace(/如何|怎么|怎样|什么|为什么|哪些|是否|能不能|可以|应该|需要|避免|预防|治疗|方法|办法|有什么|是什么|玩意|这|那|的|了|吗|呢|啊|呀|吧/g, '')
    .replace(/[^\u4e00-\u9fa5a-zA-Z]/g, '');
}

function resultsRelevant(results, core) {
  if (!core || core.length < 2) return true;
  const haystack = results.map((r) => `${r.title || ''} ${r.snippet || ''}`).join(' ');
  const grams = [];
  for (let i = 0; i < core.length - 1; i += 1) grams.push(core.slice(i, i + 2));
  return grams.some((g) => haystack.includes(g));
}

export async function searchWeb(query, { limit = 5 } = {}) {
  const q = String(query || '').trim().slice(0, 200);
  if (!q) throw new Error('query required');
  const core = queryCore(q);
  const errors = [];
  for (const [name, fn] of [['bing', bing], ['sogou', sogou], ['duckduckgo', duckduckgo]]) {
    try {
      let results = await fn(q, limit);
      // 中文疑问句常被搜索引擎拆成“如何/避免”等词典结果；若主题词没命中，用核心词重试一次。
      if (core && (!results.length || !resultsRelevant(results, core))) {
        const retry = await fn(core, limit);
        if (retry.length) results = retry;
      }
      // Bing RSS 对多个中文词的切分不稳定；用首个主题词兜底一次。
      const firstWord = q.split(/\s+/)[0];
      if (results.length && firstWord && firstWord !== q && !results.some((r) => `${r.title}${r.snippet}`.includes(firstWord))) {
        const retry = await fn(firstWord, limit);
        if (retry.length) results = retry;
      }
      if (results.length) return { query: q, provider: name, results };
      errors.push(`${name}: empty`);
    } catch (e) { errors.push(`${name}: ${String(e.message || e).slice(0, 120)}`); }
  }
  throw new Error(`search failed (${errors.join('; ')})`);
}
