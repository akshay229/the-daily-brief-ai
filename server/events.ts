import type { CollectedArticle } from './types.ts';

const EVENT_WINDOW_MS = 5 * 24 * 60 * 60 * 1000; // 5 days (120 hours)

/**
 * Broad words that carry little event-distinguishing signal in AI/tech headlines.
 */
const EVENT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'after', 'before',
  'about', 'what', 'which', 'when', 'where', 'would', 'could', 'should', 'their', 'there',
  'they', 'them', 'have', 'has', 'had', 'were', 'been', 'being', 'will', 'than', 'then',
  'more', 'most', 'also', 'does', 'did', 'your', 'just', 'only', 'make', 'makes', 'made',
  'like', 'based', 'according', 'briefing', 'edition', 'story', 'news', 'report', 'reports',
  'reported', 'says', 'said', 'saying', 'told', 'tell', 'tells', 'new', 'now', 'today',
  'week', 'month', 'year', 'years', 'day', 'days', 'time', 'first', 'last', 'next',
  'latest', 'update', 'updates', 'breaking', 'live', 'exclusive', 'watch', 'read', 'review',
  'how', 'why', 'who', 'can', 'may', 'might', 'via', 'amid', 'under', 'back', 'out',
  'off', 'all', 'one', 'two', 'three', 'its', 'our', 'his', 'her', 'but', 'not', 'are',
  'was', 'you', 'who', 'been', 'some', 'many', 'much', 'even', 'very', 'here', 'still',
  'way', 'ways', 'use', 'uses', 'used', 'using', 'get', 'gets', 'got', 'set', 'sets',
  'become', 'becomes', 'became', 'case', 'linked', 'alleged', 'allegedly', 'company',
  'companies', 'firm', 'firms', 'tech', 'technology', 'technologies', 'world', 'global',
  'country', 'countries', 'people', 'users', 'system', 'systems', 'service', 'services',
  'platform', 'platforms', 'tool', 'tools', 'work', 'works', 'working', 'major', 'big',
  'part', 'could', 'plan', 'plans', 'planned', 'week', 'weeks', 'months', 'including',
  'around', 'across', 'between', 'against', 'toward', 'towards', 'through', 'during',
  'without', 'within', 'other', 'another', 'such', 'both', 'each', 'every', 'same',
  'own', 'end', 'help', 'helps', 'helped', 'take', 'takes', 'took', 'want', 'wants',
  'need', 'needs', 'show', 'shows', 'shown', 'come', 'comes', 'came', 'call', 'calls',
  'called', 'move', 'moves', 'moved', 'turn', 'turns', 'turned', 'lead', 'leads',
  'million', 'billion', 'trillion', 'percent', 'source', 'sources', 'official', 'officials',
]);

/**
 * Common capitalized headline words that are NOT proper nouns or event-specific entities.
 */
