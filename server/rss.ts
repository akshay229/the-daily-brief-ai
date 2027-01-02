import { isSafePublicHttpUrl } from './sources.ts';
import type {
  CollectedArticle,
  FeedCollectionResult,
  FeedFetchDiagnostic,
  RssSourceConfig,
} from './types.ts';

const MAX_FEED_BYTES = 2 * 1024 * 1024; // 2 MB cap per feed
const MAX_DESCRIPTION_LENGTH = 550;
const FETCH_TIMEOUT_MS = 8000;
export const MAX_ITEMS_PER_FEED = 20;

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'source',
  'smid',
  'at_medium',
  'at_campaign',
]);

const HEADLINE_STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'to',
  'in',
  'for',
  'on',
  'with',
  'at',
  'by',
  'from',
  'as',
  'is',
  'are',
  'was',
  'were',
  'and',
  'or',
  'after',
  'over',
  'into',
]);

/**
 * Unwraps CDATA blocks and decodes common XML/HTML entities into plain text.
 */
export function decodeEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…');
}

/**
 * Strips HTML markup and collapses whitespace, ensuring we only keep brief plain-text excerpts.
 */
export function sanitizeFeedText(input: string, maxLength = MAX_DESCRIPTION_LENGTH): string {
  if (!input) return '';
  const decodedOnce = decodeEntities(input);
  const withoutBlocks = decodedOnce
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const withoutTags = withoutBlocks.replace(/<[^>]+>/g, ' ');
  const cleaned = decodeEntities(withoutTags)
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Normalizes a URL for duplicate detection by removing fragments, tracking query
 * parameters, and trailing slashes.
 */
export function canonicalizeUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  parsed.hash = '';
  const keys = Array.from(parsed.searchParams.keys());
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.searchParams.sort();
  let result = parsed.toString();
  if (result.endsWith('/') && parsed.pathname !== '/') {
    result = result.slice(0, -1);
  }
  return result.toLowerCase();
}

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Parses an original publisher RSS/Atom timestamp into a canonical UTC ISO-8601 string.
 * Rejects missing, malformed, rolled-over calendar dates (e.g. Feb 31), and ISO datetimes
 * missing an explicit timezone designator so server local time can never shift dates.
 */
