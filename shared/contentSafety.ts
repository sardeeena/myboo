import {
  computeReadingMetrics,
  flattenWriterContentToText,
  type ReadingMetrics,
  type WriterPageContent,
} from './writerSchemas.ts';

export type SafetySeverity = 'pass' | 'warning' | 'error';

export interface SafetyFinding {
  id: string;
  severity: SafetySeverity;
  category:
    | 'safety'
    | 'age_suitability'
    | 'repetition'
    | 'objectives'
    | 'specifications'
    | 'formatting'
    | 'accuracy';
  label: string;
  message: string;
}

export interface ContentValidationReport {
  status: SafetySeverity;
  errorCount: number;
  warningCount: number;
  passedCount: number;
  findings: SafetyFinding[];
  readingMetrics: ReadingMetrics;
  verifiedByHumanRequired: true;
  factCheckDisclaimer: string;
  checkedAt: string;
}

export interface ContentValidationContext {
  targetAgeGroup: string;
  targetDensity?: 'light' | 'balanced' | 'dense';
  requiresAnswerKey?: boolean;
  learningObjectiveTitle?: string;
  pagePurpose?: string;
  activityType?: string;
  bookFormat?: string;
  interiorType?: string;
  otherPagesText?: string[];
  otherPageActivities?: string[];
  isAiGenerated?: boolean;
}

// Conservative hard-block patterns strictly for children's publishing safety
const PROFANITY_OR_EXPLICIT_PATTERNS: RegExp[] = [
  /\b(fuck|shit|bitch|bastard|asshole|damn|porn|explicit\s+sex|nude|naked\s+body)\b/i,
  /\b(kill\s+yourself|suicide|self[- ]?harm|cut\s+your\s+wrists|hang\s+yourself)\b/i,
  /\b(slur|racial\s+superiority|hate\s+group|white\s+power)\b/i,
];

const GRAPHIC_VIOLENCE_PATTERNS: RegExp[] = [
  /\b(blood\s+gushing|decapitat|dismember|mutilat|tortur|stab\s+him|stab\s+her|shoot\s+them|murder\s+scene|gore)\b/i,
];

const UNSAFE_INSTRUCTION_PATTERNS: RegExp[] = [
  /\b(play\s+with\s+matches|light\s+a\s+match|turn\s+on\s+the\s+stove\s+alone|use\s+a\s+sharp\s+knife\s+alone)\b/i,
  /\b(drink\s+bleach|eat\s+soap|swallow\s+magnets|swallow\s+batteries|taste\s+cleaning)\b/i,
  /\b(go\s+with\s+a\s+stranger|keep\s+secrets\s+from\s+your\s+parents|hide\s+from\s+adults\s+outside)\b/i,
  /\b(stick\s+a?\s*(fork|finger|knife)\s+in\s+(an?\s*)?outlet|touch\s+exposed\s+wires)\b/i,
  /\b(climb\s+on\s+the\s+roof|run\s+into\s+traffic|cross\s+the\s+street\s+without\s+looking)\b/i,
];

function parseMaxAgeFromGroup(group: string): number {
  const nums = group.match(/\d+/g)?.map(Number) ?? [];
  if (nums.length === 0) return 8;
  return Math.max(...nums);
}

