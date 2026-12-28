import type { Edition } from '../types/edition';

export const FEEDBACK_MORE_LESS_OPTIONS = [
  'World & Policy',
  'Science & Environment',
  'Technology & Systems',
  'Urban Design & Culture',
  'Economics & Work',
  'Critical Thinking Lessons',
  'Vocabulary & Language',
  'Interactive Quizzes',
] as const;

export const FEEDBACK_NEW_TOPICS_OPTIONS = [
  'History of Everyday Objects',
  'Behavioral Psychology',
  'Climate Adaptation',
  'Philosophy & Ethics',
  'Architecture & Cities',
  'Public Health Basics',
  'Statistics & Media Literacy',
  'Literature & Rhetoric',
] as const;

export const SAMPLE_EDITIONS: Edition[] = [
  {
    id: 'edition-001',
    editionType: 'sample',
    issueNumber: '001',
    dayOfWeek: 'Monday',
    dateLabel: 'December 28, 2026',
    isoDate: '2026-12-28',
    totalReadMinutes: 10,
    isCurrent: true,
    sampleLabel: 'Sample Edition',
    themeNote: 'Fictional preview issue curated to demonstrate the daily reading experience.',
    stories: [
      {
        id: 'e1-story-1',
        rank: 'lead',
        category: 'Energy & Transit',
        readingTimeMinutes: 3,
        headline: 'Harbor Towns Pilot Swappable Sodium-Ion Battery Packs for Commuter Ferries',
        summary:
          'In this fictional scenario, a coalition of three small northern port authorities has begun testing containerized sodium-ion battery modules that slide off passenger ferries during routine ten-minute boarding stops. Rather than waiting at high-voltage shore chargers during peak morning traffic, vessels exchange depleted packs for units charged slowly overnight when grid demand sits at its lowest.',
        whyItMatters:
          'Short-haul maritime routes struggle less with battery range than with dockside charging bottlenecks and peak electricity costs. Swappable chemistry that relies on abundant salt-based materials rather than scarce metals illustrates how operational design can sometimes solve infrastructure limits faster than pure hardware breakthroughs.',
        byline: 'Fictional Sample Desk',
        imageUrl: '/src/assets/images/story_electric_ferry_1798451354836.jpg',
        imageAlt: 'Electric passenger ferry moored beside a weathered timber harbor pier under overcast skies',
        figureCaption: 'Fig. 1 — Illustrative harbor scene depicting short-haul commuter transit.',
        accentMotif: 'transit',
        source: {
          publication: 'Sample Maritime Ledger (Placeholder)',
          referenceCode: 'SAMPLE-REF-001A',
          note: 'This news item is entirely fictional and written for preview purposes. When real reporting is connected later, verified primary sources and citations will appear here.',
        },
      },
      {
        id: 'e1-story-2',
        rank: 'secondary',
        category: 'Urban Design',
        readingTimeMinutes: 2,
        headline: 'Mid-Sized Cities Convert Underused Surface Parking Into Modular Micro-Forests',
        summary:
          'A fictional municipal grant program highlights twelve neighborhoods that replaced asphalt lots smaller than a tennis court with dense native saplings, permeable gravel paths, and wooden benches. Early local observations point to noticeably cooler sidewalk temperatures and calmer foot traffic between apartment blocks.',
        whyItMatters:
          'Major urban parks take decades of funding and land acquisition, while fragmented pocket lots sit idle in plain sight. Small, repeatable shade corridors show how modest civic interventions can improve daily comfort without waiting for citywide master plans.',
        byline: 'Fictional Sample Desk',
        imageUrl: '/src/assets/images/story_urban_forest_1798451354655.jpg',
        imageAlt: 'Urban pocket park lined with dense green saplings and a curving stone footpath between brick apartment buildings',
        figureCaption: 'Fig. 2 — Illustrative pocket forest between residential blocks.',
        accentMotif: 'canopy',
        source: {
          publication: 'Sample Civic Review (Placeholder)',
          referenceCode: 'SAMPLE-REF-001B',
          note: 'This story is a fictional placeholder crafted to model concise urban-design reporting. No live external news source is linked in this preview.',
        },
      },
      {
        id: 'e1-story-3',
        rank: 'secondary',
        category: 'Science & Archives',
        readingTimeMinutes: 2,
        headline: 'Regional Libraries Digitize Fifty Years of Handwritten Local Weather Journals',
        summary:
          'In this illustrative dispatch, volunteer archivists across coastal counties completed scanning hundreds of cloth-bound rainfall and wind ledgers kept by schoolteachers, station masters, and harbor pilots. Pairing careful manual transcription with double-check proofreading keeps delicate older ink legible for future researchers.',
        whyItMatters:
          'Satellite records only stretch back a few decades, leaving crucial blind spots in how specific valleys and coastlines behave across generations. Preserving fragile paper notebooks turns private local diligence into an open public baseline for climate and agricultural planning.',
        byline: 'Fictional Sample Desk',
        imageUrl: '/src/assets/images/story_weather_journals_1798451353035.jpg',
        imageAlt: 'Open archival weather ledgers and a brass magnifying glass on a wooden library table beside tall windows',
        figureCaption: 'Fig. 3 — Illustrative historical weather logbooks in an archival reading room.',
        accentMotif: 'ledger',
        source: {
          publication: 'Sample Archival Quarterly (Placeholder)',
          referenceCode: 'SAMPLE-REF-001C',
          note: 'This article is fictional sample data designed for testing layout and reading flow. Verified archival citations will be added in future versions.',
        },
      },
    ],
    learningTopic: {
      category: 'Critical Thinking',
      readingTimeMinutes: 2,
      title: 'Goodhart’s Law: When a Measure Becomes a Target',
      subtitle: 'Why optimizing the wrong number quietly undermines the goal you actually care about.',
      explanation:
        'Named after economist Charles Goodhart, the principle states that when a single metric becomes a strict target, people instinctively adjust their behavior to raise the number rather than improve the underlying reality. Metrics work best as compass readings that reveal trends—not as finish lines tied to narrow rewards or penalties.',
      realWorldExample:
        'Imagine a city bus system penalized solely for late arrivals at major terminals. Drivers may occasionally skip low-ridership stops or pull away slightly early to stay on schedule. The on-time percentage climbs on paper, yet actual commuters wait longer and trust the service less.',
      keyTakeaway:
        'Whenever you track a goal—at work, in public policy, or in daily study—pair any single metric with a human check: ask whether improving the score still serves the original purpose.',
      imageUrl: '/src/assets/images/learn_goodharts_law_1798451354208.jpg',
      imageAlt: 'Editorial illustration of a brass drafting compass measuring balanced geometric stone blocks on an ink grid',
      figureCaption: 'Fig. 4 — Measurement serves clarity only when kept in proportion to the whole structure.',
    },
    wordOfTheDay: {
      word: 'Perspicacious',
      pronunciation: '/ˌpɜː.spɪˈkeɪ.ʃəs/',
      partOfSpeech: 'Adjective',
      etymology: 'From Latin perspicere, meaning "to look closely through."',
      meaning: 'Having a ready insight into things; showing unusually clear discernment and sound judgment beneath the surface.',
      exampleSentence:
        'A perspicacious reader pauses to distinguish a careful argument from a confident headline.',
    },
    didYouKnow: {
      title: 'Why Historic Libraries Shelved Books Spine-Inward',
      fact: 'Before modern cataloging, many European chained libraries placed books with their fore-edges facing the room rather than their spines.',
      explanation:
        'When valuable volumes were fastened to wooden desks with short iron chains, turning the gilded or labeled page edge outward made it easier to pull a book forward onto the lectern without twisting the chain—and titles were neatly lettered right across the paper edges.',
    },
    quiz: [
      {
        id: 'e1-q1',
        prompt: 'In the fictional ferry briefing, what main bottleneck do swappable sodium-ion battery packs help solve?',
        options: [
          'They eliminate the need for harbor pilots during fog.',
          'They avoid dockside charging delays and peak daytime electricity strain.',
          'They allow commuter ferries to cross open oceans without stopping.',
          'They replace passenger decks with extra cargo containers.',
        ],
        correctIndex: 1,
        explanation:
          'Swapping pre-charged packs during short ten-minute boarding stops lets vessels keep moving while batteries recharge slowly overnight at lower grid demand.',
        sourceSection: 'Today’s Briefing · Story 01',
      },
      {
        id: 'e1-q2',
        prompt: 'According to Goodhart’s Law, what tends to happen when a single metric becomes a rigid target?',
        options: [
          'The measurement automatically becomes twice as accurate over time.',
          'Organizations stop recording qualitative feedback altogether.',
          'People optimize the number itself, often weakening the real underlying goal.',
          'Smaller towns adopt identical targets to major cities.',
        ],
        correctIndex: 2,
        explanation:
          'Goodhart’s Law warns that once a measure is treated as a strict target, behavior shifts toward boosting the score rather than delivering genuine value.',
        sourceSection: 'Learn Something New',
      },
      {
        id: 'e1-q3',
        prompt: 'What does the vocabulary word “perspicacious” best describe?',
        options: [
          'Speaking loudly in front of a large crowd.',
          'Showing sharp insight and clear discernment beneath the surface.',
          'Preferring older printed books over digital screens.',
          'Completing routine tasks as quickly as possible.',
        ],
        correctIndex: 1,
        explanation:
          'Derived from the Latin for “looking closely through,” perspicacious describes someone with keen judgment and ready insight.',
        sourceSection: 'Word of the Day',
      },
    ],
  },
  {
    id: 'edition-000',
    editionType: 'sample',
    issueNumber: '000',
    dayOfWeek: 'Sunday',
    dateLabel: 'December 27, 2026',
    isoDate: '2026-12-27',
    totalReadMinutes: 9,
    isCurrent: false,
    sampleLabel: 'Previous Sample Edition',
    themeNote: 'Archived fictional preview issue included to demonstrate reading history.',
    stories: [
      {
        id: 'e0-story-1',
        rank: 'lead',
        category: 'Water & Engineering',
        readingTimeMinutes: 3,
        headline: 'Island Municipalities Test Low-Energy Coastal Filtration Pavilions',
        summary:
          'In this fictional preview story, two small island councils commissioned compact concrete-and-glass filtration sheds designed to harvest morning sea mist alongside solar-assisted desalination. Built to resemble modest civic shelters rather than heavy industrial plants, the facilities run quietly beside public footpaths and supply backup drinking water for community centers.',
        whyItMatters:
          'Remote coastal towns often pay steep transport costs for bottled reserves during dry months. Decentralized, maintainable water systems trade massive single-day output for predictable local resilience.',
        byline: 'Fictional Sample Desk',
        imageUrl: '/src/assets/images/story_coastal_pavilion_1798451355465.jpg',
        imageAlt: 'Minimalist concrete and glass pavilion overlooking a calm coastal sea under pale overcast skies',
        figureCaption: 'Fig. 1 — Illustrative coastal research pavilion beside calm morning water.',
        accentMotif: 'coastal',
        source: {
          publication: 'Sample Infrastructure Digest (Placeholder)',
          referenceCode: 'SAMPLE-REF-000A',
          note: 'This article is fictional sample content created for the archive preview. No external news feed is connected.',
        },
      },
      {
        id: 'e0-story-2',
        rank: 'secondary',
        category: 'Public Health',
        readingTimeMinutes: 2,
        headline: 'Community Clinics Introduce Quiet Reading Rooms for Older Patients',
        summary:
          'A fictional regional network replaced wall-mounted waiting-room televisions in six outpatient clinics with soft daylight lamps, print periodicals, and low-noise seating zones. Early patient surveys noted lower frustration during unavoidable appointment delays.',
        whyItMatters:
          'Healthcare experience is shaped not only by diagnosis quality but by the calm and dignity of waiting spaces. Small environmental choices often cost far less than structural renovations.',
        byline: 'Fictional Sample Desk',
        imageAlt: 'Typographic editorial card representing quiet clinic reading rooms',
        accentMotif: 'health',
        source: {
          publication: 'Sample Care Journal (Placeholder)',
          referenceCode: 'SAMPLE-REF-000B',
          note: 'Fictional placeholder article stored locally for preview and testing.',
        },
      },
      {
        id: 'e0-story-3',
        rank: 'secondary',
        category: 'Civic Economics',
        readingTimeMinutes: 2,
        headline: 'Neighborhood Repair Cafés Partner With Public Tool Libraries',
        summary:
          'Illustrative municipal notes describe volunteer repair afternoons moving directly beside lending tool shelves, letting residents fix lamps, kettles, and bicycles with guidance instead of replacing them outright.',
        whyItMatters:
          'Repair knowledge fades quickly when products feel disposable. Linking shared tools with neighborly mentorship lowers household waste and keeps practical craft alive.',
        byline: 'Fictional Sample Desk',
        imageAlt: 'Typographic editorial card representing shared repair workshops',
        accentMotif: 'civic',
        source: {
          publication: 'Sample Neighborhood Chronicle (Placeholder)',
          referenceCode: 'SAMPLE-REF-000C',
          note: 'Fictional placeholder article stored locally for preview and testing.',
        },
      },
    ],
    learningTopic: {
      category: 'Decision Making',
      readingTimeMinutes: 2,
      title: 'Chesterton’s Fence: Understanding Before Removing',
      subtitle: 'A quiet rule of humility when reforming legacy habits, rules, or institutions.',
      explanation:
        'Popularized by essayist G.K. Chesterton, this principle offers simple counsel: if you encounter a fence stretched across a road and do not see why it was built, do not tear it down immediately. First learn the reason it was put there; only then can you judge whether the original danger still exists.',
      realWorldExample:
        'A new manager sees an old weekly sign-off step in a hospital workflow and considers removing it to save twenty minutes. Before acting, she discovers it was created after a rare medication labeling mix-up five years earlier. Understanding the fence lets her redesign a faster safeguard rather than removing protection blindly.',
      keyTakeaway:
        'Curiosity precedes smart reform. Respecting old constraints until you understand them prevents repeating mistakes that earlier people already paid to solve.',
    },
    wordOfTheDay: {
      word: 'Equanimity',
      pronunciation: '/ˌiː.kwəˈnɪm.ɪ.ti/',
      partOfSpeech: 'Noun',
      etymology: 'From Latin aequus ("even") and animus ("mind" or "spirit").',
      meaning: 'Mental calmness, composure, and evenness of temper—especially during difficult or uncertain situations.',
      exampleSentence:
        'She met the sudden change in travel plans with quiet equanimity, reorganizing the afternoon in minutes.',
    },
    didYouKnow: {
      title: 'Why Ship Speed Is Still Measured in Knots',
      fact: 'A nautical “knot” literally traces back to knotted ropes tossed overboard from wooden ships.',
      explanation:
        'Sailors tied knots at equal intervals along a coiled rope attached to a floating wooden log. As the ship moved forward, one crew member counted how many knots slipped through their hands while another timed a small sandglass—turning physical rope knots into a practical speedometer.',
    },
    quiz: [
      {
        id: 'e0-q1',
        prompt: 'What does Chesterton’s Fence advise before removing an unfamiliar rule or structure?',
        options: [
          'Replace it immediately with a newer digital workflow.',
          'Keep it untouched forever regardless of new evidence.',
          'First understand the original reason it was put in place.',
          'Ask only the newest member of the team for permission.',
        ],
        correctIndex: 2,
        explanation:
          'Chesterton’s Fence encourages humility: once you know why a safeguard exists, you can decide intelligently whether to preserve, update, or remove it.',
        sourceSection: 'Learn Something New',
      },
      {
        id: 'e0-q2',
        prompt: 'Which situation best illustrates “equanimity”?',
        options: [
          'Remaining calm and level-headed during an unexpected disruption.',
          'Calculating nautical miles quickly from a printed chart.',
          'Arguing forcefully until everyone agrees.',
          'Ignoring all upcoming deadlines for a week.',
        ],
        correctIndex: 0,
        explanation:
          'Equanimity comes from Latin roots meaning “even mind” and refers to composed steadiness under pressure.',
        sourceSection: 'Word of the Day',
      },
      {
        id: 'e0-q3',
        prompt: 'How did the maritime unit “knot” originate?',
        options: [
          'From the weight of iron anchor chains per meter.',
          'From knots spaced along a rope trailing behind a ship timed with a sandglass.',
          'From the number of sails folded tightly during a gale.',
          'From knotted harbor flags signaling wind direction.',
        ],
        correctIndex: 1,
        explanation:
          'Counting the number of evenly spaced knots passing overboard within a sandglass interval gave sailors a reliable measure of speed.',
        sourceSection: 'Did You Know?',
      },
    ],
  },
];