export function normalizeDate(rawDate: string | undefined): string | null {
  if (!rawDate) return null;
  const cleaned = sanitizeFeedText(rawDate, 100);
  if (!cleaned) return null;

  // Date-only ISO strings (YYYY-MM-DD) lack an exact time-of-day; do not fabricate one
  if (ISO_DATE_ONLY_RE.test(cleaned)) {
    return null;
  }

  const isoMatch = cleaned.match(ISO_DATETIME_RE);
  if (isoMatch) {
    const [, yStr, mStr, dStr, hhStr, mmStr, ssStr = '0', , tz] = isoMatch;
    if (!tz) {
      // Missing timezone indicator — refuse to guess server local timezone
      return null;
    }
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    const hh = Number(hhStr);
    const mm = Number(mmStr);
    const ss = Number(ssStr);
    const checkDate = new Date(Date.UTC(y, m - 1, d, hh, mm, ss));
    if (
      checkDate.getUTCFullYear() !== y ||
      checkDate.getUTCMonth() !== m - 1 ||
      checkDate.getUTCDate() !== d ||
      checkDate.getUTCHours() !== hh ||
      checkDate.getUTCMinutes() !== mm ||
      checkDate.getUTCSeconds() !== ss
    ) {
      return null;
    }
    const normalizedIso =
      tz.toUpperCase() === 'Z'
        ? cleaned.replace(' ', 'T').replace(/z$/i, 'Z')
        : cleaned
            .replace(' ', 'T')
            .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const ms = Date.parse(normalizedIso);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }

  // RFC-822 / HTTP-date timestamps (e.g. "Wed, 30 Dec 2026 11:18:12 EST" or "+0000" / "GMT")
  const hasExplicitTz =
    /\b(?:GMT|UTC|UT|Z|EST|EDT|CST|CDT|MST|MDT|PST|PDT)\b/i.test(cleaned) ||
    /[+-]\d{2}:?\d{2}\s*$/.test(cleaned);
  if (!hasExplicitTz) {
    return null;
  }

  const ms = Date.parse(cleaned);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function extractTagContent(block: string, tagNames: string[]): string {
  for (const name of tagNames) {
    const regex = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i');
    const match = block.match(regex);
    if (match && match[1]) {
      return match[1];
    }
  }
  return '';
}

function extractAtomLink(block: string): string {
  // Prefer rel="alternate" link tags when multiple links exist
  const linkTags = block.match(/<link\b[^>]*>/gi) ?? [];
  let fallback = '';
  for (const tag of linkTags) {
    const hrefMatch = tag.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const href = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? '').trim() : '';
    if (!href) continue;
    if (/\brel\s*=\s*["']alternate["']/i.test(tag)) {
      return decodeEntities(href);
    }
    if (!fallback && !/\brel\s*=\s*["']enclosure["']/i.test(tag)) {
      fallback = decodeEntities(href);
    }
  }
  return fallback;
}

/**
 * Parses an RSS 2.0 or Atom XML string into normalized CollectedArticle records.
 * Malformed items without a valid headline or safe http/https URL are dropped.
 */
export function parseFeedXml(
  xml: string,
  source: Pick<RssSourceConfig, 'id' | 'publisher' | 'name' | 'category'>,
  maxItems = MAX_ITEMS_PER_FEED
): CollectedArticle[] {
  if (!xml || typeof xml !== 'string') return [];

  const isAtom = /<entry(?:\s[^>]*)?>/i.test(xml) && !/<item(?:\s[^>]*)?>/i.test(xml);
  const blockRegex = isAtom
    ? /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi
    : /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;

  const articles: CollectedArticle[] = [];
  const parseScanLimit = Math.max(maxItems, 50);
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = blockRegex.exec(xml)) !== null && articles.length < parseScanLimit) {
    const block = match[1] ?? '';
    const headline = sanitizeFeedText(extractTagContent(block, ['title']), 240);
    const rawLink = isAtom
      ? extractAtomLink(block) || sanitizeFeedText(extractTagContent(block, ['link']), 500)
      : sanitizeFeedText(extractTagContent(block, ['link']), 500) || extractAtomLink(block);

    const rawDesc = extractTagContent(block, ['description', 'summary', 'content']);
    const description = sanitizeFeedText(rawDesc, MAX_DESCRIPTION_LENGTH);
    const rawDate = extractTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const publishedAt = normalizeDate(rawDate);

    if (!headline || !rawLink) continue;
    if (!isSafePublicHttpUrl(rawLink)) continue;

    let canonicalUrl: string;
    try {
      canonicalUrl = canonicalizeUrl(rawLink);
    } catch {
      continue;
    }

    index += 1;
    articles.push({
      id: `${source.id}-${index}`,
      sourceId: source.id,
      publisher: source.publisher,
      sourceName: source.name,
      category: source.category,
      headline,
      description,
      url: rawLink.trim(),
      canonicalUrl,
      publishedAt,
    });
  }

  // Always retain the newest items first in case a feed lists pinned or out-of-order entries
  articles.sort((a, b) => {
    const timeA = a.publishedAt ? Date.parse(a.publishedAt) : -1;
    const timeB = b.publishedAt ? Date.parse(b.publishedAt) : -1;
    return timeB - timeA;
  });

  return articles.slice(0, maxItems);
}

function headlineTokens(headline: string): Set<string> {
  const words = headline
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !HEADLINE_STOPWORDS.has(w));
  return new Set(words);
}

function tokenSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Removes duplicate stories by canonical URL and high headline similarity.
 * Keeps the copy with the richer description (or newer publication date).
 */
export function deduplicateArticles(articles: CollectedArticle[]): {
  unique: CollectedArticle[];
  duplicatesRemoved: number;
} {
  const unique: CollectedArticle[] = [];
  const seenUrls = new Map<string, number>();
  const seenTokenSets: Array<{ index: number; tokens: Set<string> }> = [];
  let duplicatesRemoved = 0;

  // Prefer newer items with descriptions first
  const sorted = [...articles].sort((a, b) => {
    const timeA = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const timeB = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    if (timeB !== timeA) return timeB - timeA;
    return b.description.length - a.description.length;
  });

  for (const article of sorted) {
    const existingUrlIdx = seenUrls.get(article.canonicalUrl);
    if (existingUrlIdx !== undefined) {
      duplicatesRemoved += 1;
      if (article.description.length > unique[existingUrlIdx].description.length) {
        unique[existingUrlIdx] = article;
      }
      continue;
    }

    const tokens = headlineTokens(article.headline);
    let duplicateIdx: number | null = null;
    for (const candidate of seenTokenSets) {
      if (tokenSimilarity(tokens, candidate.tokens) >= 0.72) {
        duplicateIdx = candidate.index;
        break;
      }
    }

    if (duplicateIdx !== null) {
      duplicatesRemoved += 1;
      if (article.description.length > unique[duplicateIdx].description.length) {
        unique[duplicateIdx] = article;
      }
      continue;
    }

    const newIndex = unique.length;
    unique.push(article);
    seenUrls.set(article.canonicalUrl, newIndex);
    seenTokenSets.push({ index: newIndex, tokens });
  }

  return { unique, duplicatesRemoved };
}