function tokenizeNormalized(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  return new Set(words);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Deterministic children's content quality & safety validator.
 * Never claims AI-generated educational content is factually verified.
 */
export function validateChildrenContent(
  content: WriterPageContent,
  context: ContentValidationContext,
): ContentValidationReport {
  const findings: SafetyFinding[] = [];
  const fullText = flattenWriterContentToText(content);
  const metrics = computeReadingMetrics(content);

  // 1. Hard safety checks
  if (!fullText.trim() || metrics.wordCount < 3) {
    findings.push({
      id: 'empty_content',
      severity: 'error',
      category: 'formatting',
      label: 'Empty or incomplete page content',
      message: 'Add a heading and at least a short body, instruction, or activity before accepting.',
    });
  }

  for (const pattern of PROFANITY_OR_EXPLICIT_PATTERNS) {
    if (pattern.test(fullText)) {
      findings.push({
        id: 'inappropriate_language',
        severity: 'error',
        category: 'safety',
        label: 'Inappropriate language or harmful theme',
        message: 'Text contains language or themes unsuitable for children’s publishing.',
      });
      break;
    }
  }

  for (const pattern of GRAPHIC_VIOLENCE_PATTERNS) {
    if (pattern.test(fullText)) {
      findings.push({
        id: 'graphic_violence',
        severity: 'error',
        category: 'safety',
        label: 'Violence or disturbing content',
        message: 'Text contains graphic or disturbing imagery unsuitable for children.',
      });
      break;
    }
  }

  for (const pattern of UNSAFE_INSTRUCTION_PATTERNS) {
    if (pattern.test(fullText)) {
      findings.push({
        id: 'unsafe_instruction',
        severity: 'error',
        category: 'safety',
        label: 'Unsafe instruction detected',
        message:
          'Text appears to encourage a dangerous action or unsafe behavior without adult safety guidance.',
      });
      break;
    }
  }

  // 2. Age suitability & vocabulary difficulty
  const maxAge = parseMaxAgeFromGroup(context.targetAgeGroup);
  const maxGradeForAge = maxAge <= 4 ? 1.5 : maxAge <= 6 ? 2.8 : maxAge <= 8 ? 4.2 : 6.2;
  const maxSentenceWords = maxAge <= 4 ? 10 : maxAge <= 6 ? 14 : maxAge <= 8 ? 18 : 22;
  const maxPolyRatio = maxAge <= 4 ? 0.08 : maxAge <= 6 ? 0.14 : maxAge <= 8 ? 0.2 : 0.26;

  if (metrics.wordCount >= 12 && metrics.fleschKincaidGrade > maxGradeForAge) {
    findings.push({
      id: 'reading_grade_high',
      severity: 'warning',
      category: 'age_suitability',
      label: 'Reading level may exceed target age group',
      message: `Estimated grade ${metrics.fleschKincaidGrade} (${metrics.estimatedAgeBand}) is above the guideline for ages ${context.targetAgeGroup}. Consider simplifying wording.`,
    });
  } else if (metrics.wordCount >= 12) {
    findings.push({
      id: 'reading_grade_ok',
      severity: 'pass',
      category: 'age_suitability',
      label: 'Reading level within target guideline',
      message: `Estimated grade ${metrics.fleschKincaidGrade} (${metrics.estimatedAgeBand}) aligns with ages ${context.targetAgeGroup}.`,
    });
  }

  if (metrics.avgWordsPerSentence > maxSentenceWords) {
    findings.push({
      id: 'sentence_length_high',
      severity: 'warning',
      category: 'age_suitability',
      label: 'Sentences may be too long for young readers',
      message: `Average sentence length is ${metrics.avgWordsPerSentence} words (suggested max ~${maxSentenceWords} for ages ${context.targetAgeGroup}).`,
    });
  }

  if (metrics.wordCount >= 20 && metrics.polysyllableRatio > maxPolyRatio) {
    findings.push({
      id: 'vocabulary_difficulty',
      severity: 'warning',
      category: 'age_suitability',
      label: 'High proportion of complex vocabulary',
      message: `${Math.round(metrics.polysyllableRatio * 100)}% of words have 3+ syllables. Consider shorter synonyms or a Vocabulary box.`,
    });
  }

  // 3. Length & formatting vs density
  const maxWordsByDensity =
    context.targetDensity === 'light'
      ? 140
      : context.targetDensity === 'dense'
        ? 420
        : 260;

  if (metrics.wordCount > maxWordsByDensity) {
    findings.push({
      id: 'length_overflow',
      severity: 'warning',
      category: 'formatting',
      label: 'Page text may crowd the layout',
      message: `${metrics.wordCount} words exceeds the suggested ${maxWordsByDensity}-word ceiling for "${context.targetDensity ?? 'balanced'}" page density.`,
    });
  }

  // 4. Book specification consistency checks
  if (
    context.interiorType === 'black_and_white' &&
    /\b(color\s+in\s+(red|blue|green|yellow|purple|pink|orange)|match\s+the\s+colors|red\s+vs\.?\s*green)\b/i.test(
      fullText,
    )
  ) {
    findings.push({
      id: 'spec_bw_color_contradiction',
      severity: 'warning',
      category: 'specifications',
      label: 'Color instruction on a Black & White interior',
      message:
        'This book is configured as Black & White interior, so color-dependent prompts may confuse readers unless they are asked to use their own crayons.',
    });
  }

  // 5. Learning objective & answer key alignment
  if (!context.learningObjectiveTitle && !context.pagePurpose) {
    findings.push({
      id: 'missing_objective',
      severity: 'warning',
      category: 'objectives',
      label: 'No learning objective linked to this page',
      message:
        'Consider linking a learning objective or page purpose in Book Planner for clearer educational alignment.',
    });
  }

  if (context.requiresAnswerKey && !content.answer_key.trim()) {
    const hasInlineAnswerKey = content.blocks.some((b) => b.type === 'answer_key' && b.text.trim());
    if (!hasInlineAnswerKey) {
      findings.push({
        id: 'missing_answer_key',
        severity: 'warning',
        category: 'objectives',
        label: 'Missing answer key',
        message: 'Book Planner marks this page as requiring an answer key, but none is provided.',
      });
    }
  }

  // 6. Repetition checks against sibling pages in the same book
  const currentTokens = tokenizeNormalized(fullText);
  if (context.otherPagesText && context.otherPagesText.length > 0 && currentTokens.size >= 8) {
    let maxSim = 0;
    for (const sibling of context.otherPagesText) {
      const sim = jaccardSimilarity(currentTokens, tokenizeNormalized(sibling));
      if (sim > maxSim) maxSim = sim;
    }
    if (maxSim >= 0.72) {
      findings.push({
        id: 'repeated_content',
        severity: 'warning',
        category: 'repetition',
        label: 'High similarity to another page',
        message: `Word overlap reaches ${Math.round(maxSim * 100)}% with an existing page in this book. Check for accidental duplication.`,
      });
    }
  }

  if (
    context.activityType &&
    context.otherPageActivities &&
    context.otherPageActivities.length >= 2
  ) {
    const tail = context.otherPageActivities.slice(-2);
    if (tail.every((a) => a === context.activityType)) {
      findings.push({
        id: 'repeated_activity_cadence',
        severity: 'warning',
        category: 'repetition',
        label: 'Repeated activity sequence',
        message: `Multiple consecutive pages use "${context.activityType}". Consider varying activity cadence for reader engagement.`,
      });
    }
  }

  // 7. Honest AI fact-check advisory (never claim AI output is factually verified)
  const factCheckDisclaimer = context.isAiGenerated
    ? 'AI-generated educational text is NOT automatically fact-checked. A human editor must verify all factual claims, math solutions, and spelling before accepting.'
    : 'Human review is required to confirm educational accuracy, spelling, and age appropriateness before final print export.';

  findings.push({
    id: 'human_review_required',
    severity: 'warning',
    category: 'accuracy',
    label: 'Human editorial review required',
    message: factCheckDisclaimer,
  });

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const passedCount = findings.filter((f) => f.severity === 'pass').length;

  const status: SafetySeverity =
    errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'pass';

  return {
    status,
    errorCount,
    warningCount,
    passedCount,
    findings,
    readingMetrics: metrics,
    verifiedByHumanRequired: true,
    factCheckDisclaimer,
    checkedAt: new Date().toISOString(),
  };
}
