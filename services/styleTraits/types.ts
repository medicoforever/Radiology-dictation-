export type StyleTraitCategory =
  | 'spelling_language'
  | 'typography_structure'
  | 'measurements_units'
  | 'lexicon_hedging'
  | 'negatives_normal_phrasing'
  | 'impression_recommendations'
  | 'grading_classifications'
  | 'modality_specific';

export const STYLE_TRAIT_CATEGORY_LABELS: Record<StyleTraitCategory, string> = {
  spelling_language: 'Spelling & Language Variant',
  typography_structure: 'Casing, Typography & Report Structure',
  measurements_units: 'Measurements, Units & Quantitative Notation',
  lexicon_hedging: 'Diagnostic Lexicon, Certainty & Hedging',
  negatives_normal_phrasing: 'Normal Phrasing & Pertinent Negatives',
  impression_recommendations: 'Impression, Recommendations & Closing Habits',
  grading_classifications: 'Standardized Grading & Classification Systems',
  modality_specific: 'Modality-Specific Micro-Habits',
};

export interface StyleTraitSpec {
  id: string;
  category: StyleTraitCategory;
  label: string;
  /** Optional lowercase regex source string; when set, trait only aggregates on batches matching this cue (prevents sparse-modality noise). */
  applicabilityPattern?: string;
  /** Exact Gemini Decisions API question (`noul`, `choice`, or `score`). Keep tight (~30-55 tokens/trait). */
  question:
    | {
        type: 'noul';
        instructions: string;
        criteria: { true_description: string; false_description: string };
      }
    | {
        type: 'choice';
        instructions: string;
        criteria: Record<string, string>;
      }
    | {
        type: 'score';
        instructions: string;
        criteria: string[];
      };
  /** Promotion thresholds & imperative Custom Instruction rule templates (no fluff, directly actionable by a transcription AI). */
  yesThreshold?: number; // default 0.78 for noul
  noThreshold?: number; // default 0.22 for noul
  choiceThreshold?: number; // default 0.62 for choice
  yesRule?: string;
  noRule?: string;
  choiceRules?: Record<string, string>;
  scoreRules?: string[]; // ordered matching score criteria
}

export interface StyleVectorEntry {
  id: string;
  category: StyleTraitCategory;
  label: string;
  type: 'noul' | 'choice' | 'score';
  batchesEvaluated: number;
  /** Averaged probability for `noul` traits (0..1) across batches where evaluated. */
  noul?: number;
  /** Winning key for `choice` traits across batches where evaluated. */
  choice?: string;
  /** Averaged probability of winning key for `choice` traits. */
  choiceProb?: number;
  /** Averaged probability distribution for `choice` traits. */
  probabilities?: Record<string, number>;
  /** Averaged numeric score for `score` traits across batches where evaluated. */
  score?: number;
  /** True only when the trait crossed its promotion threshold and emitted an imperative rule. */
  promoted: boolean;
  promotedRule?: string;
}

export interface StyleStatSummary {
  batchesAnalyzed: number;
  traits: Record<string, string>;
  lines: string[];
  rawVector: Record<string, StyleVectorEntry>;
  evaluatedTraitCount: number;
  totalTaxonomyTraits: number;
  promotedRuleCount: number;
  promotedRulesByCategory: Partial<Record<StyleTraitCategory, string[]>>;
}