export const MAX_REDIRECT_HOPS = 3;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

/**
 * Performs an HTTP GET with manual redirect handling, validating the initial URL
 * and every redirect target against isSafePublicHttpUrl BEFORE issuing the request.
 */
export async function fetchWithSafeRedirects(
  initialUrl: string,
  options?: {
    fetchFn?: typeof fetch;
    signal?: AbortSignal;
    headers?: Record<string, string>;
    maxRedirects?: number;
  }
): Promise<Response> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const maxRedirects = options?.maxRedirects ?? MAX_REDIRECT_HOPS;
  let currentUrl = initialUrl;

  if (!isSafePublicHttpUrl(currentUrl)) {
    throw new Error('Blocked unsafe feed URL.');
  }

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await fetchFn(currentUrl, {
      method: 'GET',
      signal: options?.signal,
      redirect: 'manual',
      headers: options?.headers,
    });

    if (REDIRECT_STATUS_CODES.has(response.status)) {
      // Cancel/release unused body before moving to the next hop
      void response.body?.cancel?.().catch(() => {});

      if (hop >= maxRedirects) {
        throw new Error(`Feed exceeded maximum redirect limit (${maxRedirects}).`);
      }

      const location = response.headers.get('location');
      if (!location || location.trim().length === 0) {
        throw new Error('Feed redirect response is missing a Location header.');
      }

      let nextUrl: string;
      try {
        nextUrl = new URL(location.trim(), currentUrl).toString();
      } catch {
        throw new Error('Feed redirect returned a malformed URL.');
      }

      if (!isSafePublicHttpUrl(nextUrl)) {
        throw new Error('Blocked unsafe redirect target.');
      }

      currentUrl = nextUrl;
      continue;
    }

    return response;
  }

  throw new Error(`Feed exceeded maximum redirect limit (${maxRedirects}).`);
}

/**
 * Fetches a single public RSS feed with timeout, safe manual redirect validation,
 * size limit, and safe URL enforcement.
 */
async function fetchSingleFeed(source: RssSourceConfig): Promise<CollectedArticle[]> {
  if (!isSafePublicHttpUrl(source.feedUrl)) {
    throw new Error('Blocked unsafe feed URL.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetchWithSafeRedirects(source.feedUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'TheDailyBriefAI/1.0 (RSS feed reader; headline and summary only)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9',
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from feed.`);
    }

    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (contentLength > MAX_FEED_BYTES) {
      throw new Error('Feed exceeded maximum size limit.');
    }

    const xml = await response.text();
    if (Buffer.byteLength(xml, 'utf-8') > MAX_FEED_BYTES) {
      throw new Error('Feed payload exceeded maximum size limit.');
    }

    const parsed = parseFeedXml(xml, source);
    if (parsed.length === 0) {
      throw new Error('Feed returned no valid articles.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Feed request timed out after ${FETCH_TIMEOUT_MS / 1000}s.`);
    }
    throw err instanceof Error ? err : new Error('Failed to retrieve feed.');
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Fetches all provided enabled RSS sources in parallel, handling individual failures
 * gracefully and removing duplicate stories across feeds.
 */
export async function collectNewsFromSources(
  sources: RssSourceConfig[]
): Promise<FeedCollectionResult> {
  const diagnostics: FeedFetchDiagnostic[] = [];
  const allArticles: CollectedArticle[] = [];

  const settled = await Promise.allSettled(sources.map((src) => fetchSingleFeed(src)));

  settled.forEach((result, idx) => {
    const source = sources[idx];
    if (result.status === 'fulfilled') {
      allArticles.push(...result.value);
      diagnostics.push({
        sourceId: source.id,
        publisher: source.publisher,
        name: source.name,
        succeeded: true,
        itemCount: result.value.length,
      });
    } else {
      const reason =
        result.reason instanceof Error ? result.reason.message : 'Unavailable feed.';
      diagnostics.push({
        sourceId: source.id,
        publisher: source.publisher,
        name: source.name,
        succeeded: false,
        itemCount: 0,
        error: reason,
      });
    }
  });

  const { unique, duplicatesRemoved } = deduplicateArticles(allArticles);

  return {
    articles: unique,
    diagnostics,
    duplicatesRemoved,
  };
}
