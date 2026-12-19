import type { StyleTraitSpec } from './types';

/**
 * Style-vector traits for diagnostic certainty & hedging lexicon, voice/syntax,
 * lesion descriptor ordering & pathologic vocabulary, pertinent negatives &
 * normal phrasing, and impression/recommendation/closing habits.
 *
 * Designed for Gemini Decisions API (`noul`, `choice`, `score`) with concise
 * criteria for Free-Tier TPM efficiency and zero hospital-name branding.
 *
 * Grounded in:
 * - Diagnostic certainty scales (Panicek & Hricak; Shinagare et al. / Brigham & Women's)
 * - ACR Practice Parameter for Communication of Diagnostic Imaging Findings
 * - ACR Actionable Reporting Work Group & TJC NPSG closed-loop read-back standards
 * - Fleischner Society / ACR Incidental Findings conditional vs. firm phrasing
 * - Radiology reporting prose guidelines (Wallis & McCoubrie; Hartung et al., RadioGraphics 2020; RCR)
 * - Computational stylometry / NLP radiologist stylistic fingerprint literature
 */
export const LEXICON_IMPRESSION_TRAITS: StyleTraitSpec[] = [
  // =========================================================================
  // 1A. CERTAINTY, HEDGING & DIAGNOSTIC CONFIDENCE LEXICON (14 traits)
  // =========================================================================
  {
    id: 'primary_high_certainty_phrase',
    category: 'lexicon_hedging',
    label: 'High-Certainty Diagnosis Phrase',
    question: {
      type: 'choice',
      instructions:
        'Which phrase most often expresses high diagnostic confidence or an established imaging match?',
      criteria: {
        consistent_with: 'Prefers "consistent with".',
        compatible_with: 'Prefers "compatible with".',
        diagnostic_of: 'Prefers "diagnostic of" or "pathognomonic of".',
        characteristic_of: 'Prefers "characteristic of" or "classic for".',
        direct_assertion: 'States the diagnosis directly without a certainty lead-in.',
        mixed: 'No dominant high-certainty phrase.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      consistent_with: 'Use "consistent with" for high-confidence or established diagnoses matching classic appearance.',
      compatible_with: 'Use "compatible with" for high-confidence diagnoses fitting the clinical picture.',
      diagnostic_of: 'Use "diagnostic of" for definitive imaging findings.',
      characteristic_of: 'Use "characteristic of" for classic, high-confidence imaging appearances.',
      direct_assertion: 'State definitive diagnoses directly without hedging lead-ins like "consistent with".',
    },
  },
  {
    id: 'primary_probable_phrase',
    category: 'lexicon_hedging',
    label: 'Probable Diagnosis Phrase',
    question: {
      type: 'choice',
      instructions:
        'Which phrase most often conveys a probable (roughly 75-90% confidence) diagnosis?',
      criteria: {
        likely: 'Prefers "likely" or "most likely" / "probably".',
        suggestive_of: 'Prefers "suggestive of" or "strongly suggestive of".',
        features_favor: 'Prefers "features favor" / "features favour" / "favors".',
        in_keeping_with: 'Prefers "in keeping with".',
        suspicion_frame: 'Prefers "probable" or "likely representing".',
        mixed: 'No dominant probable-certainty phrase.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      likely: 'Use "likely" / "most likely" to convey probable diagnoses.',
      suggestive_of: 'Use "suggestive of" to convey probable diagnoses.',
      features_favor: 'Use "features favor" (matching your spelling convention) when leaning toward a diagnosis.',
      in_keeping_with: 'Use "in keeping with" for findings matching a probable diagnosis.',
      suspicion_frame: 'Use "probable" or "likely representing" for probable diagnoses.',
    },
  },
  {
    id: 'primary_intermediate_phrase',
    category: 'lexicon_hedging',
    label: 'Intermediate Uncertainty Phrase',
    question: {
      type: 'choice',
      instructions:
        'Which neutral phrase most often expresses intermediate diagnostic uncertainty (roughly 25-75%)?',
      criteria: {
        may_represent: 'Prefers "may represent" or "might represent".',
        could_represent: 'Prefers "could represent" or "could reflect".',
        possible: 'Prefers "possible" or "possibly".',
        indeterminate: 'Prefers "indeterminate" or "equivocal".',
        question_of: 'Prefers "question of", "query", or "?".',
        mixed: 'No dominant intermediate-uncertainty phrase.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      may_represent: 'Use "may represent" for intermediate-probability findings.',
      could_represent: 'Use "could represent" or "could reflect" for indeterminate interpretations.',
      possible: 'Use "possible" or "possibly" for uncertain diagnoses.',
      indeterminate: 'Use "indeterminate" or "equivocal" for ambiguous findings rather than speculative guesses.',
      question_of: 'Use "question of" or "query" only when flagging genuinely uncertain findings.',
    },
  },
  {
    id: 'hedging_intensity_score',
    category: 'lexicon_hedging',
    label: 'Diagnostic Hedging Intensity',
    question: {
      type: 'score',
      instructions:
        'Rate how heavily diagnostic interpretations rely on epistemic hedging qualifiers overall.',
      criteria: [
        '0 - Direct, decisive diagnostic phrasing with minimal hedging.',
        '1 - Selective hedging reserved only for genuinely ambiguous findings.',
        '2 - Moderate hedging across most interpretive statements.',
        '3 - Heavily hedged defensive wording throughout findings and impression.',
      ],
    },
    scoreRules: [
      'Write direct, decisive diagnostic statements; hedge only when findings are truly indeterminate.',
      'Use calibrated hedging selectively for genuinely ambiguous findings while keeping clear pathology definitive.',
      'Apply moderate, measured certainty qualifiers across most interpretive statements.',
      'Preserve cautious, qualified epistemic phrasing when stating interpretations where uncertainty exists.',
    ],
  },
  {
    id: 'uses_cannot_exclude_phrasing',
    category: 'lexicon_hedging',
    label: 'Uses "Cannot Exclude" Hedging',
    question: {
      type: 'noul',
      instructions:
        'Do reports routinely use defensive negative hedges such as "cannot be excluded", "cannot exclude", or "cannot rule out"?',
      criteria: {
        true_description: 'Frequently includes "cannot exclude" / "cannot be excluded" / "cannot rule out" clauses.',
        false_description: 'Rarely or never uses "cannot exclude" defensive hedging.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Use "cannot be excluded" / "cannot rule out" when explicitly noting residual diagnostic uncertainty.',
    noRule: 'Avoid defensive "cannot be excluded" / "cannot rule out" hedges; state probability or limitations directly.',
  },
  {
    id: 'double_hedging_habit',
    category: 'lexicon_hedging',
    label: 'Stacked / Double Hedging',
    question: {
      type: 'noul',
      instructions:
        'Do interpretations stack two or more hedges in one clause (e.g., "may possibly represent", "likely suggestive of", "appears to possibly be")?',
      criteria: {
        true_description: 'Frequently stacks multiple certainty/hedging modifiers in the same clause.',
        false_description: 'Uses at most one calibrated certainty modifier per diagnostic clause.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Retain cautious stacked qualifiers only if dictated verbatim.',
    noRule: 'Use at most one certainty modifier per clause; avoid double hedging like "may possibly" or "likely suggestive of".',
  },
  {
    id: 'consistent_with_speculative_use',
    category: 'lexicon_hedging',
    label: 'Consistent-With Restricted vs Speculative',
    applicabilityPattern: 'consistent with|compatible with',
    question: {
      type: 'noul',
      instructions:
        'When "consistent with" or "compatible with" appears, is it restricted to established/known diagnoses rather than unconfirmed new findings?',
      criteria: {
        true_description: 'Used primarily for known history, prior diagnosis, or classic pathognomonic matches.',
        false_description: 'Used broadly for unconfirmed or speculative new findings instead of "likely"/"may represent".',
      },
    },
    yesThreshold: 0.75,
    noThreshold: 0.25,
    yesRule: 'Reserve "consistent with" / "compatible with" for established history or classic diagnostic matches.',
    noRule: 'Follow the dictated use of "consistent with" / "compatible with" for strongly matching findings.',
  },
  {
    id: 'uses_suspicious_for_malignancy',
    category: 'lexicon_hedging',
    label: 'Uses "Suspicious For" Risk Phrasing',
    applicabilityPattern: 'suspicious|concerning|worrisome|malignan|neoplasm|carcinoma|tumor|tumour|mass|biops',
    question: {
      type: 'noul',
      instructions:
        'When describing potentially malignant lesions, do reports use loaded risk terms like "suspicious for", "concerning for", or "worrisome for"?',
      criteria: {
        true_description: 'Routinely uses "suspicious for", "concerning for", or "worrisome for".',
        false_description: 'Uses neutral likelihood terms or categorical risk scores instead.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Use "suspicious for" / "concerning for" when conveying concerning neoplastic risk.',
    noRule: 'Prefer neutral likelihood terms or risk categories over "suspicious for" / "worrisome for".',
  },
  {
    id: 'uses_degree_modifiers_with_certainty',
    category: 'lexicon_hedging',
    label: 'Degree Adverbs on Certainty Terms',
    question: {
      type: 'noul',
      instructions:
        'Do reports intensify or soften certainty terms with degree adverbs (e.g., "highly suggestive", "strongly favors", "mildly suspicious", "very likely")?',
      criteria: {
        true_description: 'Regularly pairs certainty terms with adverbs such as "highly", "strongly", or "very".',
        false_description: 'Uses bare certainty terms without degree adverbs.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Pair certainty phrases with calibrated degree adverbs (e.g., "highly suggestive", "most likely") when appropriate.',
    noRule: 'Use plain certainty phrases without extra intensifiers like "highly" or "strongly".',
  },
  {
    id: 'uses_explicit_certainty_scale',
    category: 'lexicon_hedging',
    label: 'Explicit Probability / Certainty Scale',
    question: {
      type: 'noul',
      instructions:
        'Do reports attach numerical percentages or a standardized certainty-scale legend defining terms like "likely (75-90%)"?',
      criteria: {
        true_description: 'Includes explicit probability percentages or a defined certainty-scale reference.',
        false_description: 'Uses qualitative certainty wording without percentages or scale legends.',
      },
    },
    yesThreshold: 0.78,
    noThreshold: 0.22,
    yesRule: 'Preserve explicit probability percentages or standardized certainty-scale labels when used.',
    noRule: 'Use qualitative certainty wording without adding unstated percentage ranges.',
  },
  {
    id: 'low_likelihood_phrasing',
    category: 'lexicon_hedging',
    label: 'Low-Likelihood Alternative Phrasing',
    applicabilityPattern: 'unlikely|less likely|remote|rare|improbable|differential|possibilit|alternativ',
    question: {
      type: 'choice',
      instructions:
        'Which phrase most often labels low-probability differential alternatives?',
      criteria: {
        unlikely: 'Prefers "unlikely" or "very unlikely".',
        less_likely: 'Prefers "less likely".',
        remote_possibility: 'Prefers "remote possibility" or "rarely".',
        mixed: 'No dominant low-likelihood phrasing.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      unlikely: 'Use "unlikely" / "very unlikely" for low-probability alternatives.',
      less_likely: 'Use "less likely" to rank secondary differential possibilities.',
      remote_possibility: 'Use "remote possibility" for rare lower-tier differentials.',
    },
  },
  {
    id: 'differential_intro_phrase',
    category: 'lexicon_hedging',
    label: 'Differential Diagnosis Lead-In',
    applicabilityPattern: 'differential|possibilit|\\bdd\\b|d/d|consider\\b|versus|\\bvs\\.?\\b|alternatively',
    question: {
      type: 'choice',
      instructions:
        'Which lead-in introduces differential diagnosis lists?',
      criteria: {
        differential_includes: 'Prefers "Differential diagnosis includes" / "Differential includes".',
        possibilities_include: 'Prefers "Possibilities include" / "Consider possibility of".',
        dd_abbreviation: 'Prefers abbreviated "DD:" / "D/D:".',
        versus_inline: 'Prefers inline "vs." / "versus" between diagnoses.',
        consider_verb: 'Prefers "Consider [diagnosis]".',
        mixed: 'No dominant differential lead-in.',
      },
    },
    choiceThreshold: 0.55,
    choiceRules: {
      differential_includes: 'Introduce differentials with "Differential diagnosis includes" or "Differential includes".',
      possibilities_include: 'Introduce differentials with "Possibilities include".',
      dd_abbreviation: 'Introduce differentials with "DD:" / "D/D:".',
      versus_inline: 'Express two-item differentials inline with "vs." / "versus".',
      consider_verb: 'Introduce differential options with "Consider ...".',
    },
  },
  {
    id: 'etiology_attribution_style',
    category: 'lexicon_hedging',
    label: 'Etiology Attribution Connector',
    applicabilityPattern: 'secondary to|due to|attributable to|sequel|related to|consequent|caused by|setting of',
    question: {
      type: 'choice',
      instructions:
        'Which connector most often links an imaging finding to its presumed underlying cause?',
      criteria: {
        secondary_to: 'Prefers "secondary to".',
        due_to: 'Prefers "due to" or "caused by".',
        attributable_to: 'Prefers "attributable to" or "related to".',
        sequelae_of: 'Prefers "sequelae of" or "in the setting of".',
        mixed: 'No dominant causal connector.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      secondary_to: 'Link findings to their cause using "secondary to".',
      due_to: 'Link findings to their cause using "due to".',
      attributable_to: 'Link findings to their cause using "attributable to" or "related to".',
      sequelae_of: 'Use "sequelae of" or "in the setting of" when linking chronic changes to prior disease.',
    },
  },
  {
    id: 'uses_non_specific_label',
    category: 'lexicon_hedging',
    label: 'Uses "Nonspecific" Descriptor',
    question: {
      type: 'noul',
      instructions:
        'Do reports routinely label ambiguous minor findings as "nonspecific" or "non-specific" (e.g., "nonspecific white matter foci")?',
      criteria: {
        true_description: 'Regularly uses "nonspecific" / "non-specific" for indeterminate minor findings.',
        false_description: 'Avoids "nonspecific" and either describes morphology neutrally or offers a focused differential.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Use "nonspecific" for genuinely non-diagnostic minor findings when dictated.',
    noRule: 'Avoid vague "nonspecific" labels; describe objective morphology or give a concise differential.',
  },

  // =========================================================================
  // 1B. VOICE, PERSPECTIVE, SYNTAX & CLINICAL TONE (7 traits)
  // =========================================================================
  {
    id: 'grammatical_voice',
    category: 'lexicon_hedging',
    label: 'Dominant Grammatical Voice',
    question: {
      type: 'choice',
      instructions:
        'Which grammatical construction dominates descriptive sentences in the Findings section?',
      criteria: {
        passive: 'Passive voice ("A nodule is seen in the right upper lobe").',
        active_scan_subject: 'Active voice with scan/structure subject ("CT shows a nodule", "Liver measures 14 cm").',
        existential_there_is: 'Existential phrasing ("There is a 5 mm calculus...").',
        verbless_telegraphic: 'Verbless fragments ("Right upper lobe nodule, 5 mm").',
        mixed: 'Balanced mix of sentence constructions.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      passive: 'Write Findings predominantly in passive voice (e.g., "A lesion is seen...").',
      active_scan_subject: 'Use active voice with the study or organ as subject (e.g., "Liver measures...", "Study shows...").',
      existential_there_is: 'Use existential "There is..." / "There are..." phrasing to introduce findings.',
      verbless_telegraphic: 'Use concise verbless telegraphic phrases rather than full passive sentences.',
    },
  },
  {
    id: 'author_person_perspective',
    category: 'lexicon_hedging',
    label: 'Radiologist Pronoun Perspective',
    question: {
      type: 'choice',
      instructions:
        'What grammatical person perspective do reports use regarding the reporting radiologist?',
      criteria: {
        third_person_impersonal: 'Strictly impersonal third-person (no "I", "we", "our").',
        first_person_singular: 'Uses first-person singular ("I see", "I recommend", "in my opinion").',
        first_person_plural: 'Uses first-person plural ("we note", "our findings").',
        mixed: 'Mixes personal pronouns with impersonal phrasing.',
      },
    },
    choiceThreshold: 0.65,
    choiceRules: {
      third_person_impersonal: 'Keep reports strictly impersonal third-person; never insert "I", "we", or "my".',
      first_person_singular: 'Use first-person singular ("I recommend") where appropriate.',
      first_person_plural: 'Use first-person plural ("we note") where appropriate.',
    },
  },
  {
    id: 'telegraphic_vs_prose_style',
    category: 'lexicon_hedging',
    label: 'Telegraphic vs Full-Sentence Syntax',
    question: {
      type: 'score',
      instructions:
        'Rate grammatical sentence completeness independent of report length.',
      criteria: [
        '0 - Pure telegraphic fragments lacking finite verbs and articles.',
        '1 - Concise shorthand clauses with frequent verb or article ellipsis.',
        '2 - Standard complete subject-verb clinical sentences.',
        '3 - Formal flowing narrative prose with subordinate clauses.',
      ],
    },
    scoreRules: [
      'Format findings as ultra-crisp telegraphic fragments without filler verbs or articles.',
      'Use compact clinical clauses allowing light article/verb ellipsis where unambiguous.',
      'Write grammatically complete, concise clinical sentences.',
      'Write polished, full narrative prose sentences with smooth connective phrasing.',
    ],
  },
  {
    id: 'article_omission_habit',
    category: 'lexicon_hedging',
    label: 'Leading Article Omission',
    question: {
      type: 'noul',
      instructions:
        'Do descriptive clauses routinely omit leading articles ("a", "an", "the"), e.g., "Mild hepatomegaly noted" instead of "A mild hepatomegaly is noted"?',
      criteria: {
        true_description: 'Frequently omits leading articles in finding statements.',
        false_description: 'Consistently retains standard English articles ("a", "an", "the").',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Omit unnecessary leading articles ("a", "an", "the") at the start of compact finding lines.',
    noRule: 'Retain standard English articles ("a", "an", "the") for grammatical completeness.',
  },
  {
    id: 'recommendation_verb_form',
    category: 'lexicon_hedging',
    label: 'Recommendation Verb Style',
    applicabilityPattern: 'recommend|advis|suggest|should be|useful|helpful|warranted|indicated|follow[\\s-]?up|evaluat',
    question: {
      type: 'choice',
      instructions:
        'Which verb/modal form dominates diagnostic or follow-up recommendation statements?',
      criteria: {
        direct_recommend: 'Active/direct "Recommend..." or "...is recommended".',
        advised_passive: 'Passive "...is advised" or "...advised".',
        suggested_passive: 'Passive "...is suggested" or "...suggested".',
        would_be_useful: 'Softened "...would be useful / helpful" or "...should be considered".',
        mixed: 'No dominant recommendation verb form.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      direct_recommend: 'Phrase recommendations using "Recommend..." or "...is recommended".',
      advised_passive: 'Phrase recommendations using "...is advised" / "...advised".',
      suggested_passive: 'Phrase recommendations using "...is suggested" / "...suggested".',
      would_be_useful: 'Phrase optional suggestions using "...would be useful" or "...may be considered".',
    },
  },
  {
    id: 'uses_courtesy_modifiers',
    category: 'lexicon_hedging',
    label: 'Polite Courtesy Modifiers',
    applicabilityPattern: 'kindly|please|correlat|advis|recommend|suggest|follow[\\s-]?up',
    question: {
      type: 'noul',
      instructions:
        'Do recommendation or correlation lines use polite courtesy words like "kindly" or "please"?',
      criteria: {
        true_description: 'Regularly includes "kindly" or "please" (e.g., "Kindly correlate clinically").',
        false_description: 'Uses neutral declarative phrasing without "kindly" or "please".',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Use polite phrasing ("kindly" / "please") in closing requests when dictated.',
    noRule: 'Keep recommendations neutral without courtesy words like "kindly" or "please".',
  },
  {
    id: 'uses_latin_clinical_shorthand',
    category: 'lexicon_hedging',
    label: 'Latin & Classical Inline Terms',
    question: {
      type: 'noul',
      instructions:
        'Do reports routinely retain classical/Latin phrasing inline (e.g., "status post", "in situ", "per se", "viz.", "versus", "in toto")?',
      criteria: {
        true_description: 'Frequently uses Latin/classical phrases or abbreviations inside prose.',
        false_description: 'Prefers plain modern English equivalents ("after", "in place", "namely").',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Preserve standard classical/Latin medical phrases (e.g., "status post", "in situ", "versus") inline.',
    noRule: 'Prefer plain modern English equivalents over classical Latin fillers like "viz." or "per se".',
  },

  // =========================================================================
  // 1C. LESION DESCRIPTOR ORDER & PATHOLOGIC VOCABULARY (15 traits)
  // =========================================================================
  {
    id: 'lesion_descriptor_order',
    category: 'lexicon_hedging',
    label: 'Lesion Descriptor Sequencing',
    applicabilityPattern: 'lesion|mass|nodule|cyst|calcul|stone|hematoma|haematoma|abscess|collection|focus|polyp|ulcer|hemorrhag|haemorrhag|infarct',
    question: {
      type: 'choice',
      instructions:
        'Which attribute comes first when describing a focal lesion or abnormality?',
      criteria: {
        size_first: 'Size leads ("A 1.5 cm hypodense lesion in segment VII...").',
        location_first: 'Anatomical location leads ("In segment VII, there is a 1.5 cm lesion...").',
        morphology_first: 'Signal/density/margin leads ("A well-defined hypodense 1.5 cm lesion...").',
        lesion_type_first: 'Entity noun leads ("Cyst in left kidney measuring 1.5 cm...").',
        mixed: 'No consistent leading attribute.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      size_first: 'Lead focal lesion descriptions with size first, then morphology/density, entity, and location.',
      location_first: 'Lead focal lesion descriptions with anatomical location first, then size, morphology, and entity.',
      morphology_first: 'Lead focal lesion descriptions with margin/density/signal morphology before size and location.',
      lesion_type_first: 'Lead focal lesion descriptions with the lesion noun first, followed by location and measurements.',
    },
  },
  {
    id: 'sharp_margin_lexicon',
    category: 'lexicon_hedging',
    label: 'Well-Defined Margin Vocabulary',
    applicabilityPattern: 'well[\\s-]defined|well[\\s-]circumscribed|sharply marginat|smoothly marginat|distinct margin|regular margin',
    question: {
      type: 'choice',
      instructions:
        'Which descriptor is preferred for crisp, distinct lesion borders?',
      criteria: {
        well_defined: 'Prefers "well-defined" / "well defined".',
        well_circumscribed: 'Prefers "well-circumscribed" / "circumscribed".',
        sharply_marginated: 'Prefers "sharply marginated" / "sharp margins".',
        smoothly_marginated: 'Prefers "smoothly marginated" / "smooth margins".',
        mixed: 'No dominant sharp-margin term.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      well_defined: 'Describe distinct lesion borders as "well-defined".',
      well_circumscribed: 'Describe distinct lesion borders as "well-circumscribed".',
      sharply_marginated: 'Describe distinct lesion borders as "sharply marginated".',
      smoothly_marginated: 'Describe distinct lesion borders as "smoothly marginated".',
    },
  },
  {
    id: 'ill_defined_margin_lexicon',
    category: 'lexicon_hedging',
    label: 'Indistinct Margin Vocabulary',
    applicabilityPattern: 'ill[\\s-]defined|poorly defined|poorly circumscribed|indistinct|blurred margin|obscured margin|irregular margin',
    question: {
      type: 'choice',
      instructions:
        'Which descriptor is preferred for indistinct or blurred lesion borders?',
      criteria: {
        ill_defined: 'Prefers "ill-defined" / "ill defined".',
        poorly_defined: 'Prefers "poorly defined" / "poorly circumscribed".',
        indistinct: 'Prefers "indistinct" / "blurred".',
        irregular_infiltrative: 'Prefers "irregular" or "infiltrative margins".',
        mixed: 'No dominant indistinct-margin term.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      ill_defined: 'Describe blurred lesion borders as "ill-defined".',
      poorly_defined: 'Describe blurred lesion borders as "poorly defined".',
      indistinct: 'Describe blurred lesion borders as "indistinct".',
      irregular_infiltrative: 'Describe non-circumscribed borders as "irregular" or "infiltrative".',
    },
  },
  {
    id: 'severity_grading_scale',
    category: 'lexicon_hedging',
    label: 'Qualitative Severity Triad',
    question: {
      type: 'choice',
      instructions:
        'Which qualitative severity adjective scale dominates non-numeric grading?',
      criteria: {
        mild_moderate_severe: 'Uses "mild / moderate / severe".',
        minimal_small_large: 'Uses "minimal / small / moderate / large".',
        slight_marked_gross: 'Uses "slight / moderate / marked / gross".',
        subtle_frank_extensive: 'Uses "subtle / prominent / extensive".',
        mixed: 'Mixes multiple qualitative scales evenly.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      mild_moderate_severe: 'Standardize qualitative severity modifiers to "mild / moderate / severe".',
      minimal_small_large: 'Use volume-oriented modifiers "minimal / small / moderate / large" where appropriate.',
      slight_marked_gross: 'Use traditional "slight / marked / gross" severity modifiers when dictated.',
      subtle_frank_extensive: 'Use "subtle / prominent / extensive" severity modifiers when appropriate.',
    },
  },
  {
    id: 'trace_fluid_lexicon',
    category: 'lexicon_hedging',
    label: 'Very Small Free Fluid Descriptor',
    applicabilityPattern: 'free fluid|effusion|ascit|collection|fluid in|pericardial fluid|pleural fluid',
    question: {
      type: 'choice',
      instructions:
        'Which adjective most often describes a tiny physiologic or borderline amount of free fluid or effusion?',
      criteria: {
        minimal: 'Prefers "minimal" (e.g., "minimal free fluid").',
        trace: 'Prefers "trace" (e.g., "trace free fluid").',
        scant: 'Prefers "scant" / "scanty" / "sliver".',
        small: 'Prefers "small" / "mild".',
        mixed: 'No dominant tiny-fluid term.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      minimal: 'Use "minimal" for tiny amounts of free fluid or effusion (e.g., "minimal free fluid").',
      trace: 'Use "trace" for tiny amounts of free fluid or effusion (e.g., "trace free fluid").',
      scant: 'Use "scant" / "scanty" for very small volumes of fluid.',
      small: 'Use "small" or "mild" for low-volume free fluid or effusion.',
    },
  },
  {
    id: 'subtle_finding_adjective',
    category: 'lexicon_hedging',
    label: 'Borderline Finding Modifier',
    question: {
      type: 'choice',
      instructions:
        'Which adjective most often softens faint, early, or borderline findings?',
      criteria: {
        subtle: 'Prefers "subtle".',
        mild: 'Prefers "mild" or "early".',
        minimal: 'Prefers "minimal".',
        faint_borderline: 'Prefers "faint", "borderline", or "equivocal".',
        mixed: 'No dominant borderline modifier.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      subtle: 'Use "subtle" for faint or borderline imaging findings.',
      mild: 'Use "mild" or "early" for low-grade findings.',
      minimal: 'Use "minimal" for barely perceptible findings.',
      faint_borderline: 'Use "borderline" or "equivocal" for threshold findings.',
    },
  },
  {
    id: 'inflammatory_fat_change_term',
    category: 'lexicon_hedging',
    label: 'Perivisceral Fat Edema Term',
    applicabilityPattern: 'strand|haziness|indurat|mesenter|oment|perinephric|pericholecystic|periappendic|peripancreat|perilesional|retroperiton|fat edema',
    question: {
      type: 'choice',
      instructions:
        'Which phrase describes inflammatory edema in adjacent adipose tissue?',
      criteria: {
        fat_stranding: 'Prefers "fat stranding" / "perinephric fat stranding".',
        inflammatory_stranding: 'Prefers "inflammatory stranding" / "inflammatory changes".',
        fat_haziness: 'Prefers "fat haziness" / "hazy fat".',
        induration_edema: 'Prefers "induration", "smudging", or "fat edema".',
        mixed: 'No dominant fat-edema phrase.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      fat_stranding: 'Describe inflammatory adipose changes as "fat stranding".',
      inflammatory_stranding: 'Describe inflammatory adipose changes as "inflammatory stranding".',
      fat_haziness: 'Describe inflammatory adipose changes as "fat haziness".',
      induration_edema: 'Describe inflammatory adipose changes as "induration" or "fat edema".',
    },
  },
  {
    id: 'mass_effect_phrasing',
    category: 'lexicon_hedging',
    label: 'Mass Effect Descriptor',
    applicabilityPattern: 'mass effect|effac|displac|compress|indent|pressure effect|herniat|buckling',
    question: {
      type: 'choice',
      instructions:
        'Which primary term describes compression or displacement of neighboring structures by a lesion?',
      criteria: {
        mass_effect: 'Uses "mass effect" (e.g., "exerting mild mass effect").',
        compression_indentation: 'Uses "compression" / "indentation" / "displacement".',
        effacement: 'Uses "effacement" / "obliteration".',
        pressure_effect: 'Uses "pressure effect" / "scalloping".',
        mixed: 'No dominant mass-effect term.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      mass_effect: 'Describe secondary displacement/compression using "mass effect".',
      compression_indentation: 'Specify mechanical impact directly as "compression", "indentation", or "displacement".',
      effacement: 'Use "effacement" for flattened sulci, cisterns, or spaces.',
      pressure_effect: 'Use "pressure effect" when describing smooth extrinsic indentation.',
    },
  },
  {
    id: 'midline_shift_phrasing',
    category: 'lexicon_hedging',
    label: 'Midline Shift Quantification',
    applicabilityPattern: 'midline|septum pellucid|falx|herniat|shift',
    question: {
      type: 'noul',
      instructions:
        'When midline shift is discussed positively, is it stated with both exact measurement (mm/cm) and side/direction?',
      criteria: {
        true_description: 'Includes numeric value and direction (e.g., "5 mm midline shift to the left").',
        false_description: 'Uses qualitative phrasing only (e.g., "mild midline shift") without distance or direction.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Report midline shift with exact measurement and direction (e.g., "5 mm shift to the right").',
    noRule: 'Keep midline shift wording strictly to what is dictated without inventing measurements.',
  },
  {
    id: 'enhancement_lexicon',
    category: 'lexicon_hedging',
    label: 'Post-Contrast Enhancement Wording',
    applicabilityPattern: 'enhanc|post[\\s-]?contrast|contrast uptake|gadolinium|cect|cemr|triphasic|multiphasic|arterial phase|venous phase|delayed phase',
    question: {
      type: 'choice',
      instructions:
        'Which syntactic form most often describes contrast enhancement?',
      criteria: {
        enhancing_verb: 'Concise verb/participle ("enhancing lesion", "enhances avidly").',
        post_contrast_enhancement: 'Noun phrase ("shows post-contrast enhancement").',
        contrast_uptake: 'Uses "contrast uptake" / "opacification".',
        phase_specific: 'Always names phase ("arterial phase hyperenhancement", "washout").',
        mixed: 'No dominant enhancement phrasing.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      enhancing_verb: 'Use concise verb/participle enhancement phrasing (e.g., "enhancing lesion").',
      post_contrast_enhancement: 'Use explicit "shows post-contrast enhancement" noun phrasing.',
      contrast_uptake: 'Use "contrast uptake" wording where appropriate.',
      phase_specific: 'Name the contrast phase explicitly when describing enhancement dynamics.',
    },
  },
  {
    id: 'enhancement_pattern_modifiers',
    category: 'lexicon_hedging',
    label: 'Enhancement Pattern Qualifiers',
    applicabilityPattern: 'enhanc|post[\\s-]?contrast|contrast uptake|cect|cemr|triphasic|multiphasic',
    question: {
      type: 'noul',
      instructions:
        'Is contrast enhancement routinely qualified by pattern or homogeneity terms (e.g., "homogeneous", "heterogeneous", "peripheral rim", "avid") rather than bare "enhancing"?',
      criteria: {
        true_description: 'Regularly pairs enhancement with pattern/homogeneity/degree adjectives.',
        false_description: 'Usually writes bare "enhancing" or "no enhancement" without pattern modifiers.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Pair enhancement descriptions with pattern and homogeneity qualifiers when dictated (e.g., "heterogeneous peripheral rim enhancement").',
    noRule: 'Keep enhancement wording brief without adding unstated pattern modifiers.',
  },
  {
    id: 'temporal_acuity_vocabulary',
    category: 'lexicon_hedging',
    label: 'Temporal Acuity Descriptors',
    applicabilityPattern: 'acute|subacute|chronic|recent|old\\b|remote|evolving|late|early|age[\\s-]?indeterminate|sequel',
    question: {
      type: 'choice',
      instructions:
        'Which temporal vocabulary set labels the age/stage of pathology?',
      criteria: {
        acute_subacute_chronic: 'Standard triad: "acute / subacute / chronic".',
        age_indeterminate_remote: 'Uses "recent / age-indeterminate / old / remote".',
        early_evolving_late: 'Uses "early / evolving / late / established".',
        chronic_only: 'Flags "chronic" changes while omitting explicit "acute" labels.',
        mixed: 'No dominant temporal descriptor set.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      acute_subacute_chronic: 'Classify pathology timing using "acute / subacute / chronic".',
      age_indeterminate_remote: 'Use "recent / age-indeterminate / old / remote" when staging temporal age.',
      early_evolving_late: 'Use "early / evolving / late" temporal descriptors where appropriate.',
      chronic_only: 'Explicitly tag chronic sequelae while omitting unnecessary "acute" modifiers.',
    },
  },
  {
    id: 'comparison_stability_lexicon',
    category: 'lexicon_hedging',
    label: 'Interval Stability Vocabulary',
    applicabilityPattern: 'prior|previous|earlier|baseline|compar|interval|unchanged|stable|resolved|worsened|progressed|regressed|similar in size',
    question: {
      type: 'choice',
      instructions:
        'Which phrase most often expresses absence of change compared with a prior study?',
      criteria: {
        stable: 'Prefers "stable".',
        unchanged: 'Prefers "unchanged".',
        no_interval_change: 'Prefers "no significant interval change" / "no interval change".',
        persists_similar: 'Prefers "persists" / "similar to prior".',
        mixed: 'No dominant stability term.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      stable: 'Use "stable" to denote findings unchanged from prior imaging.',
      unchanged: 'Use "unchanged" to denote findings without change from prior imaging.',
      no_interval_change: 'Use "no significant interval change" for stable comparisons.',
      persists_similar: 'Use "persists" or "similar in size/appearance" for stable comparisons.',
    },
  },
  {
    id: 'comparison_change_direction_term',
    category: 'lexicon_hedging',
    label: 'Interval Change Direction Term',
    applicabilityPattern: 'interval|compar|prior|previous|earlier|progress|regress|worsen|improv|enlarg|reduc|decreas|increas|resolved',
    question: {
      type: 'choice',
      instructions:
        'Which terminology pair most often describes directional change from prior imaging?',
      criteria: {
        interval_increase_decrease: 'Prefers "interval increase / interval decrease".',
        progressed_regressed: 'Prefers "progressed / regressed / resolved".',
        worsened_improved: 'Prefers "worsened / improved / resolving".',
        enlarged_reduced: 'Prefers "enlarged / reduced in size / smaller / larger".',
        mixed: 'No dominant directional-change pair.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      interval_increase_decrease: 'Describe changes over time as "interval increase" / "interval decrease".',
      progressed_regressed: 'Describe disease course as "progressed", "regressed", or "resolved".',
      worsened_improved: 'Describe clinical imaging trajectory as "worsened", "improved", or "resolving".',
      enlarged_reduced: 'Describe lesion size shifts as "enlarged" or "reduced in size".',
    },
  },
  {
    id: 'focal_lesion_multiplicity_term',
    category: 'lexicon_hedging',
    label: 'Multiplicity & Distribution Term',
    applicabilityPattern: 'multiple|several|numerous|innumerable|few\\b|scattered|multifocal|solitary|single|bilateral|diffuse',
    question: {
      type: 'choice',
      instructions:
        'When more than one similar lesion is present, how is multiplicity typically phrased?',
      criteria: {
        multiple_few_several: 'Uses qualitative "few / several / multiple".',
        numerous_innumerable: 'Uses "numerous / innumerable / countless".',
        scattered_multifocal: 'Uses spatial "scattered / multifocal / diffuse".',
        exact_count: 'Gives exact counts when countable (e.g., "three nodules").',
        mixed: 'No dominant multiplicity phrasing.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      multiple_few_several: 'Use "few / several / multiple" to convey qualitative lesion counts.',
      numerous_innumerable: 'Use "numerous" or "innumerable" when lesions are too many to count.',
      scattered_multifocal: 'Pair multiplicity with distribution terms like "scattered" or "multifocal".',
      exact_count: 'State exact numeric counts for countable lesions instead of vague "few".',
    },
  },

  // =========================================================================
  // 2. PERTINENT NEGATIVES & NORMAL PHRASING (16 traits)
  // =========================================================================
  {
    id: 'primary_negation_stem',
    category: 'negatives_normal_phrasing',
    label: 'Primary Negation Frame',
    question: {
      type: 'choice',
      instructions:
        'Which syntactic frame most often introduces absent abnormalities?',
      criteria: {
        no_evidence_of: 'Prefers "No evidence of [finding]".',
        there_is_no: 'Prefers "There is no [finding]".',
        negative_for: 'Prefers "Negative for [finding]".',
        bare_no: 'Starts directly with "No [finding] (seen/noted)".',
        without_clause: 'Uses inline "without [finding]".',
        mixed: 'No dominant negation frame.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      no_evidence_of: 'Introduce pertinent negatives with "No evidence of...".',
      there_is_no: 'Introduce pertinent negatives with "There is no...".',
      negative_for: 'Introduce pertinent negatives with "Negative for...".',
      bare_no: 'Start negative statements concisely with "No [finding]".',
      without_clause: 'Attach pertinent negatives inline using "without [finding]".',
    },
  },
  {
    id: 'negation_qualifier_modifier',
    category: 'negatives_normal_phrasing',
    label: 'Negation Hedge Modifier',
    question: {
      type: 'choice',
      instructions:
        'Which adjective most often modifies "no" before a negated pathology?',
      criteria: {
        significant: 'Prefers "no significant".',
        obvious: 'Prefers "no obvious".',
        definite: 'Prefers "no definite" / "no definitive".',
        gross_frank: 'Prefers "no gross" / "no frank".',
        bare_unqualified: 'Uses bare "no [pathology]" without modifier.',
        mixed: 'No dominant negation modifier.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      significant: 'Use "no significant [finding]" for standard pertinent negatives.',
      obvious: 'Use "no obvious [finding]" for pertinent negatives.',
      definite: 'Use "no definite [finding]" for cautious pertinent negatives.',
      gross_frank: 'Use "no gross [finding]" when qualifying limited sensitivity.',
      bare_unqualified: 'State bare "no [finding]" without modifiers like "obvious" or "gross".',
    },
  },
  {
    id: 'primary_normal_adjective',
    category: 'negatives_normal_phrasing',
    label: 'Primary Normal-Organ Adjective',
    question: {
      type: 'choice',
      instructions:
        'Which expression most often labels a normal organ or anatomical structure?',
      criteria: {
        unremarkable: 'Prefers "unremarkable".',
        normal: 'Prefers bare "normal".',
        normal_in_appearance: 'Prefers "normal in appearance" / "appears normal".',
        within_normal_limits: 'Prefers "within normal limits".',
        no_abnormality: 'Prefers "shows no abnormality".',
        mixed: 'No dominant normal-organ descriptor.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      unremarkable: 'Describe normal structures concisely as "unremarkable".',
      normal: 'Describe normal structures directly as "normal".',
      normal_in_appearance: 'Describe normal structures as "normal in appearance" or "appears normal".',
      within_normal_limits: 'Use "within normal limits" for normal structures or measurements.',
      no_abnormality: 'Phrase normal organs as "shows no abnormality".',
    },
  },
  {
    id: 'anatomical_preservation_term',
    category: 'negatives_normal_phrasing',
    label: 'Anatomical Preservation Word',
    question: {
      type: 'choice',
      instructions:
        'Which word most often describes preserved tissue planes, differentiation, alignment, or architecture?',
      criteria: {
        preserved: 'Prefers "preserved".',
        maintained: 'Prefers "maintained".',
        retained: 'Prefers "retained".',
        normal_generic: 'Uses generic "normal" instead of preservation terms.',
        mixed: 'No dominant preservation term.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      preserved: 'Use "preserved" for normal anatomical interfaces, fat planes, or differentiation.',
      maintained: 'Use "maintained" for normal alignment, joint spaces, or tissue differentiation.',
      retained: 'Use "retained" for preserved anatomical architecture.',
      normal_generic: 'Use "normal" directly rather than "preserved" or "maintained".',
    },
  },
  {
    id: 'intact_structural_continuity',
    category: 'negatives_normal_phrasing',
    label: 'Reserves "Intact" for Continuity',
    question: {
      type: 'noul',
      instructions:
        'Do reports specifically reserve "intact" for continuous structures (bones, cortices, capsules, walls, ligaments, membranes) rather than calling them "normal"?',
      criteria: {
        true_description: 'Regularly writes "intact" for bony cortices, walls, capsules, membranes, or ligaments.',
        false_description: 'Usually uses "normal" / "unremarkable" even for continuous structural walls or cortices.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Use "intact" for continuous structures (cortex, capsule, wall, ligament, membrane).',
    noRule: 'Use "normal" or "unremarkable" consistently rather than switching to "intact".',
  },
  {
    id: 'perception_verb_preference',
    category: 'negatives_normal_phrasing',
    label: 'Preferred Perception Verb',
    question: {
      type: 'choice',
      instructions:
        'When a perception verb or participle appears in Findings, which one is used most often?',
      criteria: {
        seen: 'Prefers "seen" ("is seen", "are seen").',
        noted: 'Prefers "noted" ("is noted", "are noted").',
        visualized: 'Prefers "visualized" ("visualized").',
        demonstrated: 'Prefers "demonstrated" ("is demonstrated").',
        appreciated: 'Prefers "appreciated" ("is appreciated").',
        mixed: 'No dominant perception verb.',
      },
    },
    choiceThreshold: 0.55,
    choiceRules: {
      seen: 'When using a perception verb, prefer "seen".',
      noted: 'When using a perception verb, prefer "noted".',
      visualized: 'When using a perception verb, prefer "visualized".',
      demonstrated: 'When using a perception verb, prefer "demonstrated".',
      appreciated: 'When using a perception verb, prefer "appreciated".',
    },
  },
  {
    id: 'perception_verb_density',
    category: 'negatives_normal_phrasing',
    label: 'Perception Verb Filler Density',
    question: {
      type: 'score',
      instructions:
        'Rate how frequently filler perception verbs ("is seen", "is noted", "is visualized", "is appreciated") are used.',
      criteria: [
        '0 - Absent or rare; states objective findings directly without perception verbs.',
        '1 - Occasional use in key sentences only.',
        '2 - Common across roughly half of descriptive sentences.',
        '3 - Ubiquitous in almost every descriptive line.',
      ],
    },
    scoreRules: [
      'Avoid filler perception verbs ("is seen", "is visualized", "is appreciated"); state findings directly.',
      'Use perception verbs sparingly, only where needed for natural flow.',
      'Retain moderate perception-verb phrasing matching the dictated cadence.',
      'Keep standard passive perception-verb phrasing consistently across descriptive lines.',
    ],
  },
  {
    id: 'negatives_grouping_style',
    category: 'negatives_normal_phrasing',
    label: 'Negative Listing Organization',
    question: {
      type: 'choice',
      instructions:
        'How are multiple normal/negative findings organized inside the report body?',
      criteria: {
        explicit_per_organ: 'Dedicated line or sentence per normal organ/structure.',
        grouped_compound: 'Grouped into compound sentences ("No X, Y, or Z").',
        blanket_otherwise: 'Mentions positives then closes with "rest/other structures unremarkable".',
        omits_routine_negatives: 'Omits most normal structures unless clinically pertinent.',
        mixed: 'Mixes explicit and grouped negatives.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      explicit_per_organ: 'State each normal organ explicitly on its own line or sentence.',
      grouped_compound: 'Group related pertinent negatives concisely into compound "No X, Y, or Z" sentences.',
      blanket_otherwise: 'Highlight positive findings and summarize remaining normal structures briefly.',
      omits_routine_negatives: 'Include only pertinent clinical negatives; omit unasked routine normal boilerplate.',
    },
  },
  {
    id: 'uses_otherwise_unremarkable',
    category: 'negatives_normal_phrasing',
    label: '"Otherwise Unremarkable" Closer',
    question: {
      type: 'noul',
      instructions:
        'Do reports routinely end abnormal paragraphs with "otherwise unremarkable", "otherwise normal", or "rest of the ... is normal"?',
      criteria: {
        true_description: 'Frequently appends "otherwise unremarkable/normal" after mentioning a focal finding.',
        false_description: 'Rarely uses "otherwise unremarkable/normal" summary closers.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Close abnormal organ entries with "otherwise unremarkable" / "otherwise normal" when appropriate.',
    noRule: 'Avoid blanket "otherwise unremarkable" tails unless explicitly dictated.',
  },
  {
    id: 'prefix_vs_standalone_negation',
    category: 'negatives_normal_phrasing',
    label: 'Prefix vs Standalone Negation',
    question: {
      type: 'choice',
      instructions:
        'When negating attributes, which lexical strategy dominates?',
      criteria: {
        standalone_no_not: 'Standalone words ("no", "not", "without", "absent").',
        prefix_adjectives: 'Prefix/single-word negatives ("non-occlusive", "unremarkable", "clear", "patent").',
        balanced_both: 'Balanced mix of standalone negations and negative adjectives.',
      },
    },
    choiceThreshold: 0.62,
    choiceRules: {
      standalone_no_not: 'Favor explicit standalone negations ("no", "not", "without") for clarity.',
      prefix_adjectives: 'Use concise negative adjectives ("non-occlusive", "patent", "clear", "unremarkable").',
    },
  },
  {
    id: 'normal_organ_attribute_phrase',
    category: 'negatives_normal_phrasing',
    label: 'Normal Solid-Organ Template Phrase',
    question: {
      type: 'choice',
      instructions:
        'How is a normal solid organ typically phrased?',
      criteria: {
        size_shape_attenuation: 'Lists attributes ("normal in size, shape, and attenuation/echotexture/signal").',
        appears_normal_brief: 'Brief label ("normal" or "unremarkable" only).',
        size_and_parenchyma: 'States size measurement plus normal parenchyma/echotexture.',
        no_focal_lesion_only: 'States "no focal lesion" without general size/shape boilerplate.',
        mixed: 'Varies by organ or study.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      size_shape_attenuation: 'Describe normal solid organs with "normal in size, shape, and attenuation/echotexture/signal" (matching modality).',
      appears_normal_brief: 'Keep normal solid organs brief ("normal" or "unremarkable" only).',
      size_and_parenchyma: 'Pair organ size with parenchymal appearance when stating normal solid organs.',
      no_focal_lesion_only: 'Focus normal organ statements on "no focal lesion" rather than generic attribute lists.',
    },
  },
  {
    id: 'pertinent_negative_placement',
    category: 'negatives_normal_phrasing',
    label: 'Pertinent Negative Placement',
    question: {
      type: 'choice',
      instructions:
        'Where are key pertinent negatives answering the clinical question usually recorded?',
      criteria: {
        both_body_and_impression: 'Stated in both Findings body and Impression.',
        body_only: 'Recorded in Findings body only; omitted from Impression.',
        impression_only: 'Summarized mainly in Impression.',
        top_of_findings: 'Front-loaded at the very start of Findings.',
        mixed: 'Inconsistent placement across studies.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      both_body_and_impression: 'Document key pertinent negatives in Findings and reiterate the primary negative in Impression.',
      body_only: 'Keep pertinent negatives inside Findings rather than repeating them in Impression unless the entire study is negative.',
      impression_only: 'Prioritize pertinent negative statements directly inside the Impression.',
      top_of_findings: 'Lead the Findings section with pertinent negatives addressing the clinical question.',
    },
  },
  {
    id: 'uses_no_focal_lesion_phrase',
    category: 'negatives_normal_phrasing',
    label: 'Uses "No Focal Lesion / SOL"',
    question: {
      type: 'noul',
      instructions:
        'Do reports routinely use "no focal lesion" or "no space-occupying lesion" ("no SOL") as standard screening negatives?',
      criteria: {
        true_description: 'Frequently includes "no focal lesion" / "no space-occupying lesion" / "no SOL".',
        false_description: 'Uses organ-specific pathology negatives ("no mass", "no cyst", "no infarct") instead.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include "no focal lesion" (or dictated "no space-occupying lesion") for normal parenchymal screening.',
    noRule: 'Use specific pathology negatives ("no mass", "no infarct") rather than generic "no focal lesion".',
  },
  {
    id: 'uses_adequacy_visualization_phrase',
    category: 'negatives_normal_phrasing',
    label: 'Visualization Adequacy Qualifiers',
    question: {
      type: 'noul',
      instructions:
        'Do reports routinely note adequacy of viewing such as "adequately visualized", "well seen", or "satisfactorily evaluated"?',
      criteria: {
        true_description: 'Frequently includes viewing-adequacy phrases before normal statements.',
        false_description: 'Assumes adequate visualization unless limited and skips adequacy boilerplate.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include brief adequacy phrasing (e.g., "adequately visualized") when evaluating key structures.',
    noRule: 'Omit redundant "adequately visualized" boilerplate unless visualization is actually limited.',
  },
  {
    id: 'diagnostic_limitation_phrasing',
    category: 'negatives_normal_phrasing',
    label: 'Technical Limitation Phrasing',
    applicabilityPattern: 'limit|motion|artifact|artefact|obscur|gas\\b|habitus|suboptimal|non[\\s-]?diagnostic|non[\\s-]?contrast|without contrast|unenhanced|degrad',
    question: {
      type: 'choice',
      instructions:
        'How are technical or patient limitations (motion, bowel gas, lack of contrast, habitus) worded?',
      criteria: {
        limits_evaluation: 'Prefers "limits evaluation of" / "limited due to".',
        obscured_by: 'Prefers "obscured by" / "masked by".',
        suboptimal_nondiagnostic: 'Prefers "suboptimal" / "non-diagnostic" / "degraded by".',
        cannot_reliably_assess: 'Prefers "cannot be reliably assessed" / "evaluation is incomplete".',
        mixed: 'No dominant limitation phrasing.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      limits_evaluation: 'State technical limitations using "limited evaluation due to..." / "limits evaluation of...".',
      obscured_by: 'State shadowing or gas interference using "obscured by...".',
      suboptimal_nondiagnostic: 'Flag image degradation as "suboptimal" or "non-diagnostic due to...".',
      cannot_reliably_assess: 'Phrase severe limitations as "cannot be reliably assessed due to...".',
    },
  },
  {
    id: 'generic_negative_summary_term',
    category: 'negatives_normal_phrasing',
    label: 'Generic Negative Pathology Label',
    question: {
      type: 'choice',
      instructions:
        'When writing a blanket negative statement, which noun phrase dominates?',
      criteria: {
        no_significant_abnormality: 'Prefers "no significant abnormality".',
        no_acute_abnormality: 'Prefers "no acute abnormality".',
        no_focal_pathology: 'Prefers "no focal pathology" / "no detectable pathology".',
        specific_entities_only: 'Avoids blanket nouns and names specific excluded entities.',
        mixed: 'No dominant blanket negative noun phrase.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      no_significant_abnormality: 'Use "no significant abnormality" for blanket negative statements.',
      no_acute_abnormality: 'Use "no acute abnormality" for acute-care blanket negative statements.',
      no_focal_pathology: 'Use "no focal pathology" when summarizing negative imaging.',
      specific_entities_only: 'Replace blanket "no abnormality" phrases with the specific excluded entities when known.',
    },
  },

  // =========================================================================
  // 3. IMPRESSION, RECOMMENDATIONS & CLOSING HABITS (21 traits)
  // =========================================================================
  {
    id: 'impression_format',
    category: 'impression_recommendations',
    label: 'Impression List Format',
    question: {
      type: 'choice',
      instructions: 'How is the IMPRESSION / CONCLUSION section typically formatted?',
      criteria: {
        bulleted: 'Bulleted points (•, -, *).',
        numbered: 'Numbered list (1., 2., 3.).',
        paragraph: 'Prose sentences or short paragraphs without bullets or numbering.',
        mixed: 'Mixed formatting across reports.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      bulleted: 'Format the IMPRESSION as a bulleted list (using "•" or "-").',
      numbered: 'Format the IMPRESSION as a numbered list (1., 2., 3.).',
      paragraph: 'Format the IMPRESSION as concise prose sentences or short paragraphs without bullets or numbers.',
    },
  },
  {
    id: 'impression_casing',
    category: 'impression_recommendations',
    label: 'Impression Text Casing',
    question: {
      type: 'choice',
      instructions: 'What letter casing dominates the IMPRESSION / CONCLUSION text?',
      criteria: {
        all_caps: 'ALL UPPERCASE text.',
        sentence_case: 'Standard sentence case.',
        title_case: 'Title Case on most words.',
        mixed: 'Inconsistent/mixed casing.',
      },
    },
    choiceThreshold: 0.60,
    choiceRules: {
      all_caps: 'Write the IMPRESSION body text in ALL UPPERCASE.',
      sentence_case: 'Write the IMPRESSION body text in standard sentence case.',
      title_case: 'Write the IMPRESSION body text in Title Case.',
    },
  },
  {
    id: 'impression_has_numbers',
    category: 'impression_recommendations',
    label: 'Measurements in Impression',
    question: {
      type: 'noul',
      instructions:
        'Do the IMPRESSION sections generally include numerical measurements/dimensions (mm, cm, %, HU)?',
      criteria: {
        true_description: 'Most impressions include numbers/measurements.',
        false_description: 'Most impressions avoid numbers/measurements and keep measurements in body findings only.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include clinically actionable numerical measurements (mm, cm, %, HU) in the IMPRESSION.',
    noRule: 'Keep numerical measurements in the Findings body; keep the IMPRESSION qualitative unless critical.',
  },
  {
    id: 'includes_followup_advice',
    category: 'impression_recommendations',
    label: 'Follow-Up & Advice Inclusion',
    question: {
      type: 'noul',
      instructions:
        'Do reports commonly end with clinical correlation or follow-up/advice lines?',
      criteria: {
        true_description: 'Most reports include correlation/advice/follow-up recommendations.',
        false_description: 'Most reports end directly after the diagnostic impression.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include a concise clinical correlation or follow-up advice line when appropriate or dictated.',
    noRule: 'End directly after the diagnostic IMPRESSION without appending routine advice/follow-up lines.',
  },
  {
    id: 'verbosity_level',
    category: 'impression_recommendations',
    label: 'Overall Report Verbosity',
    question: {
      type: 'score',
      instructions:
        'Rate the overall writing verbosity/style density of these radiology reports.',
      criteria: [
        '0 - Ultra-terse telegraphic fragments (minimal words).',
        '1 - Concise focused clinical reporting.',
        '2 - Standard balanced full-sentence radiology prose.',
        '3 - Highly detailed descriptive narrative style.',
      ],
    },
    scoreRules: [
      'Keep overall reporting ultra-terse with minimal words.',
      'Keep overall reporting concise and tightly focused.',
      'Use standard balanced detail and full-sentence radiology prose.',
      'Provide detailed, thorough descriptive phrasing faithfully capturing every dictated nuance.',
    ],
  },
  {
    id: 'impression_item_length',
    category: 'impression_recommendations',
    label: 'Impression Length & Point Count',
    question: {
      type: 'score',
      instructions:
        'Rate the typical length and density of the IMPRESSION / CONCLUSION section alone.',
      criteria: [
        '0 - Ultra-brief single phrase or line.',
        '1 - Concise 1-2 short sentences or points.',
        '2 - Moderate 3-4 synthesized statements.',
        '3 - Extended 5+ points or multi-paragraph summary.',
      ],
    },
    scoreRules: [
      'Keep the IMPRESSION to a single terse phrase or line whenever possible.',
      'Keep the IMPRESSION crisp at 1-2 short lines or points.',
      'Summarize complex studies cleanly in 3-4 prioritized IMPRESSION points.',
      'Include thorough itemized points in the IMPRESSION when multiple dictated findings require summary.',
    ],
  },
  {
    id: 'impression_synthesis_vs_restating',
    category: 'impression_recommendations',
    label: 'Impression Synthesis vs Restating',
    question: {
      type: 'choice',
      instructions:
        'How much Findings detail is repeated inside the IMPRESSION?',
      criteria: {
        synthesis_diagnosis_only: 'Synthesizes diagnostic label only; drops morphologic descriptors.',
        concise_key_descriptors: 'Includes brief key descriptors (location, acuity, major trait) with diagnosis.',
        restates_findings_verbatim: 'Copies or nearly repeats full descriptive sentences from Findings.',
        mixed: 'No consistent synthesis depth.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      synthesis_diagnosis_only: 'Synthesize diagnoses concisely in the IMPRESSION without repeating morphologic descriptors.',
      concise_key_descriptors: 'Pair each IMPRESSION diagnosis with brief key descriptors (location, acuity, severity).',
      restates_findings_verbatim: 'Retain complete descriptive wording from key Findings lines inside the IMPRESSION.',
    },
  },
  {
    id: 'impression_priority_ordering',
    category: 'impression_recommendations',
    label: 'Multi-Finding Impression Order',
    question: {
      type: 'choice',
      instructions:
        'When an IMPRESSION contains multiple findings, how are they ordered?',
      criteria: {
        clinical_severity_first: 'Most urgent or clinically important pathology first.',
        indication_answer_first: 'Direct answer to the clinical question first.',
        anatomical_top_down: 'Follows anatomical order matching the Findings section.',
        mixed: 'No consistent priority order.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      clinical_severity_first: 'Order multiple IMPRESSION items by clinical urgency and significance first.',
      indication_answer_first: 'Lead the IMPRESSION with the direct answer to the primary clinical indication.',
      anatomical_top_down: 'Order IMPRESSION items sequentially following the Findings anatomical order.',
    },
  },
  {
    id: 'impression_incidental_handling',
    category: 'impression_recommendations',
    label: 'Incidental Findings in Impression',
    applicabilityPattern: 'incidental|simple cyst|hemangioma|haemangioma|diverticul|granuloma|osteophyte|degenerative|calcification|lipoma|minor|insignificant',
    question: {
      type: 'choice',
      instructions:
        'How are minor or incidental benign findings handled in the IMPRESSION?',
      criteria: {
        omits_from_impression: 'Left in Findings body only; omitted from Impression.',
        grouped_at_end: 'Grouped at the bottom under "Other/Incidental findings".',
        separate_numbered_points: 'Listed as their own main bullets/numbered items.',
        mixed: 'Inconsistent handling of incidentals.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      omits_from_impression: 'Keep minor incidental benign findings in Findings only; omit them from IMPRESSION unless clinically relevant.',
      grouped_at_end: 'Group minor incidental findings briefly at the end of the IMPRESSION.',
      separate_numbered_points: 'List significant incidental findings as separate IMPRESSION points.',
    },
  },
  {
    id: 'impression_directly_answers_indication',
    category: 'impression_recommendations',
    label: 'Answers Indication Directly',
    question: {
      type: 'noul',
      instructions:
        'Does the first IMPRESSION statement directly address the referral indication or suspected pathology (e.g., "No appendicitis")?',
      criteria: {
        true_description: 'Opening Impression line explicitly answers the clinical question.',
        false_description: 'Lists general findings or generic "Normal study" without tying back to the referral question.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Directly answer the referral question/indication in the opening IMPRESSION line.',
    noRule: 'Summarize dictated findings objectively without adding unstated indication tie-backs.',
  },
  {
    id: 'differential_placement',
    category: 'impression_recommendations',
    label: 'Differential Diagnosis Placement',
    applicabilityPattern: 'differential|possibilit|\\bdd\\b|d/d|vs\\.?\\b|versus|less likely|alternatively|may represent',
    question: {
      type: 'choice',
      instructions:
        'Where are differential diagnosis lists usually placed?',
      criteria: {
        impression_only: 'Kept in IMPRESSION only; Findings stay purely descriptive.',
        body_findings_only: 'Discussed inside Findings; IMPRESSION stays brief.',
        both_body_and_impression: 'Presented in both Findings and IMPRESSION.',
        mixed: 'No consistent differential placement.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      impression_only: 'Keep Findings descriptive and place differential diagnoses in the IMPRESSION.',
      body_findings_only: 'Place differential discussion inline in Findings and keep the IMPRESSION concise.',
      both_body_and_impression: 'Include differential considerations in both the relevant Findings line and IMPRESSION.',
    },
  },
  {
    id: 'differential_ranking_order',
    category: 'impression_recommendations',
    label: 'Likelihood-Ranked Differentials',
    applicabilityPattern: 'differential|possibilit|\\bdd\\b|d/d|less likely|most likely|favors|favour',
    question: {
      type: 'noul',
      instructions:
        'Are differential diagnoses explicitly ranked from most likely to least likely (e.g., "most likely X; less likely Y")?',
      criteria: {
        true_description: 'Clearly ranks primary likelihood ahead of lower-tier alternatives.',
        false_description: 'Lists differentials flatly without likelihood ranking.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Rank differential diagnoses from most likely to least likely.',
    noRule: 'List differential diagnoses in the dictated order without inventing likelihood rankings.',
  },
  {
    id: 'negative_impression_phrasing',
    category: 'impression_recommendations',
    label: 'Negative Study Impression Wording',
    applicabilityPattern: 'no significant|no acute|normal study|normal scan|unremarkable study|no abnormality|no definite abnormality|negative study|no radiographic|no obvious abnormality',
    question: {
      type: 'choice',
      instructions:
        'Which wording dominates the IMPRESSION on negative/normal studies?',
      criteria: {
        no_significant_abnormality: 'Prefers "No significant abnormality detected/seen".',
        no_acute_abnormality: 'Prefers "No acute [region/intracranial/cardiopulmonary] abnormality".',
        normal_study: 'Prefers "Normal study" / "Unremarkable study".',
        excludes_questioned_disease: 'States targeted exclusion ("No evidence of [suspected condition]").',
        mixed: 'No dominant negative-impression wording.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      no_significant_abnormality: 'Word negative Impressions as "No significant abnormality detected" (matching modality).',
      no_acute_abnormality: 'Word acute negative Impressions as "No acute abnormality" naming the region.',
      normal_study: 'Word completely negative Impressions concisely as "Normal study" / "Unremarkable study".',
      excludes_questioned_disease: 'Word negative Impressions to specifically exclude the questioned pathology.',
    },
  },
  {
    id: 'clinical_correlation_phrasing',
    category: 'impression_recommendations',
    label: 'Clinical Correlation Wording',
    applicabilityPattern: 'correlat|clinical context|clinical profile|clinical history|lab|biochem|symptom|exam',
    question: {
      type: 'choice',
      instructions:
        'When clinical correlation is advised, how is it phrased?',
      criteria: {
        bare_clinical_correlation: 'Generic "Clinical correlation recommended/advised".',
        targeted_history_lab: 'Specifies exact lab, symptom, or exam ("correlate with WBC/LFT/fever").',
        passive_to_be_correlated: 'Passive "To be correlated clinically" / "correlate clinically".',
        symptom_conditional: 'Conditional ("correlate with clinical symptoms/history").',
        mixed: 'No dominant clinical correlation phrasing.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      bare_clinical_correlation: 'Use brief "Clinical correlation recommended" when dictated.',
      targeted_history_lab: 'Specify the exact lab, symptom, or clinical exam to correlate with rather than generic boilerplate.',
      passive_to_be_correlated: 'Use concise "To be correlated clinically" when dictated.',
      symptom_conditional: 'Tie correlation phrasing to relevant clinical symptoms or history.',
    },
  },
  {
    id: 'next_imaging_specificity',
    category: 'impression_recommendations',
    label: 'Next-Imaging Advice Specificity',
    applicabilityPattern: 'recommend|advis|suggest|follow[\\s-]?up|further evaluat|repeat|mri|ct\\b|usg|ultrasound|pet|mammog|contrast|dynamic|triphasic',
    question: {
      type: 'choice',
      instructions:
        'When recommending further imaging, how specific is the advice?',
      criteria: {
        modality_and_protocol: 'Names modality plus protocol/contrast ("contrast-enhanced MRI", "triphasic CT").',
        modality_only: 'Names modality without protocol ("ultrasound advised", "MRI recommended").',
        vague_further_evaluation: 'Generic "further evaluation/imaging recommended" with no modality.',
        mixed: 'Varies widely across recommendations.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      modality_and_protocol: 'Specify both imaging modality and contrast/protocol when dictated follow-up imaging is advised.',
      modality_only: 'Name the recommended next imaging modality concisely.',
      vague_further_evaluation: 'Keep follow-up wording general ("further evaluation") unless a specific modality is dictated.',
    },
  },
  {
    id: 'recommendation_timeframe_specificity',
    category: 'impression_recommendations',
    label: 'Explicit Follow-Up Timeframe',
    applicabilityPattern: 'follow[\\s-]?up|surveillance|repeat|interval|re[\\s-]?evaluat|month|week|year|short[\\s-]?interval',
    question: {
      type: 'noul',
      instructions:
        'Do follow-up imaging recommendations specify a concrete timeframe (e.g., "in 6 months", "3-6 months", "after 4 weeks")?',
      criteria: {
        true_description: 'Routinely specifies numeric intervals or durations for follow-up.',
        false_description: 'Uses open-ended phrasing ("follow-up advised", "short-interval") without exact durations.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include explicit follow-up intervals (e.g., "in 6 months") whenever dictated.',
    noRule: 'Do not invent follow-up timeframes when not stated by the radiologist.',
  },
  {
    id: 'recommendation_guideline_citation',
    category: 'impression_recommendations',
    label: 'Cites Consensus Guidelines',
    applicabilityPattern: 'fleischner|\\bacr\\b|rsna|esur|easl|\\bata\\b|nccn|guideline|criteria|consensus|per \\w+[- ]?rads|recommended by',
    question: {
      type: 'noul',
      instructions:
        'Do actionable recommendations explicitly cite society or consensus guidelines (e.g., "per Fleischner criteria", "per ACR guidelines")?',
      criteria: {
        true_description: 'Frequently names the guiding society or consensus criteria in advice statements.',
        false_description: 'States management advice directly without citing guideline names.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Preserve explicit society/guideline citations (e.g., "per Fleischner criteria", "per ACR") when dictated.',
    noRule: 'State follow-up advice directly without appending unstated guideline citations.',
  },
  {
    id: 'recommendation_conditional_strength',
    category: 'impression_recommendations',
    label: 'Conditional vs Firm Advice',
    applicabilityPattern: 'recommend|advis|suggest|consider|follow[\\s-]?up|if clinically|as clinically|warranted|indicated|may be performed|further evaluat',
    question: {
      type: 'choice',
      instructions:
        'How strongly committed are follow-up and workup recommendations?',
      criteria: {
        firm_unconditional: 'Direct, unconditional action ("Recommend CT in 6 months").',
        conditional_if_indicated: 'Hedged by "if clinically indicated" / "if warranted".',
        conditional_on_context: 'Tied to explicit criteria ("if symptomatic", "if rising PSA").',
        mixed: 'Mixes firm and conditional recommendations.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      firm_unconditional: 'Write actionable recommendations directly without softening "if clinically indicated" qualifiers.',
      conditional_if_indicated: 'Qualify optional follow-up advice with "if clinically indicated" when dictated.',
      conditional_on_context: 'Specify the clinical trigger (e.g., "if symptomatic" or lab rise) for conditional recommendations.',
    },
  },
  {
    id: 'biopsy_histopath_phrasing',
    category: 'impression_recommendations',
    label: 'Biopsy / Histopath Advice Phrasing',
    applicabilityPattern: 'biops|fnac|\\bfna\\b|histopath|cytolog|\\bhpe\\b|tissue diagnosis|tissue sampl|core needle|excision',
    question: {
      type: 'choice',
      instructions:
        'Which phrase most often recommends tissue diagnosis?',
      criteria: {
        guided_biopsy: 'Specifies guided biopsy ("USG/CT-guided core needle biopsy recommended").',
        fnac_hpe_correlation: 'Uses "FNAC / HPE correlation" or "cytological/histopathological correlation".',
        histopath_recommended: 'Uses "histopathological evaluation / biopsy advised".',
        generic_tissue_diagnosis: 'Uses "tissue diagnosis" or "sampling recommended".',
        mixed: 'No dominant biopsy/histopath phrase.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      guided_biopsy: 'Specify image-guided biopsy modality when tissue diagnosis is advised.',
      fnac_hpe_correlation: 'Use "FNAC / HPE correlation" phrasing when dictated.',
      histopath_recommended: 'Use "histopathological evaluation / biopsy advised" phrasing.',
      generic_tissue_diagnosis: 'Use "tissue diagnosis recommended" when modality is unspecified.',
    },
  },
  {
    id: 'critical_result_notification_style',
    category: 'impression_recommendations',
    label: 'Critical-Result Notification Style',
    applicabilityPattern: 'communicat|inform|notif|verbal|telephon|read[\\s-]?back|critical|urgent|emergent|alert|discussed with|conveyed to',
    question: {
      type: 'choice',
      instructions:
        'How is urgent or critical finding notification worded?',
      criteria: {
        full_closed_loop_readback: 'Includes recipient, method, date/time, and read-back confirmation.',
        recipient_and_time: 'Records recipient name/role and time without read-back wording.',
        brief_informed_note: 'Brief note ("Informed clinician" / "Urgent finding communicated").',
        flag_only: 'Flags "urgent/critical" without logging communication details.',
        mixed: 'Inconsistent notification phrasing.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      full_closed_loop_readback: 'Format critical-result logs with recipient, method, date/time, and verbal read-back confirmation when dictated.',
      recipient_and_time: 'Document critical-result recipient and timestamp concisely when dictated.',
      brief_informed_note: 'Record brief communication wording ("findings communicated to clinician") when dictated.',
      flag_only: 'Highlight urgent findings clearly without fabricating communication timestamps or names.',
    },
  },
  {
    id: 'closing_signoff_style',
    category: 'impression_recommendations',
    label: 'Closing Sign-Off Habit',
    question: {
      type: 'choice',
      instructions:
        'What closing marker or courteous sign-off appears at the very end of the report text?',
      criteria: {
        none_ends_after_content: 'Ends abruptly after the last Impression or advice line.',
        courtesy_thank_you: 'Ends with a courtesy line (e.g., "Thank you for the referral").',
        end_of_report_marker: 'Ends with an explicit marker ("*** END OF REPORT ***", "---").',
        discussion_invite: 'Invites follow-up discussion ("Happy to discuss / review").',
        mixed: 'No consistent closing marker.',
      },
    },
    choiceThreshold: 0.62,
    choiceRules: {
      none_ends_after_content: 'End the report cleanly after the final IMPRESSION or advice line with no sign-off filler.',
      courtesy_thank_you: 'Include the brief courtesy closing ("Thank you for the referral") only if present in your style.',
      end_of_report_marker: 'Close the report with an explicit end-of-report marker.',
      discussion_invite: 'Close with a brief offer to discuss imaging findings when appropriate.',
    },
  },
];
