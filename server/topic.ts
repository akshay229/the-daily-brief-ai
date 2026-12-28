import type { CollectedArticle } from './types.ts';

/**
 * High-signal AI, computing, software, robotics, cybersecurity, and emerging-tech terms.
 * Used to keep The Daily Brief AI strictly focused on AI and technology rather than general news.
 */
const AI_TECH_TERM_REGEX =
  /\b(ai|a\.i\.|artificial intelligence|machine learning|deep learning|neural net(?:work)?s?|llm|large language model(?:s)?|chatbot(?:s)?|generative ai|genai|gpt|gemini|claude|openai|anthropic|deepmind|meta ai|copilot|agentic|ai agent(?:s)?|transformer model|computer vision|nlp|robotics?|robot(?:s|ic)?|automation|autonomous|humanoid|drone(?:s)?|cybersecurity|cyber[- ]?attack(?:s)?|ransomware|malware|phishing|zero[- ]day|encryption|quantum comput(?:ing|er|ers)|semiconductor(?:s)?|microchip(?:s)?|gpu(?:s)?|cpu(?:s)?|chipmaker(?:s)?|nvidia|amd|intel|tsmc|data cent(?:er|re)(?:s)?|cloud comput(?:ing|e)|software|open[- ]source|programming|coding|developer(?:s)?|algorithm(?:s)?|app(?:s|lication)?|operating system|smartphone(?:s)?|iphone|android|laptop(?:s)?|wearable(?:s)?|smart glasses|vr|virtual reality|augmented reality|ar headset|spatial computing|self[- ]driving|autonomous vehicle(?:s)?|battery tech|silicon|biotech|synthetic biology|gene editing|crispr|digital privacy|deepfake(?:s)?|misinformation|disinformation|social media platform|tech giant(?:s)?|silicon valley|startup(?:s)?|computing|internet|broadband|satellite internet|5g|6g|blockchain|cryptograph(?:y|ic)|digital literacy|prompt injection|alignment|benchmark(?:s)?|inference|training run|compute|open weights|model weights|reasoning model|multimodal)\b/i;

/**
 * Clearly off-topic categories (sports, celebrity, entertainment, general politics/war)
 * that should be excluded unless the article explicitly mentions AI or core technology.
 */
const OFF_TOPIC_REGEX =
  /\b(premier league|nfl|nba|mlb|fifa|world cup|champions league|olympics|tennis|cricket|golf|box office|oscar(?:s)?|grammy(?:s)?|emmy(?:s)?|celebrity|red carpet|kardashian|royal family|prince harry|meghan markle|cooking recipe|baking|horoscope|reality tv|soap opera|album review|concert tour|broadway|weather forecast|traffic jam)\b/i;

/**
 * Strong AI/tech anchors that justify keeping even policy, economic, or scientific stories
 * because they have a direct, meaningful connection to AI or technology.
 */
const STRONG_AI_TECH_ANCHOR_REGEX =
  /\b(ai|a\.i\.|artificial intelligence|machine learning|llm|openai|anthropic|deepmind|robot(?:s|ics|ic)?|automation|cybersecurity|ransomware|semiconductor(?:s)?|microchip(?:s)?|gpu(?:s)?|nvidia|quantum comput(?:ing|er)|software|algorithm(?:s)?|deepfake(?:s)?|data cent(?:er|re)|autonomous vehicle|self[- ]driving|open[- ]source|ai regulation|ai safety|digital privacy|encryption)\b/i;

export function isAiTechArticle(article: Pick<CollectedArticle, 'headline' | 'description' | 'category'>): boolean {
  const text = `${article.headline} ${article.description}`.toLowerCase();
  const hasOffTopic = OFF_TOPIC_REGEX.test(text);
  const hasStrongAnchor = STRONG_AI_TECH_ANCHOR_REGEX.test(text);

  if (hasOffTopic && !hasStrongAnchor) {
    return false;
  }

  if (AI_TECH_TERM_REGEX.test(text)) {
    return true;
  }

  // Allow items from explicitly AI-focused feeds if they aren't flagged off-topic
  const categoryLower = article.category.toLowerCase();
  if (
    !hasOffTopic &&
    (categoryLower.includes('artificial intelligence') ||
      categoryLower === 'ai' ||
      categoryLower.includes('ai research'))
  ) {
    return true;
  }

  return false;
}

/**
 * Filters collected RSS items down to articles meaningfully connected to AI and technology.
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