const GENERIC_CAPITALIZED = new Set([
  'The', 'A', 'An', 'And', 'Or', 'But', 'If', 'In', 'On', 'At', 'To', 'For', 'Of', 'By',
  'From', 'With', 'Over', 'Under', 'After', 'Before', 'Amid', 'Into', 'About', 'As', 'Is',
  'Are', 'Was', 'Were', 'Be', 'Will', 'Can', 'May', 'Could', 'Would', 'Should', 'Has',
  'Have', 'Had', 'How', 'Why', 'What', 'When', 'Where', 'Who', 'Which', 'New', 'Latest',
  'Breaking', 'Exclusive', 'Live', 'Watch', 'Read', 'Review', 'Report', 'Opinion',
  'Analysis', 'Editorial', 'Update', 'Today', 'Now', 'Here', 'This', 'That', 'These',
  'Those', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'Jan', 'Feb', 'Mar', 'Apr', 'Jun', 'Jul', 'Aug',
  'Sep', 'Sept', 'Oct', 'Nov', 'Dec', 'AI', 'IT', 'VR', 'AR', 'OS', 'TV', 'PC', 'CEO',
  'CTO', 'CFO', 'VP', 'PR', 'HR', 'FAQ', 'API', 'SDK', 'Tech', 'Big', 'Global', 'World',
  'First', 'Second', 'Third', 'Top', 'Best', 'Next', 'More', 'Most', 'No', 'Yes', 'Not',
  'All', 'Some', 'Many', 'One', 'Two', 'Three', 'Four', 'Five', 'It', 'Its', 'His', 'Her',
  'Their', 'Our', 'Your', 'We', 'You', 'They', 'He', 'She', 'Says', 'Said', 'Meet',
  'Inside', 'Behind', 'Beyond', 'Toward', 'Towards', 'Stop', 'Start', 'Make', 'Makes',
  'Gets', 'Get', 'Gives', 'Give', 'Turns', 'Sets', 'Finds', 'Shows', 'Builds', 'Launches',
  'Releases', 'Unveils', 'Reveals', 'Announces', 'Plans', 'Claims', 'Warns', 'Faces',
  'Files', 'Wins', 'Loses', 'Calls', 'Seeks', 'Adds', 'Cuts', 'Hits', 'Backs', 'Blocks',
  'Bans', 'Tests', 'Uses', 'Using', 'Artificial', 'Intelligence', 'Machine', 'Learning',
  'Software', 'Digital', 'Online', 'Cyber', 'Data', 'Cloud', 'Web', 'App', 'Apps',
  'Study', 'Research', 'Researchers', 'Scientists', 'Engineers', 'Developers', 'Startup',
  'Startups', 'Model', 'Models', 'Chip', 'Chips', 'Robot', 'Robots', 'Robotics',
]);

/**
 * Light canonical mapping for common reporting verb/noun pairs (e.g., acquires/acquisition).
 */
const EVENT_SYNONYM_ROOTS: Record<string, string> = {
  acquire: 'acquir',
  acquires: 'acquir',
  acquired: 'acquir',
  acquiring: 'acquir',
  acquisition: 'acquir',
  acquisitions: 'acquir',
  buy: 'acquir',
  buys: 'acquir',
  buying: 'acquir',
  bought: 'acquir',
  buyout: 'acquir',
  purchase: 'acquir',
  purchases: 'acquir',
  purchased: 'acquir',
  merger: 'merg',
  merge: 'merg',
  merges: 'merg',
  merged: 'merg',
  announce: 'announc',
  announces: 'announc',
  announced: 'announc',
  announcement: 'announc',
  investigate: 'investigat',
  investigates: 'investigat',
  investigated: 'investigat',
  investigation: 'investigat',
  regulate: 'regulat',
  regulates: 'regulat',
  regulated: 'regulat',
  regulation: 'regulat',
  regulatory: 'regulat',
  sue: 'lawsuit',
  sues: 'lawsuit',
  sued: 'lawsuit',
  suing: 'lawsuit',
  lawsuit: 'lawsuit',
  lawsuits: 'lawsuit',
  indict: 'charg',
  indicted: 'charg',
  indictment: 'charg',
  charge: 'charg',
  charges: 'charg',
  charged: 'charg',
  prosecute: 'charg',
  prosecutors: 'charg',
  agree: 'agre',
  agrees: 'agre',
  agreed: 'agre',
  agreement: 'agre',
  approve: 'approv',
  approves: 'approv',
  approved: 'approv',
  approval: 'approv',
  launch: 'launch',
  launches: 'launch',
  launched: 'launch',
  unveil: 'launch',
  unveils: 'launch',
  unveiled: 'launch',
  release: 'launch',
  releases: 'launch',
  released: 'launch',
  apologize: 'apolog',
  apologizes: 'apolog',
  apologized: 'apolog',
  apologizing: 'apolog',
  apologise: 'apolog',
  apologises: 'apolog',
  apologised: 'apolog',
  apologising: 'apolog',
  apology: 'apolog',
  criticize: 'critic',
  criticizes: 'critic',
  criticized: 'critic',
  criticise: 'critic',
  criticises: 'critic',
  criticised: 'critic',
  boss: 'chief',
  exec: 'chief',
  executive: 'chief',
  breach: 'hack',
  breached: 'hack',
  hacked: 'hack',
  hacker: 'hack',
  hackers: 'hack',
  hacks: 'hack',
};

