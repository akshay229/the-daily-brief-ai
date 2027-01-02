import { scoreAiTechRelevance } from './topic.ts';
import type { CollectedArticle } from './types.ts';

export const PRIMARY_FRESHNESS_HOURS = 24;
export const FALLBACK_FRESHNESS_HOURS = 48;

export const PRIMARY_FRESHNESS_MS = PRIMARY_FRESHNESS_HOURS * 60 * 60 * 1000;
export const FALLBACK_FRESHNESS_MS = FALLBACK_FRESHNESS_HOURS * 60 * 60 * 1000;

/**
 * Minimum editorial importance score (0-100) required for an article to qualify
 * for a published edition. Prevents padding with low-value fluff, tutorials, or
 * tangential celebrity/culture coverage.
 */
export const MIN_EDITORIAL_IMPORTANCE_SCORE = 45;
export const MIN_EDITORIAL_RELEVANCE_SCORE = 8;
export const MIN_EDITORIAL_IMPACT_SCORE = 4;

export const EDITORIAL_SCORING_WEIGHTS = {
  significance: 30,
  impact: 20,
  relevance: 20,
  educationalValue: 15,
  sourceCredibility: 15,
} as const;

export const INSUFFICIENT_ELIGIBLE_STORIES_MESSAGE =
  'Not enough recent, distinct, high-value AI and technology developments are available within the last 24 hours. Please try again later, enable additional approved news sources, or explicitly approve the 48-hour fallback window.';

export type FreshnessWindowHours = typeof PRIMARY_FRESHNESS_HOURS | typeof FALLBACK_FRESHNESS_HOURS;
export type FreshnessBand = 'within_24h' | 'fallback_48h';

export type EditorialPillar =
  | 'ai_research'
  | 'software_cyber'
  | 'robotics_hardware'
  | 'business_policy_society';

export const EDITORIAL_PILLAR_LABELS: Record<EditorialPillar, string> = {
  ai_research: 'AI & Research',
  software_cyber: 'Software, Cybersecurity & Infrastructure',
  robotics_hardware: 'Robotics, Hardware & Emerging Tech',
  business_policy_society: 'Tech Business, Regulation & Society',
};

export type QualityFlag =
  | 'celebrity_culture'
  | 'tutorial_howto'
  | 'promotional_sponsored'
  | 'listicle_roundup'
  | 'generic_opinion'
  | 'superficial_ai_mention'
  | 'reader_callout';

export interface EditorialScoreBreakdown {
  significance: number;
  impact: number;
  relevance: number;
  educationalValue: number;
  sourceCredibility: number;
  penalty: number;
}

export interface EditorialAssessment {
  score: number;
  breakdown: EditorialScoreBreakdown;
  pillar: EditorialPillar;
  qualityFlags: QualityFlag[];
  hasStrongDevelopment: boolean;
  excludedLowValue: boolean;
  exclusionReason?: string;
  selectionReason: string;
}

export type FreshnessEvaluation =
  | { eligible: true; band: FreshnessBand; ageMs: number; publishedMs: number }
  | { eligible: false; reason: 'missing_date' | 'future_date' | 'too_old' };

export function resolveFreshnessWindowHours(allowExtendedFreshness?: boolean): FreshnessWindowHours {
  return allowExtendedFreshness === true ? FALLBACK_FRESHNESS_HOURS : PRIMARY_FRESHNESS_HOURS;
}

/**
 * Evaluates a story strictly against its original publisher publication timestamp
 * relative to actual server time (UTC epoch ms).
 * - Excludes missing/invalid timestamps, future-dated entries, and stories older than maxAgeHours.
 * - Boundary values where (nowMs - publishedMs) === maxAgeHours * 3600 * 1000 are eligible.
 */
export function evaluateArticleFreshness(
  publishedAt: string | null | undefined,
  nowMs = Date.now(),
  maxAgeHours: FreshnessWindowHours = PRIMARY_FRESHNESS_HOURS
): FreshnessEvaluation {
  if (!publishedAt || typeof publishedAt !== 'string') {
    return { eligible: false, reason: 'missing_date' };
  }

  const publishedMs = Date.parse(publishedAt);
  if (Number.isNaN(publishedMs)) {
    return { eligible: false, reason: 'missing_date' };
  }

  if (publishedMs > nowMs) {
    return { eligible: false, reason: 'future_date' };
  }

  const ageMs = nowMs - publishedMs;
  const maxAgeMs = maxAgeHours * 60 * 60 * 1000;
  if (ageMs > maxAgeMs) {
    return { eligible: false, reason: 'too_old' };
  }

  return {
    eligible: true,
    band: ageMs <= PRIMARY_FRESHNESS_MS ? 'within_24h' : 'fallback_48h',
    ageMs,
    publishedMs,
  };
}

export interface FreshnessFilterOptions {
  allowExtendedFreshness?: boolean;
}

export interface FreshnessFilterResult {
  eligibleArticles: CollectedArticle[];
  freshnessWindowHours: FreshnessWindowHours;
  primaryRecentCount: number;
  fallbackAgeCount: number;
  excludedTooOldCount: number;
  excludedFutureCount: number;
  excludedMissingDateCount: number;
}

/**
 * Filters articles strictly by original publication timestamp (default <= 24 hours;
 * <= 48 hours ONLY when allowExtendedFreshness is explicitly true) and sorts
 * newest-first (within_24h ahead of fallback_48h).
 */
