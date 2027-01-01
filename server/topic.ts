import type { CollectedArticle } from './types.ts';

/**
 * High-signal core AI, machine learning, robotics, cybersecurity, computing hardware,
 * and software/technology terms. Deliberately excludes vague standalone science/health terms.
 */
const CORE_AI_TECH_TERM_REGEX =
  /\b(ai|a\.i\.|artificial intelligence|machine learning|deep learning|neural net(?:work)?s?|llm|large language model(?:s)?|chatbot(?:s)?|generative ai|genai|gpt[- ]?\d*|gemini|claude|openai|anthropic|deepmind|meta ai|copilot|agentic|ai agent(?:s)?|transformer model|computer vision|natural language processing|nlp|robotics?|robot(?:s|ic)?|automation|autonomous|humanoid|drone(?:s)?|cybersecurity|cyber[- ]?attack(?:s)?|ransomware|malware|phishing|zero[- ]day|encryption|quantum comput(?:ing|er|ers)|semiconductor(?:s)?|microchip(?:s)?|chipmaker(?:s)?|gpu(?:s)?|cpu(?:s)?|npu(?:s)?|tpu(?:s)?|nvidia|amd|intel|tsmc|qualcomm|broadcom|data[- ]?cent(?:er|re)(?:s)?|cloud comput(?:ing|e)|software|open[- ]source|programming|coding|developer(?:s)?|algorithm(?:s)?|operating system|smartphone(?:s)?|iphone|android|laptop(?:s)?|wearable(?:s)?|smart glasses|virtual reality|augmented reality|ar headset|spatial computing|self[- ]driving|autonomous vehicle(?:s)?|silicon valley|tech giant(?:s)?|digital privacy|deepfake(?:s)?|prompt injection|ai alignment|ai safety|ai regulation|open weights|model weights|reasoning model|multimodal|inference|training run|foundation model|chip export|brain[- ]computer interface|sensor array|microprocessor|transistor(?:s)?|photonics)\b/i;

/**
 * Secondary technology industry and product context terms that strengthen relevance
 * when paired with computing/software/AI/hardware context.
 */
const SECONDARY_TECH_TERM_REGEX =
  /\b(computing|tech(?:nology)? company|tech firm|tech startup|app store|browser(?:s)?|server(?:s)?|cloud platform|cyber|vulnerability|security patch|hackers?|data breach|encrypted|satellite internet|5g|6g|broadband|silicon|lithography|wafer|robotics startup|autonomous system|smart sensor|battery chemistry|solid[- ]state battery|fusion reactor|supercomputer(?:s)?|benchmark(?:s)?|misinformation|disinformation|social media platform)\b/i;

/**
 * Clearly off-topic entertainment, sports, lifestyle, and celebrity topics.
 */
const OFF_TOPIC_REGEX =
  /\b(premier league|nfl|nba|mlb|fifa|world cup|champions league|olympics|tennis|cricket|golf|box office|oscar(?:s)?|grammy(?:s)?|emmy(?:s)?|celebrity|red carpet|kardashian|royal family|prince harry|meghan markle|cooking recipe|baking|horoscope|reality tv|soap opera|album review|concert tour|broadway|weather forecast|traffic jam)\b/i;

/**
 * General health, clinical medicine, nutrition, psychology, and pure-science topics
 * that should be EXCLUDED unless the article has a direct, substantial AI or technology anchor.
 */