/**
 * Broad giants/regions that appear across many unrelated stories in a single week.
 * Two stories sharing only these entities still need strong headline/action overlap to merge.
 */
const BROAD_ENTITIES = new Set([
  'openai', 'google', 'alphabet', 'apple', 'microsoft', 'meta', 'amazon', 'nvidia',
  'tesla', 'anthropic', 'deepmind', 'amd', 'intel', 'ibm', 'oracle', 'salesforce',
  'us', 'usa', 'uk', 'eu', 'china', 'europe', 'european', 'america', 'american',
  'congress', 'senate', 'parliament', 'whitehouse', 'pentagon', 'government',
]);

/**
 * Normalizes light English inflections so "charges/charged/charging" or "acquires/acquisition"
 * map cleanly onto the same root token without heavy NLP dependencies.
 */
export function stemEventToken(word: string): string {
  const lower = word.toLowerCase().trim();
  if (lower in EVENT_SYNONYM_ROOTS) {
    return EVENT_SYNONYM_ROOTS[lower];
  }
  let w = lower;
  if (w.length <= 3) return w;

  // Normalize British -is(e/ed/es/ing) to American -iz- before suffix stripping
  if (/(is(?:e|es|ed|ing))$/.test(w) && w.length > 6) {
    w = w.replace(/is(e|es|ed|ing)$/, 'iz$1');
  }

  if (w.endsWith('ies') && w.length > 4) {
    w = `${w.slice(0, -3)}y`;
  } else if (w.endsWith('ing') && w.length > 5) {
    w = w.slice(0, -3);
  } else if (w.endsWith('ed') && w.length > 4) {
    w = w.slice(0, -2);
  } else if (w.endsWith('es') && w.length > 4 && /(s|x|z|ch|sh|g)es$/.test(w)) {
    w = w.slice(0, -2);
  } else if (w.endsWith('s') && !w.endsWith('ss') && w.length > 4) {
    w = w.slice(0, -1);
  }

  // Collapse common trailing doubled consonant after suffix strip
  if (w.length > 3 && /([bcdfghjklmnpqrstvwxz])\1$/.test(w) && !/(ll|ss|ff|zz)$/.test(w)) {
    w = w.slice(0, -1);
  }
  // Remove trailing silent 'e' on longer verb/noun roots so "charge" == "charg"
  if (w.length > 4 && w.endsWith('e')) {
    w = w.slice(0, -1);
  }
  return w;
}

/**
 * Extracts stemmed, event-relevant content tokens from plain text.
 */
export function extractEventTokens(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .flatMap((part) => (part.includes('-') ? [part.replace(/-/g, ''), ...part.split('-')] : [part]))
    .map((word) => word.trim())
    .filter((word) => word.length >= 3 && !EVENT_STOPWORDS.has(word))
    .map((word) => stemEventToken(word))
    .filter((word) => word.length >= 3 && !EVENT_STOPWORDS.has(word));

  return new Set(tokens);
}

/**
 * Extracts distinctive proper-noun / product / organization / alphanumeric entity tokens
 * (e.g., "singapore", "megaspeed", "nvidia", "gpt5", "h200", "ftc", "eu", "anthropic").
 */