export function filterFreshArticles(
  articles: CollectedArticle[],
  nowMs = Date.now(),
  options?: FreshnessFilterOptions
): FreshnessFilterResult {
  const freshnessWindowHours = resolveFreshnessWindowHours(options?.allowExtendedFreshness);
  const within24h: Array<{ article: CollectedArticle; publishedMs: number }> = [];
  const fallback48h: Array<{ article: CollectedArticle; publishedMs: number }> = [];
  let excludedTooOldCount = 0;
  let excludedFutureCount = 0;
  let excludedMissingDateCount = 0;

  for (const article of articles) {
    const check = evaluateArticleFreshness(article.publishedAt, nowMs, freshnessWindowHours);
    if (!check.eligible) {
      if (check.reason === 'future_date') excludedFutureCount += 1;
      else if (check.reason === 'too_old') excludedTooOldCount += 1;
      else excludedMissingDateCount += 1;
      continue;
    }

    if (check.band === 'within_24h') {
      within24h.push({ article, publishedMs: check.publishedMs });
    } else {
      fallback48h.push({ article, publishedMs: check.publishedMs });
    }
  }

  within24h.sort((a, b) => b.publishedMs - a.publishedMs);
  fallback48h.sort((a, b) => b.publishedMs - a.publishedMs);

  return {
    eligibleArticles: [...within24h, ...fallback48h].map((entry) => entry.article),
    freshnessWindowHours,
    primaryRecentCount: within24h.length,
    fallbackAgeCount: fallback48h.length,
    excludedTooOldCount,
    excludedFutureCount,
    excludedMissingDateCount,
  };
}

// ---------- Editorial Importance Scoring & Quality Filtering ----------

const SOURCE_CREDIBILITY_SCORES: Record<string, number> = {
  'mit technology review': 15,
  'bbc news': 15,
  'npr': 15,
  'the guardian': 15,
  'reuters': 15,
  'associated press': 15,
  'nasa': 15,
  'ieee spectrum': 14,
  'ars technica': 14,
  'techcrunch': 13,
  'sciencedaily': 13,
};

// High-significance concrete developments (research, security, launches, policy, major corporate events)
const SECURITY_INCIDENT_RE =
  /\b(cyber[- ]?attack(?:s)?|ransomware|zero[- ]day|data breach|hack(?:ed|s|ing)?|stolen|vulnerability|flaw|exploit(?:ed|s)?|critical patch|emergency patch|malware|phishing|espionage|outage|breach)\b/i;

const RESEARCH_BREAKTHROUGH_RE =
  /\b(breakthrough|discovered|discovers|peer[- ]reviewed|clinical study|new study|researchers (?:found|built|trained|developed|created|unveiled)|benchmark(?:s)?|open[- ]weights?|reasoning model|foundation model|frontier model|new model|architecture|quantum advantage|fusion|solid[- ]state|clinical trial|diagnostic|imaging model)\b/i;

const PRODUCT_LAUNCH_INFRA_RE =
  /\b(launches?|launched|releases?|released|unveils?|unveiled|introduces?|introduced|deploys?|deployed|rolls? out|open[- ]sources?|expands? .* (?:capacity|packaging|data cent(?:er|re)|fab)|announces?|announced|ships?|shipped|partners? with|acquires?|acquisition|merger|raises? \$|funding|invests?|investment)\b/i;

const POLICY_REGULATION_LEGAL_RE =
  /\b(regulat(?:ion(?:s)?|ory|e|es|ed)|lawmakers?|congress|senate|parliament|european union|\beu\b|ftc|doj|sec|copyright|intellectual property|antitrust|ban(?:s|ned)?|export (?:control|rule|limit)|government briefing|attorneys? general|bills?|legislation|courts?|rulings?|judges?|lawsuits?|sues?|sued|charges?|charged|indict(?:ed|ment)?|fine(?:d|s)?|safety audit|ai safety|treaty|executive order|policy|compliance|lobbying|litigation|legal (?:action|challenge|battle)|settlement(?:s)?|enforcement|mandate(?:s|d)?|oversight|safeguards?)\b/i;

const CORPORATE_ACCOUNTABILITY_RE =
  /\b(apologiz(?:e|es|ed)|apologis(?:e|es|ed)|resigns?|resigned|fired|ousted|layoffs?|cuts? \d+|recall(?:s|ed)?|shut(?:s)? down|investigates?|investigation|probe|whistleblower|leaked|earnings|revenue|cost(?:s)? [£$€]?\d|smuggl(?:ing|ed))\b/i;

// Real-world impact signals
const MONETARY_SCALE_RE =
  /(?:[$€£]\s*\d[\d,.]*(?:\s*(?:k|m|b|million|billion|trillion))?|\b\d[\d,.]*\s*(?:million|billion|trillion)\b)/i;

const BROAD_IMPACT_RE =
  /\b(millions?|billions?|global|worldwide|international|bilateral|us[- ]china|pact|treaty|accord|runaway|existential|frontier|industry|sector|nationwide|national|public|society|societal|consumers?|customers?|people|individuals?|households?|families|patients?|students?|children|communities?|voters?|taxpayers?|workers?|jobs?|job hunt|labor market|labour market|employment|economy|economic|supply chain|critical infrastructure|hospitals?|healthcare|schools?|education|universities?|banks?|financial|retailers?|supermarket|grid|power grid|energy|electricity|climate|environment(?:al)?|security|privacy|creators?|artists?|arts sector|developers?|enterprises?|business(?:es)?|governments?|parliament|lawmakers?|regulators?|attorneys? general|laws?|bills?|lawsuits?|legislation|citizens?|users?|safety|accountability|harms?|civil rights|public health|safeguards?|data[- ]?cent(?:er|re)(?:s)?)\b/i;