const LOOSE_SCIENCE_HEALTH_REGEX =
  /\b(clinical trial(?:s)?|cancer|tumou?r(?:s)?|alzheimer'?s?|dementia|diabetes|obesity|weight[- ]loss|vaccine(?:s)?|cholesterol|blood pressure|heart disease|stroke|asthma|arthritis|gut microbiome|diet(?:ary)?|nutrition|mental health|psychotherap(?:y|ist)|depression|anxiety|pregnancy|prenatal|fertility|sleep study|vitamin(?:s)?|antibiotic(?:s)?|blood test|biopsy|surgery|patients? recover|mouse study|mice study|lab mice|fossil(?:s)?|dinosaur(?:s)?|exoplanet(?:s)?|black hole(?:s)?|galaxy|galaxies|supernova|earthquake(?:s)?|volcano(?:es)?|endangered species|bird migration|coral reef|deforestation|biodiversity|archaeolog(?:y|ical)|marine biology|paleontolog(?:y|ical)|evolutionary biology|weather pattern|ocean current|forest ecosystem|soil bacteria)\b/i;

/**
 * Direct, substantial AI or technology anchors required to keep a science, health,
 * policy, or business story in The Daily Brief AI.
 */
const SUBSTANTIAL_TECH_ANCHOR_REGEX =
  /\b(ai|a\.i\.|artificial intelligence|machine learning|deep learning|neural net(?:work)?s?|llm|large language model(?:s)?|chatbot(?:s)?|openai|anthropic|deepmind|robot(?:s|ics|ic)?|automation|autonomous|cybersecurity|ransomware|malware|zero[- ]day|semiconductor(?:s)?|microchip(?:s)?|chipmaker(?:s)?|gpu(?:s)?|cpu(?:s)?|nvidia|amd|intel|tsmc|quantum comput(?:ing|er|ers)|supercomputer(?:s)?|software|algorithm(?:s)?|computer vision|deepfake(?:s)?|data[- ]?cent(?:er|re)(?:s)?|brain[- ]computer interface|self[- ]driving|autonomous vehicle(?:s)?|open[- ]source|ai regulation|ai safety|digital privacy|encryption|wearable sensor|diagnostic software|imaging model|foundation model)\b/i;

/**
 * Scores an article's editorial relevance to AI and technology.
 * Higher scores correspond to direct AI/ML, robotics, cybersecurity, semiconductors,
 * computing hardware, and core tech-industry developments.
 * Returns 0 for excluded/irrelevant stories.
 */
export function scoreAiTechRelevance(
  article: Pick<CollectedArticle, 'headline' | 'description' | 'category'>
): number {
  const headlineLower = article.headline.toLowerCase();
  const fullText = `${headlineLower} ${article.description.toLowerCase()}`;

  const hasOffTopic = OFF_TOPIC_REGEX.test(fullText);
  const hasLooseScienceHealth = LOOSE_SCIENCE_HEALTH_REGEX.test(fullText);
  const hasSubstantialAnchor = SUBSTANTIAL_TECH_ANCHOR_REGEX.test(fullText);
  const hasHeadlineAnchor = SUBSTANTIAL_TECH_ANCHOR_REGEX.test(headlineLower);

  // Exclude sports/celebrity/lifestyle unless anchored directly to AI/tech
  if (hasOffTopic && !hasSubstantialAnchor) {
    return 0;
  }

  // Exclude general health, medical research, and loose pure science unless there is
  // a direct, substantial AI or technology connection
  if (hasLooseScienceHealth && !hasSubstantialAnchor) {
    return 0;
  }

  const coreInHeadline = CORE_AI_TECH_TERM_REGEX.test(headlineLower);
  const coreInBody = CORE_AI_TECH_TERM_REGEX.test(fullText);
  const secondaryInHeadline = SECONDARY_TECH_TERM_REGEX.test(headlineLower);
  const secondaryInBody = SECONDARY_TECH_TERM_REGEX.test(fullText);

  if (!coreInBody && !secondaryInBody) {
    return 0;
  }

  // Do not admit a loose health/science article on secondary buzzwords alone
  if (hasLooseScienceHealth && !coreInBody) {
    return 0;
  }

  let score = 0;
  if (coreInHeadline) score += 50;
  if (coreInBody) score += 25;
  if (hasHeadlineAnchor) score += 20;
  if (secondaryInHeadline) score += 15;
  if (secondaryInBody) score += 10;

  // Mild bonus for core AI/tech subjects named explicitly in headline
  if (/\b(ai|artificial intelligence|machine learning|llm|agent(?:s)?|openai|anthropic|deepmind|robot(?:s|ics)?|cybersecurity|ransomware|zero[- ]day|semiconductor(?:s)?|microchip(?:s)?|gpu(?:s)?|nvidia|quantum comput(?:ing|er))\b/i.test(headlineLower)) {
    score += 15;
  }

  // Slight penalty when a story mixes substantial tech with heavy health/science context
  // unless the tech anchor itself leads the headline
  if (hasLooseScienceHealth && !hasHeadlineAnchor) {
    score = Math.max(10, score - 20);
  }

  return score;
}

export function isAiTechArticle(
  article: Pick<CollectedArticle, 'headline' | 'description' | 'category'>
): boolean {
  return scoreAiTechRelevance(article) > 0;
}

/**
 * Filters collected RSS items down to articles with a direct, substantial connection
 * to AI and technology (no blind pass-through by feed label alone).
 */
export function filterAiTechArticles(articles: CollectedArticle[]): {
  relevantArticles: CollectedArticle[];
  offTopicSkippedCount: number;
} {
  const relevantArticles: CollectedArticle[] = [];
  let offTopicSkippedCount = 0;

  for (const article of articles) {
    if (isAiTechArticle(article)) {
      relevantArticles.push(article);
    } else {
      offTopicSkippedCount += 1;
    }
  }

  return { relevantArticles, offTopicSkippedCount };
}