export function extractEventEntities(text: string): Set<string> {
  const entities = new Set<string>();
  const cleaned = text.replace(/['’]s\b/g, '').replace(/[“”"‘’()[\],;:!?]/g, ' ');
  const rawWords = cleaned.split(/\s+/).filter(Boolean);

  for (let i = 0; i < rawWords.length; i += 1) {
    const raw = rawWords[i].replace(/^\.+|\.+$/g, '');
    if (!raw || raw.length < 2) continue;

    // 1. Alphanumeric model/chip/code identifiers (e.g., GPT-5, H200, H20, o3, M4, Llama3)
    if (/[A-Za-z]/.test(raw) && /\d/.test(raw) && raw.length <= 14) {
      entities.add(raw.toLowerCase().replace(/[^a-z0-9]/g, ''));
      continue;
    }

    // 2. Short uppercase acronyms (EU, US, UK, FTC, SEC, FDA, FCC, AMD, TSMC, GPU, AGI)
    const alphaOnly = raw.replace(/[^A-Za-z]/g, '');
    if (
      alphaOnly.length >= 2 &&
      alphaOnly.length <= 6 &&
      alphaOnly === alphaOnly.toUpperCase() &&
      !GENERIC_CAPITALIZED.has(alphaOnly)
    ) {
      entities.add(alphaOnly.toLowerCase());
      continue;
    }

    // 3. Capitalized proper nouns (allow sentence-initial only if clearly distinctive length >= 4
    // and not in GENERIC_CAPITALIZED, e.g., "Singapore charges Megaspeed...")
    if (
      /^[A-Z][a-zA-Z0-9-]*$/.test(raw) &&
      alphaOnly.length >= 3 &&
      !GENERIC_CAPITALIZED.has(alphaOnly) &&
      !EVENT_STOPWORDS.has(alphaOnly.toLowerCase())
    ) {
      const normalized = alphaOnly.toLowerCase();
      // For sentence-initial single-cap words, skip common verbs/adjectives via stopword check above
      entities.add(normalized);
      continue;
    }

    // 4. CamelCase / internal caps brand names like "iPhone", "eBay", "macOS", "OpenAI", "DeepMind"
    if (/[a-z][A-Z]/.test(raw) && alphaOnly.length >= 3) {
      entities.add(alphaOnly.toLowerCase());
    }
  }

  // Filter out overly generic 2-letter tokens
  for (const token of Array.from(entities)) {
    if (token.length === 2 && !['eu', 'us', 'uk', 'un', 'hp', 'lg', 'bp', 'gm', 'x'].includes(token)) {
      entities.delete(token);
    }
  }

  return entities;
}

function setIntersectionCount(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const item of a) {
    if (b.has(item)) count += 1;
  }
  return count;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const inter = setIntersectionCount(a, b);
  return inter / (a.size + b.size - inter);
}

function containment(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  return setIntersectionCount(a, b) / Math.min(a.size, b.size);
}

function areDatesWithinEventWindow(dateA: string | null, dateB: string | null): boolean {
  if (!dateA || !dateB) return true;
  const msA = Date.parse(dateA);
  const msB = Date.parse(dateB);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return true;
  return Math.abs(msA - msB) <= EVENT_WINDOW_MS;
}

export interface EventFingerprint {
  canonicalUrl: string;
  headlineTokens: Set<string>;
  combinedTokens: Set<string>;
  headlineEntities: Set<string>;
  combinedEntities: Set<string>;
  publishedAt: string | null;
}

export function buildArticleEventFingerprint(
  article: Pick<CollectedArticle, 'canonicalUrl' | 'headline' | 'description' | 'publishedAt'>
): EventFingerprint {
  const combinedText = `${article.headline}. ${article.description || ''}`;
  return {
    canonicalUrl: article.canonicalUrl,
    headlineTokens: extractEventTokens(article.headline),
    combinedTokens: extractEventTokens(combinedText),
    headlineEntities: extractEventEntities(article.headline),
    combinedEntities: extractEventEntities(combinedText),
    publishedAt: article.publishedAt,
  };
}

export interface EventMatchResult {
  isSameEvent: boolean;
  reason: string;
  sharedEntities: number;
  sharedHeadlineTokens: number;
}

/**
 * Determines whether two articles describe substantially the same real-world event,
 * even when different publishers use completely different headlines.
 */
export function compareEventFingerprints(
  a: EventFingerprint,
  b: EventFingerprint
): EventMatchResult {
  if (a.canonicalUrl && b.canonicalUrl && a.canonicalUrl === b.canonicalUrl) {
    return {
      isSameEvent: true,
      reason: 'canonical_url',
      sharedEntities: setIntersectionCount(a.combinedEntities, b.combinedEntities),
      sharedHeadlineTokens: setIntersectionCount(a.headlineTokens, b.headlineTokens),
    };
  }

  // Distinct news cycles > 5 days apart are treated as separate events unless exact URL matched
  if (!areDatesWithinEventWindow(a.publishedAt, b.publishedAt)) {
    return {
      isSameEvent: false,
      reason: 'outside_event_window',
      sharedEntities: 0,
      sharedHeadlineTokens: 0,
    };
  }

  const headlineJaccard = jaccard(a.headlineTokens, b.headlineTokens);
  const headlineContain = containment(a.headlineTokens, b.headlineTokens);
  const combinedJaccard = jaccard(a.combinedTokens, b.combinedTokens);
  const combinedContain = containment(a.combinedTokens, b.combinedTokens);

  const sharedHeadlineEntities = setIntersectionCount(a.headlineEntities, b.headlineEntities);
  const sharedCombinedEntities = setIntersectionCount(a.combinedEntities, b.combinedEntities);
  const sharedHeadlineTokens = setIntersectionCount(a.headlineTokens, b.headlineTokens);
  const sharedCombinedTokens = setIntersectionCount(a.combinedTokens, b.combinedTokens);

  // Rule 1: Strong stemmed headline similarity
  if (
    headlineJaccard >= 0.56 ||
    (Math.min(a.headlineTokens.size, b.headlineTokens.size) >= 3 && headlineContain >= 0.75)
  ) {
    return {
      isSameEvent: true,
      reason: 'headline_similarity',
      sharedEntities: sharedCombinedEntities,
      sharedHeadlineTokens,
    };
  }

  // Rule 2: Multi-entity event match (e.g., "Singapore" + "Megaspeed" + "Nvidia" across outlets)
  // Requires 3+ shared distinctive entities OR 2+ shared headline entities backed by shared event tokens,
  // avoiding false positives when two distinct events merely mention the same single company (e.g. "Nvidia").
  const nonEntityHeadlineOverlap = (() => {
    let count = 0;
    for (const token of a.headlineTokens) {
      if (b.headlineTokens.has(token) && !a.headlineEntities.has(token) && !b.headlineEntities.has(token)) {
        count += 1;
      }
    }
    return count;
  })();

  const sharedHeadlineEntityList = Array.from(a.headlineEntities).filter((e) =>
    b.headlineEntities.has(e)
  );
  const hasRareSharedHeadlineEntity = sharedHeadlineEntityList.some((e) => !BROAD_ENTITIES.has(e));
  const nonEntityCombinedOverlap = (() => {
    let count = 0;
    for (const token of a.combinedTokens) {
      if (
        b.combinedTokens.has(token) &&
        !a.combinedEntities.has(token) &&
        !b.combinedEntities.has(token)
      ) {
        count += 1;
      }
    }
    return count;
  })();

  if (
    sharedHeadlineEntities >= 3 ||
    (sharedCombinedEntities >= 3 &&
      sharedHeadlineEntities >= 2 &&
      (nonEntityHeadlineOverlap >= 1 || sharedCombinedTokens >= 4)) ||
    (sharedHeadlineEntities >= 2 &&
      hasRareSharedHeadlineEntity &&
      nonEntityCombinedOverlap >= 2)
  ) {
    return {
      isSameEvent: true,
      reason: 'shared_event_entities',
      sharedEntities: sharedCombinedEntities,
      sharedHeadlineTokens,
    };
  }

  if (
    sharedHeadlineEntities >= 2 &&
    nonEntityHeadlineOverlap >= 2 &&
    (headlineJaccard >= 0.3 || headlineContain >= 0.48)
  ) {
    return {
      isSameEvent: true,
      reason: 'entities_and_headline_overlap',
      sharedEntities: sharedCombinedEntities,
      sharedHeadlineTokens,
    };
  }

  // Rule 3: Strong combined headline + excerpt overlap across publishers
  if (
    (combinedJaccard >= 0.46 && sharedCombinedTokens >= 5) ||
    (sharedHeadlineEntities >= 2 &&
      Math.min(a.combinedTokens.size, b.combinedTokens.size) >= 5 &&
      combinedContain >= 0.65 &&
      sharedCombinedTokens >= 4)
  ) {
    return {
      isSameEvent: true,
      reason: 'combined_text_overlap',
      sharedEntities: sharedCombinedEntities,
      sharedHeadlineTokens,
    };
  }

  return {
    isSameEvent: false,
    reason: 'distinct_event',
    sharedEntities: sharedCombinedEntities,
    sharedHeadlineTokens,
  };
}

export function areArticlesSameEvent(a: CollectedArticle, b: CollectedArticle): boolean {
  return compareEventFingerprints(
    buildArticleEventFingerprint(a),
    buildArticleEventFingerprint(b)
  ).isSameEvent;
}

/**
 * Scores a candidate article within an event cluster so we pick the clearest,
 * most informative representative while preserving authentic publisher attribution.
 */
function representativeScore(article: CollectedArticle): number {
  let score = 0;
  // Prefer richer RSS summaries up to 350 chars
  score += Math.min(article.description.length, 350);
  // Prefer valid publication dates
  if (article.publishedAt && !Number.isNaN(Date.parse(article.publishedAt))) {
    score += 120;
  }
  // Prefer informative, non-clickbait headlines in the 40-110 char sweet spot
  const hl = article.headline.trim().length;
  if (hl >= 35 && hl <= 115) {
    score += 40;
  }
  return score;
}

export interface EventCluster {
  representative: CollectedArticle;
  relatedCount: number;
  publishers: string[];
  members: CollectedArticle[];
}

export interface EventClusteringResult {
  representatives: CollectedArticle[];
  clusters: EventCluster[];
  eventsMergedCount: number;
}

/**
 * Groups articles describing the same real-world event across publishers and selects
 * one representative article per distinct event.
 */
export function clusterArticlesByEvent(articles: CollectedArticle[]): EventClusteringResult {
  // Sort newest first (then richest description) so primary timestamps lead clusters
  const sorted = [...articles].sort((a, b) => {
    const timeA = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const timeB = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    if (timeB !== timeA) return timeB - timeA;
    return b.description.length - a.description.length;
  });

  const clusters: Array<{
    members: CollectedArticle[];
    fingerprints: EventFingerprint[];
  }> = [];

  for (const article of sorted) {
    const fp = buildArticleEventFingerprint(article);
    let matchedClusterIdx = -1;

    for (let i = 0; i < clusters.length; i += 1) {
      // Match against the cluster's lead fingerprint or any member fingerprint
      const hit = clusters[i].fingerprints.some(
        (memberFp) => compareEventFingerprints(fp, memberFp).isSameEvent
      );
      if (hit) {
        matchedClusterIdx = i;
        break;
      }
    }

    if (matchedClusterIdx >= 0) {
      clusters[matchedClusterIdx].members.push(article);
      clusters[matchedClusterIdx].fingerprints.push(fp);
    } else {
      clusters.push({ members: [article], fingerprints: [fp] });
    }
  }

  const finalClusters: EventCluster[] = clusters.map((cluster) => {
    const ranked = [...cluster.members].sort(
      (a, b) => representativeScore(b) - representativeScore(a)
    );
    const publishers = Array.from(new Set(cluster.members.map((m) => m.publisher)));
    return {
      representative: ranked[0],
      relatedCount: Math.max(0, cluster.members.length - 1),
      publishers,
      members: ranked,
    };
  });

  // Preserve recency ordering of representative events
  finalClusters.sort((a, b) => {
    const timeA = a.representative.publishedAt ? Date.parse(a.representative.publishedAt) : 0;
    const timeB = b.representative.publishedAt ? Date.parse(b.representative.publishedAt) : 0;
    return timeB - timeA;
  });

  const representatives = finalClusters.map((c) => c.representative);
  const eventsMergedCount = articles.length - representatives.length;

  return {
    representatives,
    clusters: finalClusters,
    eventsMergedCount,
  };
}

/**
 * Checks whether a generated edition's 3 selected stories accidentally cover
 * the same real-world event. Returns human-readable collision descriptions.
 */
export function findIntraEditionEventCollisions(
  selectedArticles: CollectedArticle[]
): Array<{ first: CollectedArticle; second: CollectedArticle; reason: string }> {
  const collisions: Array<{
    first: CollectedArticle;
    second: CollectedArticle;
    reason: string;
  }> = [];

  for (let i = 0; i < selectedArticles.length; i += 1) {
    const fpA = buildArticleEventFingerprint(selectedArticles[i]);
    for (let j = i + 1; j < selectedArticles.length; j += 1) {
      const fpB = buildArticleEventFingerprint(selectedArticles[j]);
      const match = compareEventFingerprints(fpA, fpB);
      if (match.isSameEvent) {
        collisions.push({
          first: selectedArticles[i],
          second: selectedArticles[j],
          reason: match.reason,
        });
      }
    }
  }

  return collisions;
}

/**
 * Checks whether a candidate RSS article describes the same real-world event
 * as a previously published story stored in cross-edition history.
 */
export function isArticleSameEventAsHistoryEntry(
  article: CollectedArticle,
  prev: {
    canonicalUrl: string;
    normalizedHeadline: string;
    eventEntities?: string[];
    summaryExcerpt?: string;
    generatedAt: string;
  }
): boolean {
  const articleFp = buildArticleEventFingerprint(article);

  if (prev.canonicalUrl && articleFp.canonicalUrl === prev.canonicalUrl) {
    return true;
  }

  const prevCombined = `${prev.normalizedHeadline} ${prev.summaryExcerpt ?? ''}`;
  const prevHeadlineTokens = extractEventTokens(prev.normalizedHeadline);
  const prevCombinedTokens = extractEventTokens(prevCombined);
  const prevEntities = new Set<string>(
    (prev.eventEntities ?? []).map((e) => e.toLowerCase().trim()).filter(Boolean)
  );

  // If historical entry predates eventEntities (legacy localStorage record), fall back to
  // stemmed headline token overlap + shared non-generic tokens >= 3.
  const headlineJaccard = jaccard(articleFp.headlineTokens, prevHeadlineTokens);
  const headlineContain = containment(articleFp.headlineTokens, prevHeadlineTokens);
  if (
    headlineJaccard >= 0.56 ||
    (Math.min(articleFp.headlineTokens.size, prevHeadlineTokens.size) >= 3 &&
      headlineContain >= 0.72)
  ) {
    return true;
  }

  if (prevEntities.size >= 2) {
    const sharedHeadlineEntities = setIntersectionCount(articleFp.headlineEntities, prevEntities);
    const sharedCombinedEntities = setIntersectionCount(articleFp.combinedEntities, prevEntities);
    const sharedCombinedTokens = setIntersectionCount(articleFp.combinedTokens, prevCombinedTokens);
    const nonEntityHeadlineOverlap = (() => {
      let count = 0;
      for (const token of articleFp.headlineTokens) {
        if (
          prevHeadlineTokens.has(token) &&
          !articleFp.headlineEntities.has(token) &&
          !prevEntities.has(token)
        ) {
          count += 1;
        }
      }
      return count;
    })();

    if (
      sharedHeadlineEntities >= 3 ||
      (sharedCombinedEntities >= 3 &&
        sharedHeadlineEntities >= 2 &&
        (nonEntityHeadlineOverlap >= 1 || sharedCombinedTokens >= 4)) ||
      (sharedHeadlineEntities >= 2 &&
        nonEntityHeadlineOverlap >= 2 &&
        (headlineJaccard >= 0.3 || headlineContain >= 0.45))
    ) {
      return true;
    }
  }

  return false;
}
