import fs from 'node:fs';
import path from 'node:path';
import type { RssSourceConfig } from './types.ts';

const CONFIG_PATH = path.resolve(process.cwd(), 'config', 'rss-sources.json');

/**
 * Validates that a URL uses http: or https: and does not target loopback,
 * link-local, or private network addresses.
 */
export function isSafePublicHttpUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;

  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }

  // Block private/loopback/link-local IPv4 ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((part) => Number(part));
    if (octets.some((n) => n < 0 || n > 255)) return false;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
  }

  return true;
}

function isValidSourceEntry(value: unknown): value is RssSourceConfig {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    s.id.trim().length > 0 &&
    typeof s.publisher === 'string' &&
    s.publisher.trim().length > 0 &&
    typeof s.name === 'string' &&
    s.name.trim().length > 0 &&
    typeof s.category === 'string' &&
    s.category.trim().length > 0 &&
    typeof s.feedUrl === 'string' &&
    isSafePublicHttpUrl(s.feedUrl) &&
    typeof s.enabled === 'boolean' &&
    typeof s.licenseNote === 'string'
  );
}

/**
 * Loads configurable RSS sources from process.env.RSS_FEEDS_CONFIG (optional JSON array)
 * or falls back to config/rss-sources.json. Invalid or unsafe URLs are excluded.
 */
export function loadConfiguredSources(): RssSourceConfig[] {
  const envOverride = process.env.RSS_FEEDS_CONFIG?.trim();
  let rawEntries: unknown = [];

  if (envOverride) {
    try {
      rawEntries = JSON.parse(envOverride);
    } catch {
      rawEntries = [];
    }
  } else {
    try {
      const fileContent = fs.readFileSync(CONFIG_PATH, 'utf-8');
      rawEntries = JSON.parse(fileContent);
    } catch {
      rawEntries = [];
    }
  }

  if (!Array.isArray(rawEntries)) {
    return [];
  }

  const seenIds = new Set<string>();
  const valid: RssSourceConfig[] = [];

  for (const entry of rawEntries) {
    if (!isValidSourceEntry(entry)) continue;
    const id = entry.id.trim();
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    valid.push({
      ...entry,
      id,
      publisher: entry.publisher.trim(),
      name: entry.name.trim(),
      category: entry.category.trim(),
      feedUrl: entry.feedUrl.trim(),
      licenseNote: entry.licenseNote.trim(),
    });
  }

  return valid;
}

export type SourceSelectionResult =
  | { ok: true; sources: RssSourceConfig[] }
  | { ok: false; statusCode: number; code: string; error: string };

/**
 * Validates and resolves an explicit list of requested RSS source IDs strictly against
 * enabled configured sources. Never falls back to all sources when none or fewer are selected.
 */
export function resolveSelectedSources(
  allSources: RssSourceConfig[],
  requestedIds: unknown
): SourceSelectionResult {
  if (!Array.isArray(requestedIds) || !requestedIds.every((id) => typeof id === 'string')) {
    return {
      ok: false,
      statusCode: 400,
      code: 'INVALID_SOURCE_FILTER',
      error: 'Select at least one enabled public RSS source using an array of configured source IDs.',
    };
  }

  const enabledSources = allSources.filter((s) => s.enabled);
  const idSet = new Set(requestedIds.map((id) => id.trim()).filter(Boolean));
  const selectedSources = enabledSources.filter((s) => idSet.has(s.id));

  if (selectedSources.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      code: 'NO_SOURCES_SELECTED',
      error: 'Select at least one enabled public RSS source to generate an edition.',
    };
  }

  return { ok: true, sources: selectedSources };
}