// Educational value signals
const EDUCATIONAL_DEPTH_RE =
  /\b(how (?:the |these |new )?(?:models?|systems?|chips?|robots?|attacks?|algorithms?) (?:work|affect|change|reshape|operate)|research(?:ers)?|study|findings?|analysis|implications?|explains?|evidence|method|framework|standard(?:s)?|protocol|encryption|training|inference|benchmark(?:s)?|architecture|semiconductor(?:s)?|packaging|copyright|governance|oversight|risk(?:s)?|bias|alignment|verification|autonomous|sensor(?:s)?|humanoid|labor|workforce|economic impact|cost|breach|theft|code|cyber[- ]?attack)\b/i;

// Content quality penalty & exclusion detectors
const ENTERTAINMENT_URL_PATH_RE =
  /\/(?:film|films|movies|movie|tv-and-radio|tv|music|fashion|style|lifeandstyle|culture|stage|books|food|travel|sport|sports|celebrity|games\/review)\//i;

const CELEBRITY_CULTURE_RE =
  /\b(actor|actress|hollywood|red carpet|oscar(?:s)?|grammy(?:s)?|emmy(?:s)?|box office|reality tv|filmmaking|movie(?:s)?|film(?:s|making)?|plays? (?:openai head|sam altman|elon musk|mark zuckerberg|[a-z]+ [a-z]+ in)|stars? in|interview|celebrity|viral animal|t-shirt|sticker|mug|merch|meme(?:s)?|cults?|daddies|vampirism|doomsday|album|concert|fashion|lifestyle|weekend culture|meta: reality tv|nathan fielder|pop culture|sitcom|drama)\b/i;

const TUTORIAL_URL_PATH_RE =
  /\/how-to-|\/turn-off-|\/tips-and-tricks|\/buyers-guide|\/gift-guide|\/best-deals/i;

