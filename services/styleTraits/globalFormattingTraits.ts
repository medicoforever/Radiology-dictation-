import type { StyleTraitSpec } from './types';

/**
 * Global formatting, orthography, typography, measurement/unit, and structural
 * architecture style-vector traits for radiology reporting.
 *
 * Grounded in RSNA/ACR (RadLex, RadElement, AMA Manual of Style), ESR Good
 * Practice & Structured Reporting guides, RCR (UK) & Indian radiology reporting
 * conventions, and DICOM/ISMP measurement safety standards.
 *
 * Owned IDs: spelling_variant, headings_all_caps, headings_have_colon,
 * dimension_separator, space_before_unit, includes_clinical_profile,
 * includes_technique_section.
 *
 * Deliberately excludes impression_format, impression_casing,
 * impression_has_numbers, includes_followup_advice, and verbosity_level
 * (owned by lexiconAndImpressionTraits.ts).
 */
export const GLOBAL_FORMATTING_TRAITS: StyleTraitSpec[] = [
  // =========================================================================
  // 1. SPELLING & LANGUAGE VARIANT (16 traits)
  // =========================================================================
  {
    id: 'spelling_variant',
    category: 'spelling_language',
    label: 'Primary medical spelling variant (UK vs US)',
    question: {
      type: 'choice',
      instructions: 'Identify the primary medical spelling standard used for classical ae/oe and core terms (e.g., haemorrhage/oedema/ischaemia/oesophagus/caecum vs hemorrhage/edema/ischemia/esophagus/cecum).',
      criteria: {
        uk: 'Predominantly British spellings (haemorrhage, oedema, ischaemia, oesophagus, caecum, anaemia, haematoma, orthopaedic, paediatric, gynaecologic).',
        us: 'Predominantly American spellings (hemorrhage, edema, ischemia, esophagus, cecum, anemia, hematoma, orthopedic, pediatric, gynecologic).',
        mixed: 'Uses both British and American core medical spellings noticeably within the batch.',
      },
    },
    choiceThreshold: 0.62,
    choiceRules: {
      uk: 'Use British medical spelling consistently (e.g., haemorrhage, oedema, ischaemia, oesophagus, caecum, anaemia, haematoma, orthopaedic, paediatric).',
      us: 'Use American medical spelling consistently (e.g., hemorrhage, edema, ischemia, esophagus, cecum, anemia, hematoma, orthopedic, pediatric).',
    },
  },
  {
    id: 'ise_ize_verb_suffix',
    category: 'spelling_language',
    label: 'Verb suffix (-ise vs -ize)',
    applicabilityPattern: '\\b(?:visuali[sz]|vasculari[sz]|generali[sz]|locali[sz]|characteri[sz]|minerali[sz]|organi[sz]|prioriti[sz]|normali[sz]|emphasi[sz]|utili[sz]|recogni[sz]|hypertrophi[sz]|metastasi[sz]|epitheliali[sz])\\w*\\b',
    question: {
      type: 'choice',
      instructions: 'Which suffix is used for verbs/participles such as visualised/visualized, characterised/characterized, localised/localized, generalised/generalized?',
      criteria: {
        ise: 'Uses -ise/-ised/-isation endings (visualised, localised, generalised, characterised).',
        ize: 'Uses -ize/-ized/-ization endings (visualized, localized, generalized, characterized).',
        mixed: 'Mixes -ise and -ize endings without a clear single preference.',
      },
    },
    choiceRules: {
      ise: 'Use -ise/-ised/-isation verb endings (e.g., visualised, localised, characterised, generalised).',
      ize: 'Use -ize/-ized/-ization verb endings (e.g., visualized, localized, characterized, generalized).',
    },
  },
  {
    id: 're_er_noun_suffix',
    category: 'spelling_language',
    label: 'Noun suffix (-re vs -er)',
    applicabilityPattern: '\\b(?:centimet(?:re|er)|millimet(?:re|er)|met(?:re|er)|lit(?:re|er)|calib(?:re|er)|cent(?:re|er)|fib(?:re|er)|goit(?:re|er))s?\\b',
    question: {
      type: 'choice',
      instructions: 'When spelled out, do nouns like calibre/caliber, centre/center, fibre/fiber, centimetre/centimeter use -re or -er?',
      criteria: {
        re: 'Uses British -re endings (calibre, centre, fibre, centimetre, millimetre, litre).',
        er: 'Uses American -er endings (caliber, center, fiber, centimeter, millimeter, liter).',
        mixed: 'Mixes -re and -er noun endings across the report batch.',
      },
    },
    choiceRules: {
      re: 'Spell -re nouns in British form (e.g., calibre, centre, fibre, centimetre, millimetre).',
      er: 'Spell -er nouns in American form (e.g., caliber, center, fiber, centimeter, millimeter).',
    },
  },
  {
    id: 'fetus_spelling',
    category: 'spelling_language',
    label: 'Fetus vs foetus spelling',
    applicabilityPattern: '\\bfo?et(?:us|al|uses|omaternal|oplacental|oscopic)\\b',
    question: {
      type: 'choice',
      instructions: 'How is the term for the unborn child spelled (fetus/fetal vs foetus/foetal)?',
      criteria: {
        fetus: 'Uses modern international/BMJ/US spelling (fetus, fetal).',
        foetus: 'Uses traditional British spelling (foetus, foetal).',
      },
    },
    choiceRules: {
      fetus: 'Spell fetus and fetal without an o.',
      foetus: 'Spell foetus and foetal with oe.',
    },
  },
  {
    id: 'our_or_suffix',
    category: 'spelling_language',
    label: 'Noun suffix (-our vs -or)',
    applicabilityPattern: '\\b(?:colou?r|tumou?r|favou?r|labou?r|behaviou?r|vapou?r|vigou?r|humou?r)\\w*\\b',
    question: {
      type: 'choice',
      instructions: 'Do words like colour/color, tumour/tumor, favour/favor use -our or -or (including colour/color Doppler)?',
      criteria: {
        our: 'Uses -our spellings (colour, tumour, favour, colour Doppler).',
        or: 'Uses -or spellings (color, tumor, favor, color Doppler).',
        mixed: 'Mixes -our and -or forms (e.g., tumour with color Doppler).',
      },
    },
    choiceRules: {
      our: 'Use -our spellings consistently (e.g., colour Doppler, tumour, favour).',
      or: 'Use -or spellings consistently (e.g., color Doppler, tumor, favor).',
    },
  },
  {
    id: 'gray_vs_grey_matter',
    category: 'spelling_language',
    label: 'Grey vs gray spelling',
    applicabilityPattern: '\\bgr[ae]y(?:[-\\s]+white|\\s+matter|\\s+zone)?\\b',
    question: {
      type: 'choice',
      instructions: 'How is grey/gray spelled (e.g., grey-white matter differentiation vs gray-white matter)?',
      criteria: {
        grey: 'Uses British spelling "grey" (grey-white differentiation, grey matter).',
        gray: 'Uses American spelling "gray" (gray-white differentiation, gray matter).',
      },
    },
    choiceRules: {
      grey: 'Spell "grey" with an e (e.g., grey-white matter differentiation).',
      gray: 'Spell "gray" with an a (e.g., gray-white matter differentiation).',
    },
  },
  {
    id: 'calyx_vs_calix',
    category: 'spelling_language',
    label: 'Renal calyx vs calix spelling',
    applicabilityPattern: '\\bcal[iy](?:x|ces|ceal|ectasis)\\b',
    question: {
      type: 'choice',
      instructions: 'How are renal collecting-system cups spelled (calyx/calyces/calyceal vs calix/calices/caliceal)?',
      criteria: {
        calyx: 'Uses y spelling (calyx, calyces, calyceal, pelvicalyceal).',
        calix: 'Uses i spelling (calix, calices, caliceal, pelvicaliceal).',
      },
    },
    choiceRules: {
      calyx: 'Spell renal cups with y (calyx, calyces, calyceal, pelvicalyceal).',
      calix: 'Spell renal cups with i (calix, calices, caliceal, pelvicaliceal).',
    },
  },
  {
    id: 'disc_vs_disk',
    category: 'spelling_language',
    label: 'Intervertebral disc vs disk',
    applicabilityPattern: '\\bdis[ck]s?\\b',
    question: {
      type: 'choice',
      instructions: 'How is the intervertebral, optic, or articular disc spelled?',
      criteria: {
        disc: 'Uses "disc" (e.g., disc bulge, intervertebral disc, optic disc).',
        disk: 'Uses "disk" (e.g., disk bulge, intervertebral disk, optic disk).',
      },
    },
    choiceRules: {
      disc: 'Always spell anatomical disc with a c (e.g., intervertebral disc, disc herniation).',
      disk: 'Always spell anatomical disk with a k (e.g., intervertebral disk, disk herniation).',
    },
  },
  {
    id: 'non_diphthong_uk_us_lexis',
    category: 'spelling_language',
    label: 'Non-diphthong UK vs US variants',
    applicabilityPattern: '\\b(?:art[ei]fact|manoe?uv(?:re|er)|age?ing|labell?ed|modell?ing|analy[sz]e|paraly[sz]e|programm?e|counc?ell?ing|signall?ing|travell?ing|cancell?ed)s?\\b',
    question: {
      type: 'choice',
      instructions: 'For non-diphthong radiology spellings (artefact/artifact, manoeuvre/maneuver, ageing/aging, labelled/labeled, analyse/analyze, programme/program), which convention dominates?',
      criteria: {
        uk: 'Uses British variants (artefact, manoeuvre, ageing, labelled, analyse, programme).',
        us: 'Uses American variants (artifact, maneuver, aging, labeled, analyze, program).',
        mixed: 'Mixes British and American forms of these terms.',
      },
    },
    choiceRules: {
      uk: 'Use British non-diphthong spellings (e.g., artefact, manoeuvre, ageing, labelled, analyse).',
      us: 'Use American non-diphthong spellings (e.g., artifact, maneuver, aging, labeled, analyze).',
    },
  },
  {
    id: 'eponym_possessive_style',
    category: 'spelling_language',
    label: 'Medical eponym possessive apostrophe',
    applicabilityPattern: '(?:\\b\\w+[\'’]s?\\s+(?:disease|syndrome|fracture|sign|cyst|abscess|node|canal|line|triangle|duct|palsy|classification|grading|scale|score|index|criteria|tumor|tumour|space|fossa|foramen|ligament|muscle|nerve|artery|vein)\\b|\\b(?:crohn|parkinson|alzheimer|colles|baker|hashimoto|graves|hodgkin|wilms|ewing|paget|marfan|barrett|meckel|virchow|schmorl|baastrup|stensen|wharton|bell|addison|cushing|sjogren|kawasaki|takayasu|budd|chiari|meniere|krukenberg|pott|dupuytren|salter|monteggia|galeazzi|bennett|jones|mallory|boerhaave|zenker|werner|arnold|dandy|walker|sturge|weber|von\\s+hippel|klatskin|mirizzi|caroli|courvoisier|murphy|mcburney|kerley|rigler|chilaiditi|nutcracker|may|thurner|schroetter|scheuermann|blount|osgood|schlatter|legg|calve|perthes|hill|sachs|bankart|segond|jefferson|hangman|chance|teardrop|rolando|barton|smith|malgaigne|duverney|essex|lopresti|morel|lavallee|stener|buchanan|heyer|kocher|shenton|hilgenreiner|perkin|wiberg|tanner|keller)\\b)',
    question: {
      type: 'choice',
      instructions: 'Do medical eponyms drop the possessive apostrophe (Crohn disease, Baker cyst, Colles fracture) or retain it (Crohn\'s disease, Baker\'s cyst)?',
      criteria: {
        non_possessive: 'Drops possessive apostrophe (e.g., Crohn disease, Baker cyst, Colles fracture, Virchow-Robin space).',
        possessive: 'Retains possessive apostrophe (e.g., Crohn\'s disease, Baker\'s cyst, Colles\' fracture).',
        mixed: 'Inconsistently drops and retains apostrophes in eponyms.',
      },
    },
    choiceRules: {
      non_possessive: 'Write medical eponyms in non-possessive form without apostrophe-s (e.g., Crohn disease, Baker cyst, Colles fracture).',
      possessive: 'Retain possessive apostrophes in medical eponyms (e.g., Crohn\'s disease, Baker\'s cyst, Colles\' fracture).',
    },
  },
  {
    id: 'latin_plural_style',
    category: 'spelling_language',
    label: 'Classical Latin vs anglicized plurals',
    applicabilityPattern: '\\b(?:diverticul(?:a|ums)|foramin(?:a|ens)|sept(?:a|ums)|foci|focuses|appendi(?:ces|xes)|cannul(?:ae|as)|fistul(?:ae|as)|burs(?:ae|as)|lumin(?:a|ens)|pleur(?:ae|as)|vertebr(?:ae|as)|herni(?:ae|as)|aneurysm(?:ata|s)|trabecul(?:ae|as)|osteophytes?|lacun(?:ae|as)|stomat(?:a|s)|sulci|gyri|thrombi|emboli|diverticulum)\\b',
    question: {
      type: 'choice',
      instructions: 'Do anatomical/pathological plurals favor classical Latin forms (diverticula, septa, foramina, foci, fistulae, lumina, vertebrae) or anglicized -s forms (diverticulums, septums, foramens, focuses, fistulas, lumens)?',
      criteria: {
        classical_latin: 'Consistently uses classical Latin plurals (septa, foramina, diverticula, foci, fistulae, lumina, vertebrae).',
        anglicized: 'Prefers anglicized -s plurals where acceptable (septums, foramens, fistulas, lumens, appendices/appendixes).',
        mixed: 'Mixes classical Latin and anglicized plural forms.',
      },
    },
    choiceRules: {
      classical_latin: 'Use classical Latin plurals (e.g., septa, foramina, diverticula, foci, fistulae, lumina, vertebrae).',
      anglicized: 'Use anglicized -s plurals where standard (e.g., fistulas, lumens, septums, foramens, herniations/hernias).',
    },
  },
  {
    id: 'non_prefix_hyphenation',
    category: 'spelling_language',
    label: 'Hyphenation of non- prefix compounds',
    applicabilityPattern: '\\bnon-?(?:contrast|enhancing|specific|obstructive|invasive|calcified|displaced|dilated|occlusive|communicating|functioning|malignant|infectious|traumatic|vascular|visuali[sz]ed|tender|thickened|cirrhotic|homogen(?:eous|ous)|dependent|reducible)\\w*\\b',
    question: {
      type: 'choice',
      instructions: 'Are non- prefix modifiers written hyphenated (non-contrast, non-enhancing, non-specific, non-obstructive) or closed solid (noncontrast, nonenhancing, nonspecific, nonobstructive)?',
      criteria: {
        hyphenated: 'Uses a hyphen after "non" (non-contrast, non-enhancing, non-specific).',
        closed: 'Writes "non" as a solid closed word (noncontrast, nonenhancing, nonspecific).',
        mixed: 'Mixes hyphenated and closed non- compounds.',
      },
    },
    choiceRules: {
      hyphenated: 'Hyphenate non- compounds (e.g., non-contrast, non-enhancing, non-specific, non-obstructive).',
      closed: 'Write non- compounds closed without a hyphen (e.g., noncontrast, nonenhancing, nonspecific, nonobstructive).',
    },
  },
  {
    id: 'compound_modifier_hyphenation',
    category: 'spelling_language',
    label: 'Hyphenation of pre-noun compound modifiers',
    applicabilityPattern: '\\b(?:well|ill|poorly|sharply|thick|thin|low|high|left|right|fluid|gas|fat|soft|wide|narrow|long|short|smooth|broad)[-\\s](?:defined|circumscribed|marginated|walled|grade|attenuating|signal|intensity|echoic|sided|filled|containing|based|necked|standing|term|segment|axis|spaced|enhancing|tapered)\\b',
    question: {
      type: 'choice',
      instructions: 'Are attributive compound modifiers before nouns hyphenated (well-defined lesion, thick-walled cyst, low-grade tear) or left open (well defined lesion, thick walled cyst)?',
      criteria: {
        hyphenated: 'Hyphenates compound modifiers before nouns (well-defined, ill-defined, thick-walled, left-sided).',
        open: 'Leaves compound modifiers open without hyphens (well defined, ill defined, thick walled).',
        mixed: 'Mixes hyphenated and unhyphenated compound modifiers.',
      },
    },
    choiceRules: {
      hyphenated: 'Hyphenate attributive compound modifiers before nouns (e.g., well-defined, ill-defined, thick-walled, low-grade).',
      open: 'Keep compound modifiers open without hyphens (e.g., well defined, ill defined, thick walled).',
    },
  },
  {
    id: 'followup_hyphenation',
    category: 'spelling_language',
    label: 'Follow-up hyphenation (noun/adjective)',
    applicabilityPattern: '\\bfollow[-\\s]?up\\b',
    question: {
      type: 'choice',
      instructions: 'When used as a noun or adjective, is follow-up hyphenated ("follow-up scan"), two words ("follow up scan"), or one word ("followup")?',
      criteria: {
        hyphenated: 'Writes "follow-up" with a hyphen as noun or modifier.',
        two_word: 'Writes "follow up" as two separate words even as noun/modifier.',
        one_word: 'Writes "followup" closed as a single word.',
      },
    },
    choiceRules: {
      hyphenated: 'Hyphenate "follow-up" when used as a noun or adjective; keep "follow up" open as a verb.',
      two_word: 'Write "follow up" as two words without a hyphen.',
      one_word: 'Write "followup" as a single closed word.',
    },
  },
  {
    id: 'prefix_anatomical_hyphenation',
    category: 'spelling_language',
    label: 'Hyphenation of anatomical/temporal prefixes',
    applicabilityPattern: '\\b(?:intra|extra|multi|sub|post|pre|peri|para|supra|infra|retro|inter)-?(?:abdominal|axial|planar|lobar|hepatic|renal|parenchymal|dural|arachnoid|articular|medullary|cortical|optimal|contrast|operative|procedural|treatment|menopausal|partum|natal|rectal|lesional|focal|nodular|septal|peritoneal|pleural|capsular|vertebral|tentorial|sellar|diaphragmatic)\\b',
    question: {
      type: 'choice',
      instructions: 'Are prefix+root terms like intra-abdominal, extra-axial, multi-planar, post-operative, pre-contrast hyphenated or closed solid (intraabdominal, extraaxial, multiplanar, postoperative, precontrast)?',
      criteria: {
        hyphenated: 'Consistently hyphenates (intra-abdominal, extra-axial, multi-planar, post-contrast, pre-contrast).',
        closed: 'Consistently writes closed solid words (intraabdominal, extraaxial, multiplanar, postcontrast, precontrast).',
        mixed: 'Mixes hyphenated and closed prefix forms.',
      },
    },
    choiceRules: {
      hyphenated: 'Hyphenate anatomical and temporal prefix compounds (e.g., intra-abdominal, extra-axial, multi-planar, pre-contrast, post-operative).',
      closed: 'Write anatomical and temporal prefix compounds solid without hyphens (e.g., intraabdominal, extraaxial, multiplanar, precontrast, postoperative).',
    },
  },
  {
    id: 'noncontrast_terminology',
    category: 'spelling_language',
    label: 'Non-contrast study descriptor term',
    applicabilityPattern: '\\b(?:non-?contrast|unenhanced|plain\\s+(?:ct|mri|scan|study|images?|phase|series)|ncct|ncect)\\b',
    question: {
      type: 'choice',
      instructions: 'Which descriptor is preferred when stating a scan or series lacks IV contrast?',
      criteria: {
        non_contrast: 'Uses "non-contrast" or "noncontrast" (or NCCT).',
        unenhanced: 'Uses "unenhanced" (formal RSNA/RCR preference).',
        plain: 'Uses "plain" (e.g., "plain CT brain", "plain scan").',
        mixed: 'Uses two or more of these terms interchangeably.',
      },
    },
    choiceRules: {
      non_contrast: 'Use "non-contrast" (matching hyphenation rule) rather than "plain" for scans without IV contrast.',
      unenhanced: 'Use "unenhanced" rather than "plain" when describing images without contrast.',
      plain: 'Retain "plain" for non-contrast studies when dictated (e.g., "Plain CT brain").',
    },
  },

  // =========================================================================
  // 2. CASING & TYPOGRAPHY (22 traits)
  // =========================================================================
  {
    id: 'study_title_casing',
    category: 'typography_structure',
    label: 'Study title casing',
    question: {
      type: 'choice',
      instructions: 'What letter casing is used for the top-line study/examination title (e.g., CT BRAIN vs CT Brain vs CT brain)?',
      criteria: {
        all_caps: 'Entire study title in uppercase (e.g., CT BRAIN, MRI LUMBAR SPINE).',
        title_case: 'Title Case capitalization (e.g., CT Brain, MRI Lumbar Spine).',
        sentence_case: 'Sentence case after modality acronym (e.g., CT brain, MRI lumbar spine).',
      },
    },
    choiceRules: {
      all_caps: 'Write the study/examination title in ALL CAPS (e.g., MRI BRAIN WITH CONTRAST).',
      title_case: 'Write the study/examination title in Title Case (e.g., MRI Brain with Contrast).',
      sentence_case: 'Write the study/examination title in sentence case keeping acronyms uppercase (e.g., MRI brain with contrast).',
    },
  },
  {
    id: 'study_title_has_prefix_label',
    category: 'typography_structure',
    label: 'Study title includes prefix label',
    question: {
      type: 'noul',
      instructions: 'Does the study title begin with an explicit field label such as "EXAM:", "EXAMINATION:", "STUDY:", "INVESTIGATION:", or "MODALITY:"?',
      criteria: {
        true_description: 'Title line is prefixed with a label (e.g., "EXAMINATION: CT Chest", "STUDY: MRI Brain").',
        false_description: 'Title line states the exam name directly with no prefix label (e.g., "CT CHEST").',
      },
    },
    yesRule: 'Prefix the study title with a label (e.g., "EXAMINATION:" or "STUDY:").',
    noRule: 'Write the study title directly without a prefix label like "EXAM:" or "STUDY:".',
  },
  {
    id: 'headings_all_caps',
    category: 'typography_structure',
    label: 'Major section headings in ALL CAPS',
    question: {
      type: 'noul',
      instructions: 'Are major section headings (such as CLINICAL INDICATION, TECHNIQUE, COMPARISON, FINDINGS, IMPRESSION) formatted in ALL CAPS?',
      criteria: {
        true_description: 'Major section headings are all uppercase (e.g., FINDINGS, IMPRESSION, TECHNIQUE).',
        false_description: 'Major section headings use Title Case or Sentence case (e.g., Findings, Impression).',
      },
    },
    yesRule: 'Format all major section headings in ALL CAPS (e.g., TECHNIQUE, FINDINGS, IMPRESSION).',
    noRule: 'Format major section headings in Title Case rather than ALL CAPS (e.g., Technique, Findings, Impression).',
  },
  {
    id: 'headings_have_colon',
    category: 'typography_structure',
    label: 'Major section headings end with colon',
    question: {
      type: 'noul',
      instructions: 'Do major section headings terminate with a colon (e.g., "FINDINGS:" or "Technique:")?',
      criteria: {
        true_description: 'Major section headings consistently end with a colon.',
        false_description: 'Major section headings stand without a trailing colon.',
      },
    },
    yesRule: 'End every major section heading with a colon (e.g., FINDINGS:, IMPRESSION:).',
    noRule: 'Omit trailing colons on major section headings (e.g., FINDINGS, IMPRESSION).',
  },
  {
    id: 'headings_blank_line_before',
    category: 'typography_structure',
    label: 'Blank line separating major sections',
    question: {
      type: 'noul',
      instructions: 'Is there a blank line separating consecutive major sections (e.g., blank line before FINDINGS and before IMPRESSION)?',
      criteria: {
        true_description: 'Reports insert an empty line between major sections for visual separation.',
        false_description: 'Sections stack tightly on consecutive single newlines without blank lines.',
      },
    },
    yesRule: 'Insert a blank line before each major section heading.',
    noRule: 'Keep major sections separated by a single newline without blank lines.',
  },
  {
    id: 'headings_markdown_formatting',
    category: 'typography_structure',
    label: 'Section heading emphasis syntax',
    question: {
      type: 'choice',
      instructions: 'What visual emphasis markup is applied to major section headings in the text?',
      criteria: {
        bold_markdown: 'Wrapped in bold markers (e.g., **FINDINGS:**).',
        markdown_hashes: 'Prefixed with Markdown heading hashes (e.g., ## FINDINGS).',
        plain_text: 'Plain unformatted text with no bold/hash/underline markup.',
      },
    },
    choiceRules: {
      bold_markdown: 'Bold major section headings using Markdown **...** markers.',
      markdown_hashes: 'Format major section headings as Markdown headers (e.g., ## FINDINGS).',
      plain_text: 'Output major section headings as plain text without bold or Markdown heading hashes.',
    },
  },
  {
    id: 'organ_subheading_casing',
    category: 'typography_structure',
    label: 'Organ/structure subheading casing',
    applicabilityPattern: '(?:^|\\n)\\s*(?:\\*{0,2})?(?:liver|brain|lungs?|heart|kidneys?|spleen|pancreas|gallbladder|uterus|ovaries|prostate|thyroid|bones?|spine|alignment|discs?|calvarium|mediastinum|pleura|bowel|bladder|adrenals?|aorta|cerebral|posterior\\s+fossa|ventricles?|soft\\s+tissues?|airways?|lymph\\s+nodes?)\\b',
    question: {
      type: 'choice',
      instructions: 'What casing is used for organ or anatomical subheadings inside Findings (ignoring major section headers)?',
      criteria: {
        all_caps: 'Uppercase organ labels (e.g., LIVER:, KIDNEYS:, POSTERIOR FOSSA:).',
        title_case: 'Title Case organ labels (e.g., Liver:, Posterior Fossa:).',
        sentence_case: 'Sentence case organ labels (e.g., Liver and biliary tree:).',
        none: 'No explicit organ subheadings; Findings are pure prose paragraphs.',
      },
    },
    choiceRules: {
      all_caps: 'Format organ/anatomical subheadings inside Findings in ALL CAPS (e.g., LIVER:, SPLEEN:).',
      title_case: 'Format organ/anatomical subheadings inside Findings in Title Case (e.g., Liver:, Posterior Fossa:).',
      sentence_case: 'Format organ/anatomical subheadings inside Findings in sentence case.',
      none: 'Write Findings as flowing prose without labeled organ subheadings.',
    },
  },
  {
    id: 'organ_subheading_delimiter',
    category: 'typography_structure',
    label: 'Organ subheading punctuation delimiter',
    applicabilityPattern: '(?:^|\\n)\\s*(?:\\*{0,2})?[A-Za-z][A-Za-z /&,-]{2,28}(?:\\*{0,2})?\\s*[:\\-–.]',
    question: {
      type: 'choice',
      instructions: 'What punctuation character follows an organ/anatomical subheading label inside Findings?',
      criteria: {
        colon: 'Colon after label (e.g., "Liver: Normal size...").',
        dash: 'Hyphen or dash after label (e.g., "Liver - Normal size...").',
        period: 'Period after label (e.g., "Liver. Normal size...").',
        none: 'No trailing punctuation after the organ label.',
      },
    },
    choiceRules: {
      colon: 'Follow each organ subheading with a colon (e.g., Liver: ...).',
      dash: 'Separate each organ subheading from text with a spaced dash (e.g., Liver - ...).',
      period: 'End each organ subheading with a period (e.g., Liver. ...).',
      none: 'Do not place punctuation after standalone organ subheadings.',
    },
  },
  {
    id: 'organ_subheading_inline_vs_block',
    category: 'typography_structure',
    label: 'Organ subheading inline vs next-line layout',
    applicabilityPattern: '(?:^|\\n)\\s*(?:\\*{0,2})?(?:liver|brain|lungs?|heart|kidneys?|spleen|pancreas|gallbladder|uterus|prostate|thyroid|spine|mediastinum|pleura|bowel|bladder|adrenals?)\\b',
    question: {
      type: 'choice',
      instructions: 'When organ subheadings are used, does descriptive text start on the same line or on the next line beneath the label?',
      criteria: {
        inline_same_line: 'Text starts immediately after the label on the same line (e.g., "Liver: Normal.").',
        block_next_line: 'Label sits alone on one line; text begins on the following line.',
        mixed: 'Uses inline labels for short normals and next-line blocks for long descriptions.',
      },
    },
    choiceRules: {
      inline_same_line: 'Start each organ description inline on the same line after its subheading.',
      block_next_line: 'Place each organ subheading on its own line and start its description on the next line.',
    },
  },
  {
    id: 'body_line_break_style',
    category: 'typography_structure',
    label: 'Findings body layout structure',
    question: {
      type: 'choice',
      instructions: 'How are individual statements arranged visually inside the Findings body?',
      criteria: {
        one_organ_per_line: 'Short structured lines, one organ or region per line.',
        grouped_paragraphs: 'Continuous prose grouped into one or more narrative paragraphs.',
        bullet_list: 'Findings rendered as a bulleted list.',
        numbered_items: 'Findings rendered as numbered list entries.',
      },
    },
    choiceRules: {
      one_organ_per_line: 'Put each organ or anatomical region on its own separate line in Findings.',
      grouped_paragraphs: 'Format Findings as continuous narrative prose paragraphs.',
      bullet_list: 'Format individual Findings statements as bullet points.',
      numbered_items: 'Format Findings statements as a numbered list.',
    },
  },
  {
    id: 'sentence_terminal_periods',
    category: 'typography_structure',
    label: 'Terminal periods on finding lines',
    question: {
      type: 'choice',
      instructions: 'Do individual finding lines or telegraphic statements end with a period (full stop)?',
      criteria: {
        always_periods: 'Almost every sentence and standalone line ends with a period.',
        omits_on_short_lines: 'Full sentences carry periods, while short label-like entries omit them.',
        never_periods: 'Standalone finding lines consistently omit terminal periods.',
      },
    },
    choiceRules: {
      always_periods: 'End every finding sentence and standalone line with a period.',
      omits_on_short_lines: 'Use periods on complete sentences, omitting them on brief label-value lines.',
      never_periods: 'Omit terminal periods at the end of standalone finding lines.',
    },
  },
  {
    id: 'bullet_symbol_style',
    category: 'typography_structure',
    label: 'Bullet list marker character',
    applicabilityPattern: '(?:^|\\n)\\s*(?:[-*•‣◦▪]|→|->)\\s+\\S',
    question: {
      type: 'choice',
      instructions: 'When bullet points appear in the report, which marker character is used?',
      criteria: {
        hyphen: 'ASCII hyphen/dash ("- ").',
        bullet_dot: 'Unicode bullet dot ("• ").',
        asterisk: 'Asterisk ("* ").',
        arrow: 'Arrow symbol ("→ " or "-> ").',
      },
    },
    choiceRules: {
      hyphen: 'Use hyphen markers ("- ") for bulleted lists.',
      bullet_dot: 'Use Unicode bullet dots ("• ") for bulleted lists.',
      asterisk: 'Use asterisk markers ("* ") for bulleted lists.',
      arrow: 'Use arrow markers ("→ ") for bulleted lists.',
    },
  },
  {
    id: 'findings_numbering_style',
    category: 'typography_structure',
    label: 'List numbering style inside Findings',
    question: {
      type: 'choice',
      instructions: 'Inside the Findings body ONLY (excluding Impression), how are ordered items numbered when present?',
      criteria: {
        arabic_dot: 'Arabic numerals with period (1., 2., 3.).',
        arabic_paren: 'Arabic numerals with parenthesis (1), 2), 3)).',
        roman_or_alpha: 'Roman numerals or letters (I., II. or a), b)).',
        unnumbered: 'Findings items are not numbered.',
      },
    },
    choiceRules: {
      arabic_dot: 'Number items inside Findings using Arabic numerals with a period (1., 2., 3.).',
      arabic_paren: 'Number items inside Findings using Arabic numerals with a closing parenthesis (1), 2), 3)).',
      roman_or_alpha: 'Use Roman numerals or letters for ordered sub-items inside Findings.',
      unnumbered: 'Do not number items inside the Findings section.',
    },
  },
  {
    id: 'arrow_notation_usage',
    category: 'typography_structure',
    label: 'Inline arrow notation for causal/linked findings',
    question: {
      type: 'noul',
      instructions: 'Does the report use inline arrows (→, ->, =>) to connect findings to consequences, locations, or progressions (e.g., "disc bulge → root compression")?',
      criteria: {
        true_description: 'Uses inline arrows to link related findings, causes, or progression.',
        false_description: 'Expresses links in words ("causing", "leading to", "with") rather than arrows.',
      },
    },
    yesRule: 'Use inline arrow symbols (→) to connect linked findings and consequences concisely where appropriate.',
    noRule: 'Avoid inline arrow symbols; express causal links in words (e.g., "causing", "resulting in").',
  },
  {
    id: 'slash_abbreviation_packing',
    category: 'typography_structure',
    label: 'Clinical slash-packed shorthand abbreviations',
    question: {
      type: 'noul',
      instructions: 'Does the report rely on compact slash-packed shorthand such as B/L, c/o, k/c/o, h/o, s/p, r/o, w/o, f/u instead of spelling the phrases out?',
      criteria: {
        true_description: 'Frequently uses slash shorthand (B/L, k/c/o, h/o, s/p, r/o, w/o, f/u).',
        false_description: 'Spells phrases out cleanly (bilateral, known case of, history of, status post, rule out).',
      },
    },
    yesRule: 'Preserve compact clinical slash shorthand when dictated (e.g., B/L, k/c/o, h/o, s/p, f/u).',
    noRule: 'Expand slash-packed shorthand into full words (e.g., bilateral, known case of, history of, status post, rule out, follow-up).',
  },
  {
    id: 'abbreviations_with_periods',
    category: 'typography_structure',
    label: 'Internal periods in standard medical acronyms',
    applicabilityPattern: '\\b(?:i\\.?v|i\\.?m|a\\.?p|p\\.?a|c\\.?t|m\\.?r\\.?i?|u\\.?s\\.?g?|n\\.?c\\.?c\\.?t|c\\.?e\\.?c\\.?t|h\\.?r\\.?c\\.?t|c\\.?s\\.?f|r\\.?b\\.?c|w\\.?b\\.?c)\\.?(?=\\s|[,;:)\\]]|$)',
    question: {
      type: 'choice',
      instructions: 'Do standard uppercase acronyms (IV, IM, AP, PA, CT, MRI, USG, CSF) omit internal periods or retain them (I.V., A.P., P.A.)?',
      criteria: {
        no_periods: 'Omits internal periods (IV, IM, AP, PA, CT, MRI, CSF).',
        with_periods: 'Retains internal periods (I.V., I.M., A.P., P.A., C.T.).',
        mixed: 'Mixes dotted and undotted forms of acronyms.',
      },
    },
    choiceRules: {
      no_periods: 'Write standard medical acronyms without internal periods (e.g., IV, IM, AP, PA, CT, MRI, CSF).',
      with_periods: 'Retain internal periods in medical acronyms as dictated (e.g., I.V., A.P., P.A.).',
    },
  },
  {
    id: 'latin_abbrev_punctuation',
    category: 'typography_structure',
    label: 'Latin abbreviation punctuation (e.g., i.e., vs.)',
    applicabilityPattern: '\\b(?:e\\.?g|i\\.?e|vs|versus|etc|viz|approx)\\.?(?=\\s|[,;:)\\]]|$)',
    question: {
      type: 'choice',
      instructions: 'How are Latin abbreviations (e.g., i.e., vs., etc.) punctuated in prose?',
      criteria: {
        dotted_with_comma: 'Uses periods and trailing comma for e.g., / i.e., (and dotted vs.).',
        dotted_no_comma: 'Uses periods without trailing comma (e.g. / i.e. / vs.).',
        undotted: 'Omits periods (eg, ie, vs, etc).',
        spelled_out: 'Spells them out (for example, that is, versus).',
      },
    },
    choiceRules: {
      dotted_with_comma: 'Format Latin abbreviations with periods and a trailing comma (e.g., i.e., and vs.).',
      dotted_no_comma: 'Format Latin abbreviations with periods and no trailing comma (e.g. / i.e. / vs.).',
      undotted: 'Write Latin abbreviations without periods (eg, ie, vs).',
      spelled_out: 'Spell out Latin abbreviations (e.g., "for example", "that is", "versus").',
    },
  },
  {
    id: 'abbreviation_expansion_habit',
    category: 'typography_structure',
    label: 'First-use abbreviation expansion habit',
    question: {
      type: 'choice',
      instructions: 'How does the report handle domain-specific abbreviations (e.g., IHBRD, MPD, VUJ, CBD, IVC, SAH, SDH, DVT, PE)?',
      criteria: {
        expand_first_use: 'Defines abbreviations on first mention (e.g., "common bile duct (CBD)").',
        abbrev_only: 'Uses standard radiology acronyms directly without expanding them.',
        spell_out: 'Mostly spells anatomical/pathological terms out without acronyms.',
      },
    },
    choiceRules: {
      expand_first_use: 'Expand non-trivial radiology acronyms on first mention with the abbreviation in parentheses.',
      abbrev_only: 'Use standard radiology acronyms directly (e.g., CBD, IHBRD, IVC, MPD) without expanding them.',
      spell_out: 'Spell out anatomical and pathological terms in full rather than using acronyms.',
    },
  },
  {
    id: 'parenthetical_density',
    category: 'typography_structure',
    label: 'Frequency of parenthetical inline asides',
    question: {
      type: 'score',
      instructions: 'Rate how frequently inline parentheses (...) are used for secondary descriptors, measurements, side notes, or reference values.',
      criteria: [
        'None: avoids parentheses almost completely.',
        'Rare: occasional single parenthetical note per report.',
        'Moderate: a few parenthetical clarifications across sections.',
        'Frequent: heavy use of inline parentheses for measurements, HU, phases, or qualifiers.',
      ],
    },
    scoreRules: [
      'Avoid inline parentheses; integrate qualifiers directly into clauses.',
      'Use parentheses sparingly, only for essential identifiers or alternate names.',
      'Use concise parenthetical notes where helpful for measurements or brief clarifications.',
      'Place secondary descriptors, attenuation values, and clarifying details concisely in parentheses.',
    ],
  },
  {
    id: 'mri_sequence_casing',
    category: 'typography_structure',
    label: 'MRI pulse sequence notation',
    applicabilityPattern: '\\b(?:t1|t2|pd)[\\s-]?(?:w|wi|weighted)?\\b|\\b(?:flair|dwi|swi|stir|gre|mprage|fiesta|ciss)\\b',
    question: {
      type: 'choice',
      instructions: 'How are MRI T1/T2 pulse sequences written?',
      criteria: {
        t1w_upper: 'Compact uppercase acronym with W/WI suffix (T1W, T2W, T1WI, T2WI, PDW).',
        t1_weighted_hyphen: 'Hyphenated full descriptor (T1-weighted, T2-weighted).',
        t1_bare_upper: 'Bare signal prefix without W/weighted (T1 hyperintense, T2 hypointense).',
        mixed: 'Mixes T1W/T2W, T1-weighted, and bare T1/T2 forms.',
      },
    },
    choiceRules: {
      t1w_upper: 'Write MRI sequences with compact uppercase W suffix (e.g., T1W, T2W, FLAIR, DWI).',
      t1_weighted_hyphen: 'Write MRI sequences as hyphenated adjectives (e.g., T1-weighted, T2-weighted).',
      t1_bare_upper: 'Use bare T1/T2 labels for signal descriptors (e.g., T1 hypointense, T2 hyperintense).',
    },
  },
  {
    id: 'dash_character_style',
    category: 'typography_structure',
    label: 'Prose dash glyph style',
    applicabilityPattern: '\\s(?:-|–|—|--)\\s',
    question: {
      type: 'choice',
      instructions: 'When a spaced dash separates clauses or labels in prose (excluding numeric ranges), which glyph is used?',
      criteria: {
        hyphen_minus: 'ASCII hyphen-minus with spaces (" - ").',
        en_dash: 'Unicode en-dash with spaces (" – ").',
        em_dash: 'Unicode em-dash (" — " or "—").',
        double_hyphen: 'Double ASCII hyphen (" -- ").',
      },
    },
    choiceRules: {
      hyphen_minus: 'Use a spaced ASCII hyphen (" - ") for prose breaks or label separators.',
      en_dash: 'Use a spaced en-dash (" – ") for prose breaks or label separators.',
      em_dash: 'Use an em-dash ("—") for parenthetical prose breaks.',
      double_hyphen: 'Use double hyphens (" -- ") where prose dashes are dictated.',
    },
  },
  {
    id: 'laterality_shorthand',
    category: 'typography_structure',
    label: 'Laterality notation (spelled out vs abbreviated)',
    applicabilityPattern: '\\b(?:right|left|bilateral|b/l|(?:rt|lt|bilat)\\.?)(?=\\s|[,;:)\\]-]|$)',
    question: {
      type: 'choice',
      instructions: 'How are right, left, and bilateral expressed in findings text?',
      criteria: {
        spelled_out: 'Spells out "right", "left", and "bilateral".',
        abbrev_rt_lt: 'Uses "Rt", "Lt", and "B/L" (or "Bilat").',
        abbrev_r_l: 'Uses single-letter "R"/"L" shorthand.',
        mixed: 'Mixes spelled-out words and abbreviated laterality.',
      },
    },
    choiceRules: {
      spelled_out: 'Always spell out "right", "left", and "bilateral" in full.',
      abbrev_rt_lt: 'Use "Rt", "Lt", and "B/L" laterality abbreviations.',
      abbrev_r_l: 'Use compact "R"/"L" laterality abbreviations where unambiguous.',
    },
  },

  // =========================================================================
  // 3. MEASUREMENTS, UNITS & QUANTITATIVE NOTATION (20 traits)
  // =========================================================================
  {
    id: 'dimension_separator',
    category: 'measurements_units',
    label: 'Multi-dimensional measurement separator',
    applicabilityPattern: '\\d+(?:\\.\\d+)?\\s*(?:×|x|by)\\s*\\d',
    question: {
      type: 'choice',
      instructions: 'Which separator connects multi-planar dimensions (e.g., 4.2 × 3.1 cm vs 4.2 x 3.1 cm vs 4.2 X 3.1 cm vs 4.2 by 3.1 cm)?',
      criteria: {
        times_symbol: 'Uses Unicode multiplication sign (×).',
        lowercase_x: 'Uses lowercase letter x.',
        uppercase_x: 'Uses uppercase letter X.',
        by_word: 'Uses the word "by".',
      },
    },
    choiceRules: {
      times_symbol: 'Use the Unicode multiplication sign (×) between dimensions (e.g., 4.2 × 3.1 cm).',
      lowercase_x: 'Use lowercase "x" between dimensions (e.g., 4.2 x 3.1 cm).',
      uppercase_x: 'Use uppercase "X" between dimensions (e.g., 4.2 X 3.1 cm).',
      by_word: 'Use the word "by" between dimensions (e.g., 4.2 by 3.1 cm).',
    },
  },
  {
    id: 'dimension_separator_spacing',
    category: 'measurements_units',
    label: 'Spaces around dimension separator',
    applicabilityPattern: '\\d+(?:\\.\\d+)?\\s*(?:×|x)\\s*\\d',
    question: {
      type: 'choice',
      instructions: 'Are spaces placed on both sides of the x or × separator ("4.2 × 3.1") or omitted ("4.2x3.1")?',
      criteria: {
        spaced: 'Single space on both sides of x/× (e.g., 4.2 × 3.1, 4.2 x 3.1).',
        tight: 'No spaces around x/× (e.g., 4.2x3.1, 4.2×3.1).',
        mixed: 'Mixes spaced and tight dimension separators.',
      },
    },
    choiceRules: {
      spaced: 'Put a single space on both sides of dimension separators (e.g., 4.2 × 3.1 cm).',
      tight: 'Omit spaces around dimension separators (e.g., 4.2x3.1 cm).',
    },
  },
  {
    id: 'space_before_unit',
    category: 'measurements_units',
    label: 'Space between number and measurement unit',
    applicabilityPattern: '\\d\\s*(?:%|(?:mm|cm|m|ml|cc|hu|mgy|gy|ms|sec|s|hz|khz|mhz|kg|mg)\\b)',
    question: {
      type: 'noul',
      instructions: 'Is there a space between numeric values and units like mm, cm, mL, HU, or mGy (e.g., "12 mm" vs "12mm")?',
      criteria: {
        true_description: 'Places a space before units (e.g., 12 mm, 4.5 cm, 40 HU, 100 mL).',
        false_description: 'Attaches units directly to digits with no space (e.g., 12mm, 4.5cm, 40HU).',
      },
    },
    yesRule: 'Always insert a single space between numeric values and measurement units (e.g., 12 mm, 4.5 cm, 45 HU, 30 mL).',
    noRule: 'Attach measurement units directly to numbers without a space (e.g., 12mm, 4.5cm, 45HU).',
  },
  {
    id: 'unit_repetition_in_dimensions',
    category: 'measurements_units',
    label: 'Unit written once at end vs repeated per axis',
    applicabilityPattern: '\\d+(?:\\.\\d+)?\\s*(?:cm|mm)?\\s*(?:×|x|by)\\s*\\d+(?:\\.\\d+)?\\s*(?:cm|mm)',
    question: {
      type: 'choice',
      instructions: 'In 2D/3D sizes, is the unit written once at the end or repeated per axis?',
      criteria: {
        once_at_end: 'Once at end (4.2 × 3.1 cm).',
        per_dimension: 'Repeated per axis (4.2 cm × 3.1 cm).',
        mixed: 'Mixes both forms.',
      },
    },
    choiceRules: {
      once_at_end: 'State the measurement unit once after the final dimension (e.g., 4.2 × 3.1 × 2.5 cm).',
      per_dimension: 'Repeat the unit after each dimension axis (e.g., 4.2 cm × 3.1 cm).',
    },
  },
  {
    id: 'dimension_plane_labeling',
    category: 'measurements_units',
    label: 'Anatomical plane labels on 2D/3D measurements',
    applicabilityPattern: '\\d+(?:\\.\\d+)?\\s*(?:×|x|by)\\s*\\d',
    question: {
      type: 'choice',
      instructions: 'Do multi-dimensional measurements specify anatomical axes/planes (AP, TR, CC, ML, transverse, craniocaudal, short axis) or list bare dimensions?',
      criteria: {
        unlabeled: 'Bare numbers without plane tags (e.g., "measuring 4.2 × 3.1 cm").',
        labeled_ap_tr_cc: 'Labels orthogonal planes (e.g., "(AP × TR × CC)" or "CC × TR × AP").',
        labeled_axis_words: 'Specifies plane in words (e.g., "short-axis", "axial", "craniocaudal").',
      },
    },
    choiceRules: {
      unlabeled: 'Write multi-planar dimensions cleanly without adding unstated plane tags.',
      labeled_ap_tr_cc: 'Append dictated orthogonal plane labels to 3D measurements (e.g., AP × TR × CC).',
      labeled_axis_words: 'Label measurement planes descriptively (e.g., short-axis, craniocaudal, maximal axial).',
    },
  },
  {
    id: 'decimal_precision_cm',
    category: 'measurements_units',
    label: 'Decimal precision for centimeter values',
    applicabilityPattern: '\\d+(?:\\.\\d+)?\\s*cm\\b',
    question: {
      type: 'choice',
      instructions: 'How many decimal places are typically reported for centimeter (cm) measurements?',
      criteria: {
        one_decimal: 'Consistently one decimal place (e.g., 3.2 cm, 10.4 cm).',
        two_decimals: 'Frequently uses two decimal places (e.g., 3.24 cm, 10.12 cm).',
        whole_or_mixed: 'Mostly whole centimeters or freely mixes integers and decimals.',
      },
    },
    choiceRules: {
      one_decimal: 'Report centimeter measurements to one decimal place (e.g., 3.2 cm).',
      two_decimals: 'Preserve two decimal places for centimeter measurements when dictated.',
      whole_or_mixed: 'Preserve centimeter precision as dictated without forcing extra decimals.',
    },
  },
  {
    id: 'decimal_precision_mm',
    category: 'measurements_units',
    label: 'Decimal precision for millimeter values',
    applicabilityPattern: '\\d+(?:\\.\\d+)?\\s*mm\\b',
    question: {
      type: 'choice',
      instructions: 'Are millimeter (mm) measurements rounded to whole integers (e.g., 8 mm, 14 mm) or given with decimals (e.g., 8.4 mm)?',
      criteria: {
        whole_integers: 'Uses whole integers for mm values (e.g., 5 mm, 12 mm).',
        one_decimal: 'Frequently includes one decimal place in mm (e.g., 5.2 mm, 12.6 mm).',
        mixed: 'Uses decimals for tiny structures and whole integers for larger mm values.',
      },
    },
    choiceRules: {
      whole_integers: 'Report millimeter measurements as whole integers unless sub-millimeter precision is dictated.',
      one_decimal: 'Preserve one decimal place for millimeter measurements when dictated (e.g., 5.2 mm).',
    },
  },
  {
    id: 'leading_zero_decimals',
    category: 'measurements_units',
    label: 'Leading zero before decimal values (<1)',
    applicabilityPattern: '(?:^|[\\s(×x–-])0?\\.\\d+',
    question: {
      type: 'choice',
      instructions: 'Are decimal measurements smaller than 1 written with a leading zero (0.5 cm, 0.8 mm) or naked dot (.5 cm, .8 mm)?',
      criteria: {
        with_leading_zero: 'Always includes leading zero (0.5 cm, 0.8 mL).',
        omitted_leading_zero: 'Omits leading zero (.5 cm, .8 mL).',
        mixed: 'Inconsistently includes and omits leading zeros.',
      },
    },
    choiceRules: {
      with_leading_zero: 'Always include a leading zero before decimals under 1 (e.g., 0.5 cm, never .5 cm).',
      omitted_leading_zero: 'Omit leading zeros before decimals under 1 only if explicitly required (prefer safety: 0.5 cm).',
    },
  },
  {
    id: 'trailing_zero_on_integers',
    category: 'measurements_units',
    label: 'Trailing .0 on whole-number measurements',
    applicabilityPattern: '(?<![.\\d])\\d+(?:\\.0)?\\s*(?:cm|mm|ml|cc)\\b',
    question: {
      type: 'choice',
      instructions: 'On integer values, does the report drop trailing ".0" (e.g., 2 cm, 3 mm) or keep it (e.g., 2.0 cm, 3.0 mm)?',
      criteria: {
        drops_trailing_zero: 'Writes clean integers without ".0" (e.g., 2 cm, 3 mm).',
        keeps_dot_zero: 'Frequently includes trailing ".0" (e.g., 2.0 cm, 3.0 mm).',
        mixed: 'Sometimes includes and sometimes drops trailing ".0".',
      },
    },
    choiceRules: {
      drops_trailing_zero: 'Drop trailing ".0" on whole-number measurements (write 2 cm, not 2.0 cm).',
      keeps_dot_zero: 'Retain one decimal ".0" on whole-number centimeter values when dictated (e.g., 2.0 cm).',
    },
  },
  {
    id: 'small_lesion_unit_threshold',
    category: 'measurements_units',
    label: 'cm vs mm unit selection threshold',
    applicabilityPattern: '\\b(?:0?\\.[1-9]\\d*\\s*cm|[1-9]\\d?\\.?\\d*\\s*mm|[1-9]\\d?\\.?\\d*\\s*cm)\\b',
    question: {
      type: 'choice',
      instructions: 'How are linear lengths switched between mm and cm across sizes?',
      criteria: {
        mm_under_1cm: 'Uses mm for sub-centimeter (<10 mm) structures and cm for larger masses/organs.',
        always_mm: 'Reports nearly all lesion/node sizes in mm even >=10 mm (e.g., 24 mm, 38 mm).',
        always_cm: 'Reports even sub-centimeter lesions in decimal cm (e.g., 0.6 cm, 0.8 cm).',
        mixed: 'No consistent cm vs mm threshold.',
      },
    },
    choiceRules: {
      mm_under_1cm: 'Use mm for structures under 10 mm and cm for larger masses or organs (keep units uniform within one sentence).',
      always_mm: 'Prefer millimeters (mm) consistently for focal lesions, nodes, and small structures (including >=10 mm).',
      always_cm: 'Report linear lesion dimensions in centimeters (cm), including sub-centimeter values with leading zeros (e.g., 0.6 cm).',
    },
  },
  {
    id: 'approximate_measurement_prefix',
    category: 'measurements_units',
    label: 'Approximation qualifier before measurements',
    applicabilityPattern: '(?:measur|approx|about|nearly|~|roughly|around|\\d+(?:\\.\\d+)?\\s*(?:cm|mm))',
    question: {
      type: 'choice',
      instructions: 'How are estimated measurements introduced?',
      criteria: {
        approx_tilde_or_abbrev: 'Uses "~" or "approx." (e.g., "~3.2 cm", "approx. 14 mm").',
        approx_words: 'Uses words like "approximately", "about", or "nearly".',
        bare_measuring: 'States measurements directly without approximation qualifiers (e.g., "measuring 3.2 cm").',
      },
    },
    choiceRules: {
      approx_tilde_or_abbrev: 'Use "approx." or "~" when introducing approximate measurements as dictated.',
      approx_words: 'Use "approximately" (or "about") before approximate measurements rather than "~".',
      bare_measuring: 'State measurements directly (e.g., "measuring 3.2 cm") without adding approximation words unless dictated.',
    },
  },
  {
    id: 'range_separator_style',
    category: 'measurements_units',
    label: 'Numeric range separator style',
    applicabilityPattern: '\\d+(?:\\.\\d+)?\\s*(?:-|–|to)\\s*\\d+(?:\\.\\d+)?\\s*(?:mm|cm|hu|ml|cc|%|deg|°|sec|s|min|hr|days|wks|weeks|months|yrs|years|mgy)',
    question: {
      type: 'choice',
      instructions: 'How are numeric measurement or time ranges formatted (e.g., 10-15 mm vs 10–15 mm vs 10 to 15 mm)?',
      criteria: {
        hyphen: 'ASCII hyphen (10-15 mm).',
        en_dash: 'Tight Unicode en-dash (10–15 mm).',
        to_word: 'Spelled-out word "to" (10 to 15 mm).',
        mixed: 'Mixes dashes and "to" for ranges.',
      },
    },
    choiceRules: {
      hyphen: 'Format numeric ranges with an unspaced hyphen (e.g., 10-15 mm).',
      en_dash: 'Format numeric ranges with an unspaced en-dash (e.g., 10–15 mm).',
      to_word: 'Format numeric ranges using the word "to" (e.g., 10 to 15 mm).',
    },
  },
  {
    id: 'hu_notation_style',
    category: 'measurements_units',
    label: 'CT Hounsfield unit (HU) formatting',
    applicabilityPattern: '\\b(?:hu|hounsfield)\\b',
    question: {
      type: 'choice',
      instructions: 'How are CT attenuation measurements formatted?',
      criteria: {
        hu_caps_plain: 'Uppercase HU without sign prefix (e.g., "45 HU", "-15 HU").',
        hu_signed_or_plus: 'Includes explicit "+" sign for positive values (e.g., "+45 HU").',
        hounsfield_spelled: 'Spells out "Hounsfield units" (e.g., "45 Hounsfield units").',
        lowercase_hu: 'Uses lowercase "hu".',
      },
    },
    choiceRules: {
      hu_caps_plain: 'Write CT attenuation values with uppercase "HU" and minus sign only for negative numbers (e.g., 45 HU, -15 HU).',
      hu_signed_or_plus: 'Include explicit "+" or "-" signs with uppercase "HU" (e.g., +45 HU, -15 HU).',
      hounsfield_spelled: 'Spell out "Hounsfield units" on attenuation measurements.',
      lowercase_hu: 'Write Hounsfield unit symbol in lowercase "hu".',
    },
  },
  {
    id: 'volume_unit_preference',
    category: 'measurements_units',
    label: 'Volume unit (mL vs ml vs cc vs cm³)',
    applicabilityPattern: '\\b(?:ml|cc|cm3|cm³|mm3|mm³|cubic\\s*(?:cm|mm|centimet|millimet))\\b',
    question: {
      type: 'choice',
      instructions: 'Which unit symbol is used for fluid, organ, or lesion volumes?',
      criteria: {
        mL_mixed_case: 'SI preferred mixed-case "mL".',
        ml_lowercase: 'All-lowercase "ml".',
        cc: 'Legacy clinical "cc".',
        cubic_power: 'Superscript or alphanumeric cubic units (cm³, cm3, mm³, mm3).',
      },
    },
    choiceRules: {
      mL_mixed_case: 'Use SI mixed-case "mL" for volumes (not "cc" or "ml").',
      ml_lowercase: 'Use lowercase "ml" consistently for volumes.',
      cc: 'Use "cc" for volumes as dictated.',
      cubic_power: 'Use cubic units (cm³ or mm³) for solid/lesion volumes.',
    },
  },
  {
    id: 'angle_unit_style',
    category: 'measurements_units',
    label: 'Angle unit notation (°, degrees, deg)',
    applicabilityPattern: '(?:°|\\bdegrees?\\b|\\bdeg\\b|\\bangle\\b)',
    question: {
      type: 'choice',
      instructions: 'How are angular measurements (Cobb, alpha, acetabular, kyphosis, or callosal angles) denoted?',
      criteria: {
        degree_symbol: 'Uses degree symbol directly (e.g., 25°).',
        degrees_word: 'Spells out "degree(s)" (e.g., 25 degrees).',
        deg_abbrev: 'Uses abbreviated "deg" (e.g., 25 deg).',
      },
    },
    choiceRules: {
      degree_symbol: 'Format angular measurements with the degree symbol directly after the number (e.g., 25°).',
      degrees_word: 'Spell out "degrees" after angular measurements (e.g., 25 degrees).',
      deg_abbrev: 'Use "deg" for angular measurements.',
    },
  },
  {
    id: 'percentage_formatting',
    category: 'measurements_units',
    label: 'Percentage notation style',
    applicabilityPattern: '(?:%|\\bper\\s*cent\\b)',
    question: {
      type: 'choice',
      instructions: 'How are percentages (e.g., stenosis, ejection fraction, washout) formatted?',
      criteria: {
        symbol_tight: 'Percent sign attached with no space (70%).',
        symbol_spaced: 'Space before percent sign (70 %).',
        word: 'Spelled out as "percent" or "per cent" (70 percent).',
      },
    },
    choiceRules: {
      symbol_tight: 'Attach the percent symbol directly to numerals without a space (e.g., 70%).',
      symbol_spaced: 'Place a space before the percent symbol (e.g., 70 %).',
      word: 'Spell out "percent" after numerals (e.g., 70 percent).',
    },
  },
  {
    id: 'clock_face_format',
    category: 'measurements_units',
    label: 'Clock-face position notation',
    applicabilityPattern: '(?:o[\'’]?clock|o[\'’]?clk|\\b\\d{1,2}:(?:00|30)\\s*(?:position|loc))',
    question: {
      type: 'choice',
      instructions: 'How are clock-face locations (e.g., breast, prostate, anal canal, disc) formatted?',
      criteria: {
        lowercase_oclock: 'Writes lowercase "3 o\'clock position".',
        capitalized_oclock: 'Writes capitalized "3 O\'clock position".',
        colon_time: 'Writes clock-time style ("3:00 position" or "10:30").',
        abbrev_oclock: 'Uses abbreviated form (e.g., "3 o\'clk", "3 oc").',
      },
    },
    choiceRules: {
      lowercase_oclock: 'Format clock-face locations with lowercase "o\'clock" (e.g., "3 o\'clock position").',
      capitalized_oclock: 'Format clock-face locations with capitalized "O\'clock" (e.g., "3 O\'clock position").',
      colon_time: 'Format clock-face locations in colon notation (e.g., "3:00 position", "10:30").',
      abbrev_oclock: 'Preserve abbreviated clock-face notation when dictated.',
    },
  },
  {
    id: 'vertebral_level_separator',
    category: 'measurements_units',
    label: 'Spinal disc-level separator (hyphen vs slash)',
    applicabilityPattern: '\\b[ctl]\\d{1,2}\\s*(?:-|/|–|to)\\s*[ctls]?\\d{1,2}\\b',
    question: {
      type: 'choice',
      instructions: 'Which separator is used for spinal intervertebral disc levels (e.g., L4-L5 vs L4/L5 vs L4–L5 vs L4 to L5)?',
      criteria: {
        hyphen: 'ASCII hyphen (L4-L5 or L4-5).',
        slash: 'Forward slash (L4/L5 or L4/5).',
        en_dash: 'En-dash (L4–L5 or L4–5).',
        to_word: 'Word "to" (L4 to L5).',
      },
    },
    choiceRules: {
      hyphen: 'Use a hyphen for spinal disc levels (e.g., L4-L5, C5-C6).',
      slash: 'Use a forward slash for spinal disc levels (e.g., L4/5, C5/6).',
      en_dash: 'Use an en-dash for spinal disc levels (e.g., L4–L5, C5–C6).',
      to_word: 'Write spinal disc levels using "to" (e.g., L4 to L5).',
    },
  },
  {
    id: 'vertebral_level_letter_repeat',
    category: 'measurements_units',
    label: 'Repeated region prefix in spinal disc levels',
    applicabilityPattern: '\\b[ctl]\\d{1,2}\\s*(?:-|/|–)\\s*[ctls]?\\d{1,2}\\b',
    question: {
      type: 'choice',
      instructions: 'For same-region spinal disc levels, is the regional letter repeated (L4-L5, C5-C6) or omitted on the second vertebra (L4-5, C5-6)?',
      criteria: {
        repeated_prefix: 'Repeats the regional letter (L4-L5, C5-C6, T11-T12).',
        dropped_prefix: 'Drops the second regional letter (L4-5, C5-6, T11-12).',
      },
    },
    choiceRules: {
      repeated_prefix: 'Repeat the regional letter on both vertebrae of a disc level (e.g., L4-L5, C5-C6).',
      dropped_prefix: 'Omit the repeated regional letter on the second vertebra (e.g., L4-5, C5-6).',
    },
  },
  {
    id: 'segment_numeral_style',
    category: 'measurements_units',
    label: 'Anatomical segment/level numeral system',
    applicabilityPattern: '\\b(?:segments?|segs?\\.?|levels?)\\s+(?:(?:i{1,3}v?|vi{0,3})[ab]?|(?:10|[1-9])[ab]?)\\b',
    question: {
      type: 'choice',
      instructions: 'Are numbered anatomical segments or nodal stations (e.g., liver Couinaud segments, cervical lymph node levels) written in Roman or Arabic numerals?',
      criteria: {
        roman: 'Uses Roman numerals (Segment IVa, Segment VII, Level II).',
        arabic: 'Uses Arabic numerals (Segment 4a, Segment 7, Level 2).',
        mixed: 'Mixes Roman and Arabic numerals for anatomical segments/levels.',
      },
    },
    choiceRules: {
      roman: 'Use Roman numerals for Couinaud liver segments and nodal levels (e.g., Segment IVa, Level II).',
      arabic: 'Use Arabic numerals for Couinaud liver segments and nodal levels (e.g., Segment 4a, Level 2).',
    },
  },

  // =========================================================================
  // 4. DATES, METADATA & STRUCTURAL ARCHITECTURE (17 traits)
  // =========================================================================
  {
    id: 'includes_clinical_profile',
    category: 'typography_structure',
    label: 'Includes clinical indication/profile section',
    question: {
      type: 'noul',
      instructions: 'Does the report include an explicit Clinical Profile, Clinical Indication, Clinical History, or Indication section before Technique/Findings?',
      criteria: {
        true_description: 'Contains a dedicated section summarizing clinical history, symptoms, or exam indication.',
        false_description: 'Omits any clinical context section and starts directly at Technique or Findings.',
      },
    },
    yesRule: 'Include a dedicated clinical indication/profile section before Technique or Findings.',
    noRule: 'Omit the clinical profile/indication section unless explicitly dictated.',
  },
  {
    id: 'clinical_section_heading_label',
    category: 'typography_structure',
    label: 'Heading label for clinical context section',
    applicabilityPattern: '\\b(?:clinical\\s+(?:indication|profile|history|details|information)|indication|history|presenting\\s+complaints?)\\b',
    question: {
      type: 'choice',
      instructions: 'Which heading wording introduces the clinical context section?',
      criteria: {
        clinical_indication: 'Uses "CLINICAL INDICATION" or "INDICATION".',
        clinical_profile: 'Uses "CLINICAL PROFILE".',
        clinical_history: 'Uses "CLINICAL HISTORY" or "HISTORY".',
        clinical_details: 'Uses "CLINICAL DETAILS" or "CLINICAL INFORMATION".',
      },
    },
    choiceRules: {
      clinical_indication: 'Label the clinical context section "CLINICAL INDICATION".',
      clinical_profile: 'Label the clinical context section "CLINICAL PROFILE".',
      clinical_history: 'Label the clinical context section "CLINICAL HISTORY".',
      clinical_details: 'Label the clinical context section "CLINICAL DETAILS".',
    },
  },
  {
    id: 'includes_technique_section',
    category: 'typography_structure',
    label: 'Includes explicit Technique/Protocol section',
    question: {
      type: 'noul',
      instructions: 'Does the report contain a dedicated Technique, Protocol, Procedure, or Sequences section before Findings?',
      criteria: {
        true_description: 'Includes a distinct section documenting scan acquisition, contrast, sequences, or protocol.',
        false_description: 'Omits a separate Technique/Protocol section.',
      },
    },
    yesRule: 'Include a dedicated Technique/Protocol section describing acquisition parameters and contrast before Findings.',
    noRule: 'Omit a standalone Technique/Protocol section unless dictated.',
  },
  {
    id: 'technique_section_heading_label',
    category: 'typography_structure',
    label: 'Heading label for technical/protocol section',
    applicabilityPattern: '\\b(?:technique|protocol|procedure|acquisition|sequences?|scan\\s+parameters?)\\b',
    question: {
      type: 'choice',
      instructions: 'Which heading label introduces the imaging acquisition details?',
      criteria: {
        technique: 'Uses "TECHNIQUE".',
        protocol: 'Uses "PROTOCOL" or "SCAN PROTOCOL".',
        procedure: 'Uses "PROCEDURE".',
        sequences_or_params: 'Uses "SEQUENCES" or "PARAMETERS".',
      },
    },
    choiceRules: {
      technique: 'Label the acquisition details section "TECHNIQUE".',
      protocol: 'Label the acquisition details section "PROTOCOL".',
      procedure: 'Label the acquisition details section "PROCEDURE".',
      sequences_or_params: 'Label the acquisition details section "SEQUENCES" or "PARAMETERS".',
    },
  },
  {
    id: 'technique_detail_level',
    category: 'typography_structure',
    label: 'Granularity of Technique/Protocol details',
    applicabilityPattern: '\\b(?:technique|protocol|procedure|contrast|non-?contrast|unenhanced|ncct|cect|sequences?|flair|dwi|axial|coronal|sagittal)\\b',
    question: {
      type: 'score',
      instructions: 'Rate how granular the documented Technique/Protocol details are (phases, contrast volume/agent/flow rate, slice thickness, MRI sequences, reformats).',
      criteria: [
        'Minimal: modality/contrast status only (e.g., "Plain CT brain").',
        'Basic: lists imaging planes or basic sequence/phase names.',
        'Moderate: includes phases/sequences plus contrast agent or volume/slice thickness.',
        'Comprehensive: includes agent, concentration, volume, flow rate, timing, reformats, or dose.',
      ],
    },
    scoreRules: [
      'Keep the Technique line minimal (modality and contrast status only).',
      'State basic scan planes or primary phases/sequences in Technique.',
      'Document sequences/phases along with contrast volume, agent, or slice thickness when dictated.',
      'Document full acquisition protocol details including contrast agent, volume, flow rate, phase timing, and reformats.',
    ],
  },
  {
    id: 'radiation_dose_reported',
    category: 'typography_structure',
    label: 'Includes radiation dose metrics (CTDIvol/DLP)',
    applicabilityPattern: '\\b(?:ct|ncct|cect|hrct|ctpa|ctdi|dlp|mgy|msv|dap|fluoroscop|mammogra)\\b',
    question: {
      type: 'noul',
      instructions: 'Do CT, fluoroscopy, or radiographic reports explicitly document radiation dose parameters such as CTDIvol, DLP, mGy, mSv, or DAP?',
      criteria: {
        true_description: 'Includes numeric radiation dose metrics (e.g., CTDIvol, DLP, mGy, DAP).',
        false_description: 'Does not report radiation dose metrics.',
      },
    },
    yesRule: 'Include dictated radiation dose metrics (CTDIvol, DLP, mGy·cm, or DAP) in the Technique/dose line.',
    noRule: 'Do not add radiation dose metric fields unless explicitly dictated.',
  },
  {
    id: 'includes_comparison_section',
    category: 'typography_structure',
    label: 'Includes explicit Comparison/Prior Study section',
    question: {
      type: 'noul',
      instructions: 'Does the report include an explicit Comparison / Prior Study section (including stating "None" or "No prior studies available")?',
      criteria: {
        true_description: 'Contains a dedicated Comparison or Prior Study heading/line.',
        false_description: 'No dedicated Comparison section (priors omitted or only mentioned casually inline).',
      },
    },
    yesRule: 'Include an explicit COMPARISON line/section referencing prior study modality and date (or stating "None available").',
    noRule: 'Omit a standalone COMPARISON heading unless a prior study is dictated.',
  },
  {
    id: 'includes_limitations_note',
    category: 'typography_structure',
    label: 'Documents study/technical limitations explicitly',
    question: {
      type: 'noul',
      instructions: 'Does the report explicitly note technical or diagnostic limitations (e.g., motion artifact, suboptimal prep, limited non-contrast evaluation, beam hardening)?',
      criteria: {
        true_description: 'Contains a dedicated Limitations heading or explicit acquisition-limitation note.',
        false_description: 'Does not include a limitations statement.',
      },
    },
    yesRule: 'Document any dictated technical or diagnostic limitations explicitly (e.g., motion artefact, non-contrast study limit).',
    noRule: 'Do not add boilerplate technical limitation disclaimers when none are dictated.',
  },
  {
    id: 'date_format_style',
    category: 'typography_structure',
    label: 'Date formatting convention',
    applicabilityPattern: '(?:\\b\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\s+\\d{1,2}|\\b\\d{1,2}\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))',
    question: {
      type: 'choice',
      instructions: 'Which date format is used for study dates, prior comparisons, LMP/EDD, or addenda?',
      criteria: {
        dmy_numeric: 'Numeric day-first (DD/MM/YYYY or DD.MM.YYYY, e.g., 14/03/2026).',
        mdy_numeric: 'Numeric month-first (MM/DD/YYYY, e.g., 03/14/2026).',
        dmy_alpha: 'Written month, day first (e.g., 14 Mar 2026 or 14 March 2026).',
        mdy_alpha: 'Written month first (e.g., Mar 14, 2026 or March 14, 2026).',
        iso: 'ISO 8601 format (YYYY-MM-DD, e.g., 2026-03-14).',
      },
    },
    choiceRules: {
      dmy_numeric: 'Format dates numerically as DD/MM/YYYY (e.g., 14/03/2026).',
      mdy_numeric: 'Format dates numerically as MM/DD/YYYY (e.g., 03/14/2026).',
      dmy_alpha: 'Format dates with abbreviated/full month name, day first (e.g., 14 Mar 2026).',
      mdy_alpha: 'Format dates with month name first (e.g., Mar 14, 2026).',
      iso: 'Format dates in ISO 8601 format (YYYY-MM-DD).',
    },
  },
  {
    id: 'metadata_header_completeness',
    category: 'typography_structure',
    label: 'Patient/study header metadata block depth',
    question: {
      type: 'score',
      instructions: 'How much patient/study administrative metadata appears inside the report text before clinical content (name, ID/MRN, age/sex, referring doctor, study date, accession)?',
      criteria: [
        'None: starts directly with study title or findings without patient/admin fields.',
        'Minimal: 1–2 fields only (e.g., age/sex or date).',
        'Partial: 3–4 fields (e.g., name, age/sex, date, referrer).',
        'Full block: comprehensive demographics, ID/accession, referring clinician, and study date/time.',
      ],
    },
    scoreRules: [
      'Start directly with the study title or clinical content without a patient metadata block.',
      'Include only minimal header metadata (1–2 fields such as age/sex or date) when dictated.',
      'Include a concise patient/study metadata block with dictated demographics, date, and referrer.',
      'Include a full structured metadata header block containing all dictated patient, accession, referrer, and date/time fields.',
    ],
  },
  {
    id: 'findings_organization_order',
    category: 'typography_structure',
    label: 'Findings organizational sequence',
    question: {
      type: 'choice',
      instructions: 'How is the sequence of items inside Findings organized?',
      criteria: {
        anatomical_systematic: 'Fixed organ-by-organ or anatomical template order regardless of abnormality.',
        priority_abnormal_first: 'Leads immediately with primary/critical abnormal findings before secondary/normal structures.',
        mixed_abnormal_then_normal: 'Places abnormal paragraph first, then lists pertinent normal structures.',
        single_narrative: 'Focused single-paragraph narrative centered on the clinical question.',
      },
    },
    choiceRules: {
      anatomical_systematic: 'Organize Findings in a systematic anatomical/organ-by-organ sequence.',
      priority_abnormal_first: 'Lead Findings with the primary abnormal or critical finding before remaining structures.',
      mixed_abnormal_then_normal: 'Present main abnormal findings first, followed by pertinent normal structures.',
      single_narrative: 'Keep Findings in a single concise focused narrative addressing the indication.',
    },
  },
  {
    id: 'findings_section_heading_label',
    category: 'typography_structure',
    label: 'Heading label for main report body',
    question: {
      type: 'choice',
      instructions: 'Which heading label introduces the main body of imaging observations?',
      criteria: {
        findings: 'Uses "FINDINGS".',
        observations: 'Uses "OBSERVATIONS".',
        imaging_findings: 'Uses "IMAGING FINDINGS" or "RADIOLOGICAL FINDINGS".',
        no_heading: 'Omits a Findings heading and starts organ lines/prose directly.',
      },
    },
    choiceRules: {
      findings: 'Label the main observations section "FINDINGS".',
      observations: 'Label the main observations section "OBSERVATIONS".',
      imaging_findings: 'Label the main observations section "IMAGING FINDINGS" (or "RADIOLOGICAL FINDINGS" as dictated).',
      no_heading: 'Start organ descriptions directly without a "FINDINGS" heading.',
    },
  },
  {
    id: 'impression_section_heading_label',
    category: 'typography_structure',
    label: 'Heading label for summary/synthesis section',
    question: {
      type: 'choice',
      instructions: 'Which exact heading name introduces the diagnostic synthesis section (ignore casing, numbering, and content)?',
      criteria: {
        impression: 'Uses "IMPRESSION".',
        conclusion: 'Uses "CONCLUSION".',
        opinion: 'Uses "OPINION" or "RADIOLOGICAL OPINION".',
        summary: 'Uses "SUMMARY".',
        no_heading: 'Has no separate summary heading.',
      },
    },
    choiceRules: {
      impression: 'Use "IMPRESSION" as the diagnostic synthesis section heading.',
      conclusion: 'Use "CONCLUSION" as the diagnostic synthesis section heading.',
      opinion: 'Use "OPINION" as the diagnostic synthesis section heading.',
      summary: 'Use "SUMMARY" as the diagnostic synthesis section heading.',
      no_heading: 'Do not add a separate Impression/Conclusion heading unless dictated.',
    },
  },
  {
    id: 'section_order_style',
    category: 'typography_structure',
    label: 'Placement of Impression relative to Findings',
    question: {
      type: 'choice',
      instructions: 'Where does the Impression/Conclusion section appear relative to Findings?',
      criteria: {
        findings_then_impression: 'Standard order: Findings first, Impression/Conclusion at the bottom.',
        impression_first: 'Inverted/executive order: Impression/Conclusion appears above Findings.',
        no_impression: 'Only Findings body is present without a separate synthesis block.',
      },
    },
    choiceRules: {
      findings_then_impression: 'Place Findings before the Impression/Conclusion section.',
      impression_first: 'Place the Impression/Conclusion section before Findings (executive-first layout).',
      no_impression: 'Output Findings only without appending a synthesis section unless dictated.',
    },
  },
  {
    id: 'has_separate_recommendations_heading',
    category: 'typography_structure',
    label: 'Separate Recommendations/Advice section heading',
    question: {
      type: 'noul',
      instructions: 'When advice or follow-up recommendations appear, are they placed under a standalone heading (e.g., ADVICE:, RECOMMENDATIONS:, SUGGESTION:) separate from Impression?',
      criteria: {
        true_description: 'Has a dedicated Advice/Recommendations/Suggestion heading separate from Impression.',
        false_description: 'Embeds advice inside Impression text or contains no separate Recommendations heading.',
      },
    },
    yesRule: 'Place dictated recommendations under a standalone heading (e.g., ADVICE: or RECOMMENDATIONS:) below Impression.',
    noRule: 'Do not create a separate Advice/Recommendations heading; keep dictated follow-up inside Impression.',
  },
  {
    id: 'includes_critical_result_block',
    category: 'typography_structure',
    label: 'Structured critical-result communication record',
    question: {
      type: 'noul',
      instructions: 'Does the report contain a dedicated structured communication record block logging urgent/critical-result handover (recipient, method like phone/alert, date/time)?',
      criteria: {
        true_description: 'Contains an explicit documented notification/read-back metadata block for critical findings.',
        false_description: 'No structured critical-result handover metadata block.',
      },
    },
    yesRule: 'Preserve dictated critical-finding communication metadata (recipient, channel, date/time) in a dedicated note block.',
    noRule: 'Do not fabricate a critical-result communication log block unless dictated.',
  },
  {
    id: 'includes_addendum_or_disclaimer',
    category: 'typography_structure',
    label: 'Addendum header or standard disclaimer footer',
    question: {
      type: 'noul',
      instructions: 'Does the report end with a formal addendum block, timestamped amendment header, or standard medico-legal/diagnostic disclaimer footer?',
      criteria: {
        true_description: 'Includes a formal ADDENDUM section or closing diagnostic/medico-legal disclaimer footer.',
        false_description: 'Ends cleanly after Impression/Advice/signature with no disclaimer or addendum block.',
      },
    },
    yesRule: 'Preserve any dictated ADDENDUM header or standard closing disclaimer block clearly separated from the body.',
    noRule: 'End cleanly after the report sections without adding boilerplate disclaimer footers.',
  },
];
