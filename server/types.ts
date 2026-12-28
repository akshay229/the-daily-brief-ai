export interface RssSourceConfig {
  id: string;
  publisher: string;
  name: string;
  category: string;
  feedUrl: string;
  enabled: boolean;
  licenseNote: string;
}

export interface CollectedArticle {
  id: string;
  sourceId: string;
  publisher: string;
  sourceName: string;
  category: string;
  headline: string;
  description: string;
  url: string;
  canonicalUrl: string;
  publishedAt: string | null;
}

export interface FeedFetchDiagnostic {
  sourceId: string;
  publisher: string;
  name: string;
  succeeded: boolean;
  itemCount: number;
  error?: string;
}

export interface FeedCollectionResult {
  articles: CollectedArticle[];
  diagnostics: FeedFetchDiagnostic[];
  duplicatesRemoved: number;
}