const TUTORIAL_HOWTO_RE =
  /^(?:how to (?:get|turn off|disable|enable|remove|hide|stop|use|set up|fix|delete|make|customize|find|install|download)|tips for|guide to)\b|\b(how to get .* to go away|how to turn off|turn off ai|step-by-step|tips and tricks|beginner'?s guide|quick guide|cheat sheet|settings to change|pesky|pop-?ups?|walkthrough)\b/i;

const PROMO_SPONSORED_RE =
  /\b(sponsored|partner content|advertorial|affiliate|promo code|discount code|best deals|black friday|cyber monday|prime day|gift guide|coupon|where to buy|buy now|save \$\d+|\d+%\s*off|press release|webinar|register now)\b/i;

const LISTICLE_ROUNDUP_RE =
  /\b(?:(?:three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:dumb|weird|wild|crazy|hilarious|funny|bizarre|worst|best|top|biggest|most\s+\w+)\s+(?:ai\s+)?(?:moments|things|ways|reasons|fails|memes|trends|gadgets|apps)|dumb ai moments|year in review|in review:|the year'?s (?:best|worst|weirdest|dumbest)|(?:a\s+)?(?:running|ongoing|rolling|living)\s+(?:list|tracker|log|roundup|directory)|(?:weekly|monthly|daily)\s+(?:ai\s+)?roundup|everything we know|(?:ai\s+)?graveyard\s*:\s*(?:a\s+)?(?:running\s+)?list|directory of\s+(?:ai\s+)?(?:startups?|projects?|tools?))\b/i;

const READER_CALLOUT_RE =
  /\b(?:share your (?:memories|stories|thoughts|experiences|photos|pictures|views)|we['’]?d like to hear (?:from you|your)|tell us (?:your|about|what you think)|send us your|submit your (?:stories|photos|questions|memories)|reader(?:s)?['’]? (?:callout|poll|stories|memories)|join our callout)\b/i;

const OPINION_MARKER_RE =
  /^(?:opinion|editorial|commentary|column|essay|op-ed)\s*[:—-]/i;

const TECH_SPECIFIC_HEADLINE_RE =
  /\b(ai|a\.i\.|artificial intelligence|machine learning|deep learning|llm|openai|anthropic|deepmind|gemini|claude|meta ai|google|microsoft|nvidia|amd|intel|tsmc|apple|amazon|cyber[- ]?attack|cybersecurity|ransomware|zero[- ]day|malware|hack(?:ed|s)?|breach|data breach|semiconductor|microchip|chipmaker|gpu|cpu|quantum|robot(?:s|ics|ic)?|autonomous|humanoid|self[- ]driving|software|open[- ]source|algorithm|data[- ]?cent(?:er|re)(?:s)?|encryption|copyright|regulation|code)\b/i;

const TRIVIAL_PRODUCT_TWEAK_RE =
  /\b(pop-?ups?|pesky|button|toggle|menu|theme|wallpaper|emoji|sticker|settings?|shortcut|trick|sidebar|google docs)\b/i;

/**
 * Classifies an article into one of the four balanced editorial pillars.
 */
export function classifyEditorialPillar(
  article: Pick<CollectedArticle, 'headline' | 'description' | 'category'>
): EditorialPillar {
  const headline = article.headline.toLowerCase();
  const full = `${headline} ${article.description.toLowerCase()}`;

  const cyberScore =
    (SECURITY_INCIDENT_RE.test(headline) ? 4 : SECURITY_INCIDENT_RE.test(full) ? 2 : 0) +
    (/\b(software|open[- ]source|browser|operating system|cloud|server|infrastructure|code|encryption|developer(?:s)?|patch|firmware)\b/i.test(headline)
      ? 2
      : /\b(software|open[- ]source|browser|cloud|infrastructure|code|encryption|developer(?:s)?)\b/i.test(full)
      ? 1
      : 0);

  const hardwareRoboticsScore =
    (/\b(robot(?:s|ics|ic)?|humanoid|autonomous|drone(?:s)?|self[- ]driving|semiconductor(?:s)?|microchip(?:s)?|chipmaker(?:s)?|gpu(?:s)?|cpu(?:s)?|npu(?:s)?|tpu(?:s)?|nvidia|amd|intel|tsmc|quantum comput(?:ing|er|ers)|transistor|photonics|battery|hardware|chip|sensor)\b/i.test(
      headline
    )
      ? 4
      : /\b(robot(?:s|ics|ic)?|humanoid|autonomous|semiconductor(?:s)?|microchip(?:s)?|gpu(?:s)?|quantum comput(?:ing|er|ers)|hardware|chip|sensor)\b/i.test(
          full
        )
      ? 2
      : 0);

  const policyBusinessScore =
    (POLICY_REGULATION_LEGAL_RE.test(headline) ? 4 : POLICY_REGULATION_LEGAL_RE.test(full) ? 2 : 0) +
    (/\b(jobs?|job hunt|labor|labour|economy|economic|layoffs?|earnings|revenue|merger|acquisition|funding|smuggl(?:ing|ed)|apologiz(?:e|es|ed)|apologis(?:e|es|ed)|copyright|arts sector|market|antitrust|lawsuit|cost(?:s)? [£$€]?\d|startups?|business|graveyard|shut(?:s)? down|failed|didn'?t make it|data[- ]?cent(?:er|re)(?:s)?)\b/i.test(
      headline
    )
      ? 3
      : /\b(jobs?|labor|labour|economy|society|societal|copyright|arts sector|creative industry|layoffs?|funding|acquisition|lawsuit|startups?|industry|venture|data[- ]?cent(?:er|re)(?:s)?)\b/i.test(
          full
        )
      ? 1.5
      : 0);

  const researchAiScore =
    (RESEARCH_BREAKTHROUGH_RE.test(headline) ? 4 : RESEARCH_BREAKTHROUGH_RE.test(full) ? 2 : 0) +
    (/\b(ai|a\.i\.|artificial intelligence|machine learning|deep learning|llm|neural net|reasoning model|frontier model|openai|anthropic|deepmind|model|agent(?:s)?|foundation model|transformer|alignment|training)\b/i.test(
      headline
    )
      ? 2
      : /\b(ai|artificial intelligence|machine learning|deep learning|llm|openai|anthropic|deepmind)\b/i.test(
          full
        )
      ? 1
      : 0);

  // Give cybersecurity/hardware/policy priority when their specific headline cue leads
  if (SECURITY_INCIDENT_RE.test(headline) && cyberScore >= policyBusinessScore) {
    return 'software_cyber';
  }
  if (hardwareRoboticsScore >= 4 && hardwareRoboticsScore >= cyberScore && hardwareRoboticsScore >= policyBusinessScore) {
    return 'robotics_hardware';
  }
  if (policyBusinessScore >= 3 && policyBusinessScore >= cyberScore && policyBusinessScore >= researchAiScore) {
    return 'business_policy_society';
  }

  const entries: Array<[EditorialPillar, number]> = [
    ['ai_research', researchAiScore],
    ['software_cyber', cyberScore],
    ['robotics_hardware', hardwareRoboticsScore],
    ['business_policy_society', policyBusinessScore],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

function getSourceCredibilityScore(publisher: string): number {
  const key = publisher.trim().toLowerCase();
  return SOURCE_CREDIBILITY_SCORES[key] ?? 10;
}

/**
 * Evaluates an article's editorial importance on a transparent 0-100 scale
 * and applies content-quality filtering (celebrity interviews, product tutorials,
 * sponsored/promotional posts, meme listicles, generic opinion, superficial AI mentions).
 */
export function assessEditorialQuality(
  article: Pick<CollectedArticle, 'headline' | 'description' | 'category' | 'publisher' | 'url'>
): EditorialAssessment {
  const headline = article.headline.trim();
  const headlineLower = headline.toLowerCase();
  const description = article.description.trim();
  const descriptionLower = description.toLowerCase();
  const fullText = `${headlineLower} ${descriptionLower}`;
  const urlLower = (article.url ?? '').toLowerCase();

  // --- 1. Development Significance (0 - 30) ---
  let significance = 0;
  const hasSecurityIncident = SECURITY_INCIDENT_RE.test(headlineLower) || (SECURITY_INCIDENT_RE.test(descriptionLower) && /\b(hack|breach|attack|theft|stolen|ransomware|zero[- ]day|flaw)\b/i.test(headlineLower));
  const hasResearchBreakthrough = RESEARCH_BREAKTHROUGH_RE.test(fullText);
  const hasLaunchOrInfra = PRODUCT_LAUNCH_INFRA_RE.test(fullText);
  const hasPolicyOrLegal = POLICY_REGULATION_LEGAL_RE.test(fullText);
  const hasCorporateAccountability = CORPORATE_ACCOUNTABILITY_RE.test(fullText);

  if (hasSecurityIncident) significance += 28;
  else if (hasResearchBreakthrough) significance += 26;
  else if (hasPolicyOrLegal) significance += 24;
  else if (hasLaunchOrInfra) significance += 20;
  else if (hasCorporateAccountability) significance += 18;

  // Mild stacking when a story bridges two high-stakes dimensions (e.g., AI + cyberattack, or policy + industry)
  const devCategories = [
    hasSecurityIncident,
    hasResearchBreakthrough,
    hasPolicyOrLegal,
    hasLaunchOrInfra,
    hasCorporateAccountability,
  ].filter(Boolean).length;
  if (devCategories >= 2) significance += 4;
  significance = Math.min(EDITORIAL_SCORING_WEIGHTS.significance, significance);

  const isListiclePreview =
    LISTICLE_ROUNDUP_RE.test(headlineLower) || LISTICLE_ROUNDUP_RE.test(descriptionLower);
  const isReaderCalloutPreview =
    READER_CALLOUT_RE.test(headlineLower) || READER_CALLOUT_RE.test(descriptionLower);
  const hasStrongDevelopment =
    !isReaderCalloutPreview &&
    (hasSecurityIncident ||
      hasResearchBreakthrough ||
      (hasPolicyOrLegal && !isListiclePreview) ||
      (hasLaunchOrInfra && !TRIVIAL_PRODUCT_TWEAK_RE.test(headlineLower) && !isListiclePreview));

  // --- 2. Real-World Impact (0 - 20) ---
  let impact = 0;
  if (MONETARY_SCALE_RE.test(fullText)) impact += 8;
  const impactMatches = fullText.match(
    new RegExp(BROAD_IMPACT_RE.source, 'gi')
  );
  const uniqueImpactTerms = new Set((impactMatches ?? []).map((m) => m.toLowerCase()));
  impact += Math.min(12, uniqueImpactTerms.size * 4);
  if (/\b(critical|major|urgent|stolen|cost|alarm|crisis|warning|emergency)\b/i.test(headlineLower)) {
    impact += 4;
  }
  impact = Math.min(EDITORIAL_SCORING_WEIGHTS.impact, impact);

  // --- 3. AI & Tech Relevance (0 - 20) ---
  const rawRelevance = scoreAiTechRelevance(article);
  let relevance = Math.round(Math.min(1, rawRelevance / 120) * EDITORIAL_SCORING_WEIGHTS.relevance);
  // Boost slightly when core AI/tech is explicitly central to the headline
  if (TECH_SPECIFIC_HEADLINE_RE.test(headlineLower) && !ENTERTAINMENT_URL_PATH_RE.test(urlLower)) {
    relevance = Math.min(EDITORIAL_SCORING_WEIGHTS.relevance, relevance + 2);
  }

  // --- 4. Educational Value (0 - 15) ---
  let educationalValue = 0;
  if (description.length >= 120) educationalValue += 5;
  else if (description.length >= 60) educationalValue += 3;
  else if (description.length >= 25) educationalValue += 1;

  const depthMatches = fullText.match(new RegExp(EDUCATIONAL_DEPTH_RE.source, 'gi'));
  const uniqueDepthTerms = new Set((depthMatches ?? []).map((m) => m.toLowerCase()));
  educationalValue += Math.min(10, uniqueDepthTerms.size * 2.5);
  educationalValue = Math.round(
    Math.min(EDITORIAL_SCORING_WEIGHTS.educationalValue, educationalValue)
  );

  // --- 5. Source Credibility (0 - 15) ---
  const sourceCredibility = Math.min(
    EDITORIAL_SCORING_WEIGHTS.sourceCredibility,
    getSourceCredibilityScore(article.publisher)
  );

  // --- 6. Content Quality Penalties & Flags ---
  const qualityFlags: QualityFlag[] = [];
  let penalty = 0;

  const isPromo = PROMO_SPONSORED_RE.test(fullText) || TUTORIAL_URL_PATH_RE.test(urlLower) && /deal|gift/.test(urlLower);
  if (isPromo) {
    qualityFlags.push('promotional_sponsored');
    penalty += 50;
  }

  const isTutorial =
    !hasSecurityIncident &&
    (TUTORIAL_URL_PATH_RE.test(urlLower) ||
      TUTORIAL_HOWTO_RE.test(headlineLower) ||
      (TUTORIAL_HOWTO_RE.test(fullText) && TRIVIAL_PRODUCT_TWEAK_RE.test(fullText)));
  if (isTutorial) {
    qualityFlags.push('tutorial_howto');
    penalty += hasStrongDevelopment ? 20 : 42;
  }

  const isCelebrityCulture =
    ENTERTAINMENT_URL_PATH_RE.test(urlLower) ||
    CELEBRITY_CULTURE_RE.test(headlineLower) ||
    (CELEBRITY_CULTURE_RE.test(descriptionLower) && !hasStrongDevelopment);
  if (isCelebrityCulture) {
    qualityFlags.push('celebrity_culture');
    penalty += hasStrongDevelopment ? 18 : 48;
  }

  const isListicle = LISTICLE_ROUNDUP_RE.test(headlineLower) || LISTICLE_ROUNDUP_RE.test(descriptionLower);
  if (isListicle) {
    qualityFlags.push('listicle_roundup');
    penalty += hasStrongDevelopment ? 15 : 38;
  }

  if (isReaderCalloutPreview) {
    qualityFlags.push('reader_callout');
    penalty += 42;
  }

  const isOpinion = OPINION_MARKER_RE.test(headline) && !hasStrongDevelopment;
  if (isOpinion) {
    qualityFlags.push('generic_opinion');
    penalty += 22;
  }

  const headlineHasTech = TECH_SPECIFIC_HEADLINE_RE.test(headlineLower);
  const superficialMention =
    (!headlineHasTech && !hasStrongDevelopment) ||
    (isCelebrityCulture && !hasStrongDevelopment) ||
    (ENTERTAINMENT_URL_PATH_RE.test(urlLower) && !hasStrongDevelopment);
  if (superficialMention && !qualityFlags.includes('tutorial_howto')) {
    qualityFlags.push('superficial_ai_mention');
    penalty += 28;
  }

  const rawTotal = significance + impact + relevance + educationalValue + sourceCredibility;
  const score = Math.max(0, Math.min(100, Math.round(rawTotal - penalty)));

  const hardExcludePromo = qualityFlags.includes('promotional_sponsored');
  const hardExcludeCelebrity =
    qualityFlags.includes('celebrity_culture') && !hasStrongDevelopment;
  const hardExcludeTutorial =
    qualityFlags.includes('tutorial_howto') && !hasStrongDevelopment;
  const hardExcludeListicle =
    qualityFlags.includes('listicle_roundup') && !hasStrongDevelopment;
  const hardExcludeReaderCallout = qualityFlags.includes('reader_callout');
  const hardExcludeSuperficial =
    qualityFlags.includes('superficial_ai_mention') && !hasStrongDevelopment;

  const belowMinRelevance = relevance < MIN_EDITORIAL_RELEVANCE_SCORE;
  const belowMinImpact = impact < MIN_EDITORIAL_IMPACT_SCORE;

  const excludedLowValue =
    hardExcludePromo ||
    hardExcludeCelebrity ||
    hardExcludeTutorial ||
    hardExcludeListicle ||
    hardExcludeReaderCallout ||
    hardExcludeSuperficial ||
    belowMinRelevance ||
    belowMinImpact ||
    score < MIN_EDITORIAL_IMPORTANCE_SCORE;

  let exclusionReason: string | undefined;
  if (hardExcludePromo) exclusionReason = 'promotional or sponsored content';
  else if (hardExcludeReaderCallout) exclusionReason = 'reader callout or audience submission request without a new development';
  else if (hardExcludeCelebrity) exclusionReason = 'celebrity, entertainment, or culture piece with superficial AI link';
  else if (hardExcludeTutorial) exclusionReason = 'basic product tutorial or how-to guide';
  else if (hardExcludeListicle) exclusionReason = 'listicle, tracker, or roundup without a major new development';
  else if (hardExcludeSuperficial) exclusionReason = 'superficial AI or technology mention';
  else if (belowMinRelevance) {
    exclusionReason = `AI/tech relevance score ${relevance}/20 below minimum floor (${MIN_EDITORIAL_RELEVANCE_SCORE}/20)`;
  } else if (belowMinImpact) {
    exclusionReason = `real-world impact score ${impact}/20 below minimum floor (${MIN_EDITORIAL_IMPACT_SCORE}/20)`;
  } else if (score < MIN_EDITORIAL_IMPORTANCE_SCORE) {
    exclusionReason = `editorial importance score ${score}/100 below minimum threshold (${MIN_EDITORIAL_IMPORTANCE_SCORE})`;
  }

  const pillar = classifyEditorialPillar(article);

  // Build concise, factual explanation of why this story scored well (for admin draft review)
  const reasons: string[] = [];
  if (hasSecurityIncident) reasons.push('major cybersecurity/security incident');
  else if (hasResearchBreakthrough) reasons.push('substantive AI or technical research development');
  else if (hasPolicyOrLegal) reasons.push('technology regulation, copyright, or legal development');
  else if (hasLaunchOrInfra) reasons.push('notable product, hardware, or infrastructure announcement');
  else if (hasCorporateAccountability) reasons.push('significant industry accountability or business development');

  if (MONETARY_SCALE_RE.test(fullText)) reasons.push('quantified financial impact');
  else if (uniqueImpactTerms.size >= 2) reasons.push('broad real-world impact');

  if (educationalValue >= 10) reasons.push('high educational context');
  if (sourceCredibility >= 15) reasons.push(`established reporting (${article.publisher})`);

  if (reasons.length === 0) {
    reasons.push(`relevant ${EDITORIAL_PILLAR_LABELS[pillar].toLowerCase()} coverage`);
  }

  const selectionReason = `${EDITORIAL_PILLAR_LABELS[pillar]} — ${reasons.slice(0, 3).join(', ')}.`;

  return {
    score,
    breakdown: {
      significance,
      impact,
      relevance,
      educationalValue,
      sourceCredibility,
      penalty,
    },
    pillar,
    qualityFlags,
    hasStrongDevelopment,
    excludedLowValue,
    exclusionReason,
    selectionReason,
  };
}

export interface QualityFilterResult {
  qualifiedArticles: CollectedArticle[];
  assessmentsByUrl: Map<string, EditorialAssessment>;
  lowValueSkippedCount: number;
  skippedReasons: Record<string, number>;
}

/**
 * Filters out low-value items (celebrity interviews, tutorials, sponsored posts,
 * meme listicles, superficial AI mentions, and items below the minimum editorial threshold).
 */
export function filterQualityArticles(articles: CollectedArticle[]): QualityFilterResult {
  const qualifiedArticles: CollectedArticle[] = [];
  const assessmentsByUrl = new Map<string, EditorialAssessment>();
  const skippedReasons: Record<string, number> = {};
  let lowValueSkippedCount = 0;

  for (const article of articles) {
    const assessment = assessEditorialQuality(article);
    assessmentsByUrl.set(article.canonicalUrl, assessment);
    if (assessment.excludedLowValue) {
      lowValueSkippedCount += 1;
      const key =
        assessment.qualityFlags[0] ??
        (assessment.breakdown.relevance < MIN_EDITORIAL_RELEVANCE_SCORE
          ? 'below_min_relevance'
          : assessment.breakdown.impact < MIN_EDITORIAL_IMPACT_SCORE
            ? 'below_min_impact'
            : 'below_threshold');
      skippedReasons[key] = (skippedReasons[key] ?? 0) + 1;
      continue;
    }
    qualifiedArticles.push(article);
  }

  return {
    qualifiedArticles,
    assessmentsByUrl,
    lowValueSkippedCount,
    skippedReasons,
  };
}

export interface InsufficientStoriesMessageParams {
  eligibleCount: number;
  freshnessWindowHours: FreshnessWindowHours;
  stage?: 'collected' | 'fresh' | 'tech' | 'quality' | 'unique_events' | 'after_history';
  excludedTooOldCount?: number;
  excludedFutureCount?: number;
  excludedMissingDateCount?: number;
  offTopicSkippedCount?: number;
  lowValueSkippedCount?: number;
  eventsMergedCount?: number;
  historySkippedCount?: number;
  fallback48hEligibleCount?: number;
}

/**
 * Produces an actionable administrator-facing error message detailing how many
 * eligible stories were found and why remaining items were excluded.
 */
export function buildInsufficientFreshStoriesMessage(
  params: InsufficientStoriesMessageParams
): string {
  const {
    eligibleCount,
    freshnessWindowHours,
    stage,
    excludedTooOldCount = 0,
    excludedFutureCount = 0,
    excludedMissingDateCount = 0,
    offTopicSkippedCount = 0,
    lowValueSkippedCount = 0,
    eventsMergedCount = 0,
    historySkippedCount = 0,
    fallback48hEligibleCount,
  } = params;

  const stageLabel =
    stage === 'fresh'
      ? `article${eligibleCount === 1 ? '' : 's'} published within the last ${freshnessWindowHours} hours`
      : stage === 'tech'
      ? `AI and technology stor${eligibleCount === 1 ? 'y' : 'ies'} within the last ${freshnessWindowHours} hours`
      : stage === 'quality'
      ? `meaningful, high-value AI and technology stor${eligibleCount === 1 ? 'y' : 'ies'} within the last ${freshnessWindowHours} hours`
      : stage === 'after_history'
      ? `new (non-repeated), high-value AI and technology event${eligibleCount === 1 ? '' : 's'} within the last ${freshnessWindowHours} hours`
      : `distinct, meaningful AI and technology event${eligibleCount === 1 ? '' : 's'} within the last ${freshnessWindowHours} hours`;

  const lead = `Found only ${eligibleCount} eligible ${stageLabel} (3 required). Older or low-value stories are not used automatically.`;

  const exclusions: string[] = [];
  if (excludedTooOldCount > 0) exclusions.push(`${excludedTooOldCount} older than ${freshnessWindowHours}h`);
  if (excludedFutureCount > 0) exclusions.push(`${excludedFutureCount} future-dated`);
  if (excludedMissingDateCount > 0) exclusions.push(`${excludedMissingDateCount} missing/invalid timestamp`);
  if (offTopicSkippedCount > 0) exclusions.push(`${offTopicSkippedCount} off-topic`);
  if (lowValueSkippedCount > 0) exclusions.push(`${lowValueSkippedCount} low-value/superficial`);
  if (eventsMergedCount > 0) exclusions.push(`${eventsMergedCount} merged duplicate event${eventsMergedCount === 1 ? '' : 's'}`);
  if (historySkippedCount > 0) exclusions.push(`${historySkippedCount} recently published`);

  const details = exclusions.length > 0 ? ` Excluded: ${exclusions.join(', ')}.` : '';

  if (freshnessWindowHours === PRIMARY_FRESHNESS_HOURS) {
    if (typeof fallback48hEligibleCount === 'number' && fallback48hEligibleCount >= 3) {
      return `${lead}${details} ${fallback48hEligibleCount} eligible stories are available within the last 48 hours—explicitly approve the 48-hour fallback window to draft with older stories (they will be clearly labeled).`;
    }
    return `${lead}${details} Try again later, enable additional approved RSS sources, or explicitly approve the 48-hour fallback window if you want to allow stories up to 48 hours old.`;
  }

  return `${lead}${details} Even with the approved 48-hour fallback window, fewer than 3 qualifying stories are available. Try again later or enable additional approved RSS sources.`;
}

export interface RankedEditorialCandidate {
  article: CollectedArticle;
  freshnessBand: FreshnessBand;
  editorialScore: number;
  relevanceScore: number;
  pillar: EditorialPillar;
  breakdown: EditorialScoreBreakdown;
  qualityFlags: QualityFlag[];
  selectionReason: string;
  publishedMs: number;
  ageHours: number;
}

/**
 * Orders unique, relevant, fresh, quality-passing candidate events so that:
 * 1. Only articles within the active freshness window (24h default, 48h opt-in) enter the pool.
 * 2. Articles within the last 24 hours always precede 24–48 hour fallback articles.
 * 3. Within each freshness band, candidates are ranked by EDITORIAL IMPORTANCE FIRST,
 *    with publication timestamp (newest first) as the secondary ranking factor.
 * 4. Editorial pillar diversity (AI & research, software/cybersecurity, robotics/hardware,
 *    business/regulation/society) is preferred across the leading candidates without
 *    lowering quality or excluding high-value stories.
 */
export function selectCandidatesForEditorialDiversity(
  articles: CollectedArticle[],
  options?: {
    maxCandidates?: number;
    nowMs?: number;
    allowExtendedFreshness?: boolean;
    enforceQualityGate?: boolean;
  }
): RankedEditorialCandidate[] {
  const maxCandidates = options?.maxCandidates ?? 15;
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeHours = resolveFreshnessWindowHours(options?.allowExtendedFreshness);
  const enforceQualityGate = options?.enforceQualityGate !== false;

  const ranked: RankedEditorialCandidate[] = [];
  for (const article of articles) {
    const freshness = evaluateArticleFreshness(article.publishedAt, nowMs, maxAgeHours);
    if (!freshness.eligible) continue;

    const assessment = assessEditorialQuality(article);
    if (enforceQualityGate && assessment.excludedLowValue) continue;

    ranked.push({
      article,
      freshnessBand: freshness.band,
      editorialScore: assessment.score,
      relevanceScore: scoreAiTechRelevance(article),
      pillar: assessment.pillar,
      breakdown: assessment.breakdown,
      qualityFlags: assessment.qualityFlags,
      selectionReason: assessment.selectionReason,
      publishedMs: freshness.publishedMs,
      ageHours: Math.round((freshness.ageMs / (60 * 60 * 1000)) * 10) / 10,
    });
  }

  // Editorial importance FIRST; publication time (newest first) is the secondary ranking factor
  const compareByImportanceThenFreshness = (
    a: RankedEditorialCandidate,
    b: RankedEditorialCandidate
  ) => {
    if (b.editorialScore !== a.editorialScore) return b.editorialScore - a.editorialScore;
    if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
    if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
    return b.article.description.length - a.article.description.length;
  };

  const primaryPool = ranked
    .filter((r) => r.freshnessBand === 'within_24h')
    .sort(compareByImportanceThenFreshness);
  const fallbackPool = ranked
    .filter((r) => r.freshnessBand === 'fallback_48h')
    .sort(compareByImportanceThenFreshness);

  // Pick highest-scoring candidate from each distinct editorial pillar first,
  // then remaining candidates strictly by importance score -> freshness.
  // Never lets a drastically weaker story (more than 20 pts lower) bump a much stronger story out of top slots.
  const orderWithBalancedPillars = (
    pool: RankedEditorialCandidate[]
  ): RankedEditorialCandidate[] => {
    if (pool.length <= 1) return pool;
    const picked: RankedEditorialCandidate[] = [];
    const remaining = [...pool];
    const usedPillars = new Set<EditorialPillar>();
    const topScore = pool[0].editorialScore;

    // Pass 1: try picking the top story from each distinct pillar that is reasonably competitive
    while (picked.length < Math.min(4, maxCandidates)) {
      const nextIdx = remaining.findIndex(
        (item) => !usedPillars.has(item.pillar) && item.editorialScore >= topScore - 20
      );
      if (nextIdx === -1) break;
      const [item] = remaining.splice(nextIdx, 1);
      usedPillars.add(item.pillar);
      picked.push(item);
    }

    // Pass 2: fill the rest strictly by editorial importance -> recency
    return [...picked, ...remaining].slice(0, maxCandidates);
  };

  const primaryOrdered = orderWithBalancedPillars(primaryPool);
  if (primaryOrdered.length >= maxCandidates) {
    return primaryOrdered.slice(0, maxCandidates);
  }

  const fallbackOrdered = orderWithBalancedPillars(fallbackPool);
  const combined = [...primaryOrdered];
  for (const item of fallbackOrdered) {
    if (combined.length >= maxCandidates) break;
    combined.push(item);
  }
  return combined;
}

/**
 * Checks whether the model concentrated stories into fewer publishers even though
 * the eligible high-value candidate pool contained more distinct publishers.
 * Returns a human-readable retry hint when concentration is avoidable, or null otherwise.
 */
export function checkAvoidablePublisherConcentration(
  selectedArticles: CollectedArticle[],
  candidateArticles: CollectedArticle[]
): string | null {
  if (selectedArticles.length < 3) return null;

  const selectedPublishers = new Set(
    selectedArticles.map((a) => a.publisher.trim().toLowerCase())
  );
  const availablePublishers = new Set(
    candidateArticles.map((a) => a.publisher.trim().toLowerCase())
  );

  const targetPublisherCount = Math.min(3, availablePublishers.size);
  if (selectedPublishers.size < targetPublisherCount) {
    const missingPublishers = Array.from(availablePublishers).filter(
      (p) => !selectedPublishers.has(p)
    );
    return `Selected ${selectedPublishers.size} publisher(s) when ${targetPublisherCount} distinct publisher(s) were available in the eligible pool. Prefer selecting genuinely distinct events from different publishers only when quality is comparable (available: ${missingPublishers.slice(0, 5).join(', ')}).`;
  }

  return null;
}
