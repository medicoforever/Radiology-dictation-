import { GLOBAL_FORMATTING_TRAITS } from './globalFormattingTraits';
import { LEXICON_IMPRESSION_TRAITS } from './lexiconAndImpressionTraits';
import { MODALITY_GRADING_TRAITS } from './modalityAndGradingTraits';
import type { StyleTraitSpec } from './types';

export {
  STYLE_TRAIT_CATEGORY_LABELS,
  type StyleStatSummary,
  type StyleTraitCategory,
  type StyleTraitSpec,
  type StyleVectorEntry,
} from './types';
export { GLOBAL_FORMATTING_TRAITS } from './globalFormattingTraits';
export { LEXICON_IMPRESSION_TRAITS } from './lexiconAndImpressionTraits';
export { MODALITY_GRADING_TRAITS } from './modalityAndGradingTraits';

export const ALL_STYLE_TRAITS: StyleTraitSpec[] = [
  ...GLOBAL_FORMATTING_TRAITS,
  ...LEXICON_IMPRESSION_TRAITS,
  ...MODALITY_GRADING_TRAITS,
];

let cachedTraitMap: Map<string, StyleTraitSpec> | null = null;
const compiledPatternCache = new Map<string, RegExp | null>();

function getCompiledPattern(pattern: string): RegExp | null {
  if (compiledPatternCache.has(pattern)) {
    return compiledPatternCache.get(pattern)!;
  }
  try {
    const compiled = new RegExp(pattern, 'i');
    compiledPatternCache.set(pattern, compiled);
    return compiled;
  } catch {
    compiledPatternCache.set(pattern, null);
    return null;
  }
}

export function getStyleTraitMap(): Map<string, StyleTraitSpec> {
  if (!cachedTraitMap) {
    cachedTraitMap = new Map<string, StyleTraitSpec>();
    for (const trait of ALL_STYLE_TRAITS) {
      cachedTraitMap.set(trait.id, trait);
    }
  }
  return cachedTraitMap;
}

/**
 * Selects only the taxonomy traits relevant to a given report batch text.
 * Traits without `applicabilityPattern` are global and always included.
 * Compiled RegExps are cached for repeated batch evaluations.
 */
export function selectApplicableStyleTraits(batchText: string): StyleTraitSpec[] {
  const haystack = batchText || '';
  const selected: StyleTraitSpec[] = [];
  for (const trait of ALL_STYLE_TRAITS) {
    if (!trait.applicabilityPattern) {
      selected.push(trait);
      continue;
    }
    const re = getCompiledPattern(trait.applicabilityPattern);
    if (re && re.test(haystack)) {
      selected.push(trait);
    }
  }
  return selected;
}

/**
 * Builds the exact Gemini Decisions API `questions` payload for a subset of traits,
 * strictly passing only `{ type, instructions, criteria }` and stripping local metadata.
 */
export function buildDecisionQuestionsForTraits(traits: StyleTraitSpec[]): Record<string, any> {
  const questions: Record<string, any> = {};
  for (const trait of traits) {
    const q = trait.question;
    if (q.type === 'noul') {
      questions[trait.id] = {
        type: 'noul',
        instructions: q.instructions,
        criteria: {
          true_description: q.criteria.true_description,
          false_description: q.criteria.false_description,
        },
      };
    } else if (q.type === 'choice') {
      questions[trait.id] = {
        type: 'choice',
        instructions: q.instructions,
        criteria: { ...q.criteria },
      };
    } else {
      questions[trait.id] = {
        type: 'score',
        instructions: q.instructions,
        criteria: [...q.criteria],
      };
    }
  }
  return questions;
}
