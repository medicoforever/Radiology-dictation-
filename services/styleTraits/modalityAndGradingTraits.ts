import type { StyleTraitSpec } from './types';

/**
 * Standardized Radiology Grading/Classification Systems & Modality-Specific Micro-Habits.
 * Every trait carries a strict lowercase `applicabilityPattern` regex source string (matched
 * case-insensitively) so sparse/subspecialty traits only aggregate on relevant study batches
 * and never inject noise into unrelated modalities.
 *
 * Total: 92 distinct traits (51 `grading_classifications` + 41 `modality_specific`).
 * Notes on scope:
 * - Zero hospital/brand identifiers; spelling-variant neutral (owned by global traits).
 * - Meniscal MRI grading uses Stoller (Grades 1-3) rather than Sugimoto (pediatric trigger
 *   thumb / shoulder grading) to preserve anatomical accuracy.
 */
export const MODALITY_GRADING_TRAITS: StyleTraitSpec[] = [
  // =========================================================================
  // 1. STANDARDIZED GRADING & CLASSIFICATION SYSTEMS — NEURO (10 traits)
  // =========================================================================
  {
    id: 'grade_aspects_stroke',
    category: 'grading_classifications',
    label: 'ASPECTS Score in Acute MCA Stroke',
    applicabilityPattern: '\\b(?:aspects|mca\\s+(?:territory|infarct|stroke)|acute\\s+(?:ischa?emic\\s+)?(?:stroke|infarct)|early\\s+ischa?emic)\\b',
    question: {
      type: 'noul',
      instructions: 'On acute MCA stroke CT reports, is a numeric ASPECTS score (out of 10) routinely stated?',
      criteria: {
        true_description: 'Reports explicitly include ASPECTS score (e.g., "ASPECTS 8/10").',
        false_description: 'Acute stroke findings are described without an ASPECTS score.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Include the numeric ASPECTS score (e.g., ASPECTS X/10) whenever dictated or calculable for acute MCA territory ischemia.',
    noRule: 'Describe acute MCA ischemic territory changes narratively without inventing an ASPECTS score unless dictated.',
  },
  {
    id: 'grade_fazekas_wmh',
    category: 'grading_classifications',
    label: 'Fazekas Grading for White Matter Disease',
    applicabilityPattern: '\\b(?:fazekas|leukoaraiosis|small[- ]vessel\\s+ischa?emic|white\\s+matter\\s+(?:hyperintensit|change|microangiopath)|periventricular\\s+flair)\\b',
    question: {
      type: 'noul',
      instructions: 'When white matter hyperintensities or small-vessel ischemic changes appear, is a Fazekas grade assigned?',
      criteria: {
        true_description: 'Reports assign Fazekas Grade 1, 2, or 3 (or I-III).',
        false_description: 'White matter changes are described only qualitatively (mild/moderate/chronic) without Fazekas grading.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Grade chronic small-vessel white matter hyperintensities using the Fazekas scale (Grades 1–3) when specified.',
    noRule: 'Describe small-vessel white matter changes qualitatively (e.g., mild/moderate) without adding a Fazekas grade unless dictated.',
  },
  {
    id: 'grade_koos_schwannoma',
    category: 'grading_classifications',
    label: 'Koos Grading for Vestibular Schwannoma',
    applicabilityPattern: '\\b(?:koos|vestibular\\s+schwannoma|acoustic\\s+neuroma|cp\\s*angle\\s+(?:mass|lesion)|cerebellopontine\\s+angle|iac\\s+(?:mass|lesion)|intracanalicular)\\b',
    question: {
      type: 'noul',
      instructions: 'For vestibular schwannoma or CPA/IAC masses, is Koos grading (I-IV) reported?',
      criteria: {
        true_description: 'Reports include Koos Grade I-IV classification.',
        false_description: 'CPA/IAC lesion reports omit Koos grading.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'State the Koos grade (I–IV) when reporting vestibular schwannoma or CPA/IAC extension relative to the brainstem.',
    noRule: 'Describe intracanalicular/CPA extent and brainstem contact descriptively without adding a Koos grade unless dictated.',
  },
  {
    id: 'grade_spetzler_martin_avm',
    category: 'grading_classifications',
    label: 'Spetzler-Martin Grade for Brain AVM',
    applicabilityPattern: '\\b(?:spetzler[- ]martin|arteriovenous\\s+malformation|\\bavm\\b|nidus|draining\\s+vein|eloquent\\s+cortex)\\b',
    question: {
      type: 'noul',
      instructions: 'When brain AVMs are reported, is the Spetzler-Martin grade stated (with or without component points)?',
      criteria: {
        true_description: 'Reports assign a Spetzler-Martin grade (I-V) and/or size/eloquence/drainage criteria.',
        false_description: 'Brain AVM findings omit Spetzler-Martin grading.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Report Spetzler-Martin grade (I–V) and component descriptors (nidus size, venous drainage, eloquence) for cerebral AVMs.',
    noRule: 'Describe AVM nidus, feeders, and draining veins without adding a Spetzler-Martin grade unless dictated.',
  },
  {
    id: 'grade_fisher_sah',
    category: 'grading_classifications',
    label: 'Fisher vs Modified Fisher Scale in SAH',
    applicabilityPattern: '\\b(?:subarachnoid\\s+ha?emorrhage|\\bsah\\b|modified\\s+fisher|fisher\\s+(?:grade|scale)|basal\\s+cistern\\s+blood|aneurysm(?:al)?\\s+bleed)\\b',
    question: {
      type: 'choice',
      instructions: 'Which SAH grading scale is preferred when subarachnoid hemorrhage is reported?',
      criteria: {
        modified_fisher: 'Explicitly uses Modified Fisher grade (0-4).',
        classic_fisher: 'Uses classic Fisher grade (1-4) without "modified".',
        ungraded_narrative: 'Describes cisternal/intraventricular blood without a Fisher grade.',
        mixed: 'Inconsistent use across SAH reports.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      modified_fisher: 'Use the Modified Fisher scale (Grade 0–4) when grading subarachnoid hemorrhage if dictated.',
      classic_fisher: 'Use the classic Fisher scale (Grade 1–4) for subarachnoid hemorrhage when dictated.',
      ungraded_narrative: 'Describe subarachnoid and intraventricular hemorrhage distribution without assigning a Fisher grade unless dictated.',
    },
  },
  {
    id: 'grade_tbi_ct_score',
    category: 'grading_classifications',
    label: 'TBI Severity Score (Marshall/Rotterdam/Hunt-Hess)',
    applicabilityPattern: '\\b(?:marshall|rotterdam|hunt[- ]?(?:and|&)?[- ]?hess|traumatic\\s+brain\\s+injury|\\btbi\\b|head\\s+injury|diffuse\\s+axonal|subdural\\s+ha?ematoma|epidural\\s+ha?ematoma)\\b',
    question: {
      type: 'choice',
      instructions: 'Which CT or clinical severity scale is used in head trauma/hemorrhage reports?',
      criteria: {
        marshall: 'Reports include Marshall CT classification.',
        rotterdam: 'Reports include Rotterdam CT score.',
        hunt_hess_or_multi: 'Includes Hunt-Hess or multiple TBI scales.',
        ungraded_narrative: 'Describes intracranial trauma without formal CT scoring.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      marshall: 'Include the Marshall CT classification in acute TBI reports when dictated or clearly applicable.',
      rotterdam: 'Include the Rotterdam CT score (cisterns, midline shift, EDH, IVH/SAH) in head trauma reports when dictated.',
      hunt_hess_or_multi: 'Preserve any dictated Marshall, Rotterdam, or Hunt-Hess severity score explicitly.',
      ungraded_narrative: 'Report intracranial injury components narratively without adding Marshall/Rotterdam scores unless dictated.',
    },
  },
  {
    id: 'grade_ms_mcdonald_magnims',
    category: 'grading_classifications',
    label: 'McDonald/MAGNIMS Criteria in Demyelination',
    applicabilityPattern: '\\b(?:multiple\\s+sclerosis|mcdonald|magnims|demyelinat|dawson\\s+finger|central\\s+vein\\s+sign|paramagnetic\\s+rim|dissemination\\s+in\\s+(?:space|time)|\\bdis\\b[^\\n]{0,250}\\bdit\\b)\\b',
    question: {
      type: 'noul',
      instructions: 'On MS/demyelination MRI reports, are McDonald/MAGNIMS anatomical DIS/DIT terms (optic nerve, periventricular, juxtacortical, infratentorial, cord, CVS/PRL) explicitly applied?',
      criteria: {
        true_description: 'Explicitly categorizes lesions by McDonald/MAGNIMS regions, DIS/DIT, or CVS/PRL signs.',
        false_description: 'Describes demyelinating plaques generically without McDonald/MAGNIMS terminology.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Classify demyelinating lesions by McDonald/MAGNIMS topography (periventricular, cortical/juxtacortical, infratentorial, optic nerve, spinal cord) and note DIS/DIT, CVS, or PRL when dictated.',
    noRule: 'Describe plaque distribution and enhancement without forcing McDonald/MAGNIMS criteria language unless dictated.',
  },
  {
    id: 'grade_atrophy_mta_gca',
    category: 'grading_classifications',
    label: 'MTA / GCA Visual Atrophy Scales',
    applicabilityPattern: '\\b(?:mta\\s*(?:score|grade)|scheltens|gca\\s*(?:score|scale)|pasquier|koedam|medial\\s+temporal\\s+atrophy|global\\s+cortical\\s+atrophy|dementia|alzheimer|memory\\s+impairment)\\b',
    question: {
      type: 'noul',
      instructions: 'On dementia or brain-atrophy MRI/CT reports, are MTA (Scheltens) and/or GCA (Pasquier) visual rating grades used?',
      criteria: {
        true_description: 'Reports include numeric MTA, GCA, or Koedam atrophy scores.',
        false_description: 'Atrophy is described qualitatively (mild/moderate/age-related) without rating scales.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Include numeric visual atrophy scores (e.g., MTA/Scheltens, GCA/Pasquier) for dementia or neurodegeneration evaluations when dictated.',
    noRule: 'Describe regional and generalized cerebral atrophy qualitatively without adding MTA/GCA scores unless dictated.',
  },
  {
    id: 'grade_evans_index',
    category: 'grading_classifications',
    label: 'Evans Index for Ventriculomegaly',
    applicabilityPattern: '\\b(?:evans\\s*(?:index|ratio)|ventriculomegal|hydrocephalus|\\bnph\\b|normal\\s+pressure\\s+hydrocephalus|frontal\\s+horn)\\b',
    question: {
      type: 'noul',
      instructions: 'When ventriculomegaly or hydrocephalus is mentioned, is the numeric Evans index/ratio reported?',
      criteria: {
        true_description: 'Reports explicitly calculate or state Evans index (e.g., 0.34).',
        false_description: 'Ventriculomegaly is assessed visually without quoting an Evans index.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'State the numeric Evans index when evaluating ventriculomegaly or suspected hydrocephalus if dictated.',
    noRule: 'Describe ventricular caliber qualitatively without inserting an Evans index unless dictated.',
  },
  {
    id: 'grade_callosal_angle',
    category: 'grading_classifications',
    label: 'Callosal Angle Measurement for NPH',
    applicabilityPattern: '\\b(?:callosal\\s+angle|\\bnph\\b|normal\\s+pressure\\s+hydrocephalus|desh\\b|tight\\s+high\\s+convexity|sylvian\\s+fissure\\s+enlargement)\\b',
    question: {
      type: 'noul',
      instructions: 'In suspected NPH or disproportionate ventriculomegaly MRI reports, is the coronal callosal angle measured and stated?',
      criteria: {
        true_description: 'Reports state the callosal angle in degrees.',
        false_description: 'NPH/ventriculomegaly reports omit callosal angle measurement.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Report the coronal callosal angle (in degrees) for NPH evaluations when dictated.',
    noRule: 'Omit callosal angle values unless explicitly dictated.',
  },

  // =========================================================================
  // 1. STANDARDIZED GRADING & CLASSIFICATION SYSTEMS — CHEST (7 traits)
  // =========================================================================
  {
    id: 'grade_fleischner_nodule',
    category: 'grading_classifications',
    label: 'Fleischner Society Pulmonary Nodule Guidelines',
    applicabilityPattern: '\\b(?:fleischner|pulmonary\\s+nodule|lung\\s+nodule|ground[- ]glass\\s+nodule|part[- ]solid\\s+nodule|incidental\\s+nodule|solid\\s+nodule)\\b',
    question: {
      type: 'noul',
      instructions: 'When incidental pulmonary nodules are reported, are Fleischner Society guidelines cited for follow-up?',
      criteria: {
        true_description: 'Reports explicitly cite Fleischner criteria or tailored risk-based intervals.',
        false_description: 'Nodules are reported without referencing Fleischner Society guidelines.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Cite Fleischner Society guidelines with nodule type, size, and risk-stratified follow-up recommendation when dictated for incidental nodules.',
    noRule: 'Report nodule size and characteristics without referencing Fleischner Society guidelines unless dictated.',
  },
  {
    id: 'grade_lung_rads',
    category: 'grading_classifications',
    label: 'Lung-RADS Category in Screening LDCT',
    applicabilityPattern: '\\b(?:lung[- ]?rads|low[- ]dose\\s+ct|\\bldct\\b|lung\\s+(?:cancer\\s+)?screening)\\b',
    question: {
      type: 'noul',
      instructions: 'On lung cancer screening LDCT reports, is an ACR Lung-RADS category (0-4X) assigned?',
      criteria: {
        true_description: 'Reports state an explicit Lung-RADS category (e.g., Lung-RADS 2, 4A).',
        false_description: 'Screening chest CT reports omit Lung-RADS categorization.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign the ACR Lung-RADS v2022 category (0–4X, noting modifier S/C if applicable) on lung cancer screening LDCT reports.',
    noRule: 'Do not append a Lung-RADS category unless explicitly dictated.',
  },
  {
    id: 'grade_corads_ctss',
    category: 'grading_classifications',
    label: 'CO-RADS and CT Severity Score (CT-SS)',
    applicabilityPattern: '\\b(?:co[- ]?rads|corads|ct[- ]?ss|ct\\s+severity\\s+score|covid|sars[- ]cov|viral\\s+pneumonia)\\b',
    question: {
      type: 'choice',
      instructions: 'On viral pneumonia/COVID chest CT reports, which grading scheme is used?',
      criteria: {
        ctss_25: 'Uses 25-point CT Severity Score (out of 25).',
        ctss_40: 'Uses 40-point CT Severity Score (out of 40).',
        corads_only: 'Reports CO-RADS category (1-6) without CT-SS.',
        both_corads_ctss: 'Reports both CO-RADS and CT-SS score.',
        none: 'No CO-RADS or CT-SS score used.',
      },
    },
    choiceThreshold: 0.55,
    choiceRules: {
      ctss_25: 'Include the 25-point CT Severity Score (X/25) when dictated on viral/COVID chest CT reports.',
      ctss_40: 'Include the 40-point CT Severity Score (X/40) when dictated on viral/COVID chest CT reports.',
      corads_only: 'Assign CO-RADS category (1–6) without calculating a CT-SS score unless dictated.',
      both_corads_ctss: 'Include both CO-RADS category and CT-SS score on viral pneumonia/COVID chest CT reports when dictated.',
      none: 'Describe parenchymal involvement without CO-RADS or CT-SS scores unless dictated.',
    },
  },
  {
    id: 'grade_hrct_uip_pattern',
    category: 'grading_classifications',
    label: 'HRCT UIP/NSIP ATS-ERS Pattern Classification',
    applicabilityPattern: '\\b(?:\\buip\\b|\\bnsip\\b|usual\\s+interstitial|nonspecific\\s+interstitial|interstitial\\s+lung\\s+disease|\\bild\\b|honeycombing|traction\\s+bronchiectasis|subpleural\\s+sparing|fibrotic)\\b',
    question: {
      type: 'choice',
      instructions: 'On ILD/fibrosis HRCT reports, how is the parenchymal pattern classified?',
      criteria: {
        ats_uip_tiers: 'Uses formal ATS/ERS tiers (UIP, probable UIP, indeterminate, alternative diagnosis).',
        descriptive_only: 'Uses descriptive terms (reticulation, GGO, honeycombing) without formal UIP tiering.',
        mixed: 'Mixes formal UIP tiers and informal labels.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      ats_uip_tiers: 'Use standardized ATS/ERS/JRS/ALAT pattern labels (UIP, Probable UIP, Indeterminate for UIP, Alternative Diagnosis, or NSIP) when dictated.',
      descriptive_only: 'Describe reticular/GGO/honeycombing distribution without assigning formal UIP/NSIP tiers unless dictated.',
    },
  },
  {
    id: 'grade_cad_rads',
    category: 'grading_classifications',
    label: 'CAD-RADS 2.0 Score on Coronary CTA',
    applicabilityPattern: '\\b(?:cad[- ]?rads|coronary\\s+(?:ct\\s+)?angiogram|\\bccta\\b|agatston|calcium\\s+score|\\blad\\b[^\\n]{0,250}\\blcx\\b|coronary\\s+stenosis|plaque\\s+burden)\\b',
    question: {
      type: 'noul',
      instructions: 'On coronary CTA reports, is a CAD-RADS score (0-5, with optional P1-P4 plaque burden or modifiers) assigned?',
      criteria: {
        true_description: 'Reports state CAD-RADS category (and/or P1-P4, HRP, S, G, E modifiers).',
        false_description: 'Coronary findings list percent stenosis without CAD-RADS scoring.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign CAD-RADS 2.0 category (0–5) plus plaque burden (P1–P4) and modifiers (HRP, S, G, E, I) when dictated on coronary CTA reports.',
    noRule: 'Report coronary stenosis percentages and plaque morphology without appending CAD-RADS unless dictated.',
  },
  {
    id: 'grade_qanadli_pe_burden',
    category: 'grading_classifications',
    label: 'Qanadli Score & RV Strain in Pulmonary Embolism',
    applicabilityPattern: '\\b(?:qanadli|ctpa|pulmonary\\s+(?:thrombo)?embol|rv\\s*\\/\\s*lv|right\\s+ventricular\\s+strain|saddle\\s+embol|obstruction\\s+index)\\b',
    question: {
      type: 'choice',
      instructions: 'On CTPA reports positive for pulmonary embolism, how is clot burden/severity quantified?',
      criteria: {
        qanadli_score: 'Calculates Qanadli / CT obstruction index score or percentage.',
        anatomical_rv_strain: 'States lobar/segmental extent and RV/LV ratio without Qanadli score.',
        qualitative_only: 'Reports PE extent qualitatively without Qanadli or RV/LV ratio.',
        mixed: 'Varies across PE reports.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      qanadli_score: 'Include the Qanadli CT obstruction index (score/40 or %) plus RV strain status when dictated on PE CTPA reports.',
      anatomical_rv_strain: 'Report proximal-most clot level and RV/LV ratio / septal bowing without adding a Qanadli score unless dictated.',
      qualitative_only: 'Describe PE vessel distribution qualitatively without adding Qanadli scores unless dictated.',
    },
  },
  {
    id: 'grade_pleural_effusion_size',
    category: 'grading_classifications',
    label: 'Pleural Effusion Quantification & Complexity',
    applicabilityPattern: '\\b(?:pleural\\s+effusion|empyema|split\\s+pleura|light(?:\'?s)?\\s+criteria|loculated\\s+effusion|hydrothorax|ha?emothorax)\\b',
    question: {
      type: 'choice',
      instructions: 'How are pleural effusions quantified and characterized (including Light/exudate imaging cues like split pleura or HU)?',
      criteria: {
        depth_cm_mm: 'Gives maximum AP/pocket thickness in mm or cm (plus free/loculated or HU).',
        hemithorax_fraction: 'States fraction/percent of hemithorax or rib-space height.',
        qualitative_labels: 'Uses qualitative terms only (trace/minimal/mild/moderate/gross).',
        mixed: 'Combines qualitative size and measurements inconsistently.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      depth_cm_mm: 'Quantify pleural effusion maximum thickness/depth in mm/cm and note free-flowing vs loculated or split-pleura/HU features when dictated.',
      hemithorax_fraction: 'Quantify pleural effusion by hemithorax proportion or intercostal height along with complexity cues when dictated.',
      qualitative_labels: 'Describe pleural effusion size using consistent qualitative labels (minimal/mild/moderate/large) and note loculation or empyema signs if present.',
    },
  },

  // =========================================================================
  // 1. STANDARDIZED GRADING & CLASSIFICATION SYSTEMS — ABD/GU/GI/VASC (15 traits)
  // =========================================================================
  {
    id: 'grade_li_rads',
    category: 'grading_classifications',
    label: 'LI-RADS Category in Cirrhosis / HCC Risk',
    applicabilityPattern: '\\b(?:li[- ]?rads|\\blr[- ]?[1-5m]\\b|lr[- ]?tiv|lr[- ]?tr|cirrho(?:sis|tic)|hepatocellular\\s+carcinoma|\\bhcc\\b|aphe|washout\\s+appearance)\\b',
    question: {
      type: 'noul',
      instructions: 'In cirrhotic or HCC-surveillance multiphase liver CT/MRI reports, is an ACR LI-RADS category (LR-1 to LR-5, LR-M, LR-TIV, LR-TR) assigned?',
      criteria: {
        true_description: 'Reports explicitly assign LI-RADS categories and major features (APHE, washout, capsule, growth).',
        false_description: 'Focal liver lesions are described without LI-RADS categories.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign ACR LI-RADS category (LR-1 to LR-5, LR-M, LR-TIV, or TRA LR-TR) and explicitly list APHE, washout, enhancing capsule, and size when dictated.',
    noRule: 'Describe arterial/portal/delayed enhancement kinetics without assigning a LI-RADS category unless dictated.',
  },
  {
    id: 'grade_bosniak_version',
    category: 'grading_classifications',
    label: 'Bosniak Renal Cyst Version (2019 vs Legacy)',
    applicabilityPattern: '\\b(?:bosniak|renal\\s+cyst|cystic\\s+renal\\s+mass|enhancing\\s+sept|mural\\s+nodule[^\\n]{0,250}kidney|hyperdense\\s+cyst)\\b',
    question: {
      type: 'choice',
      instructions: 'Which Bosniak classification convention is used for cystic renal lesions?',
      criteria: {
        bosniak_2019: 'Explicitly references Bosniak v2019 (quantitative mm walls/septa, MRI/CT criteria).',
        bosniak_legacy_2005: 'Uses legacy Bosniak phrasing (e.g., "few thin septa", "minimally complex", 2005).',
        unversioned_bosniak: 'Assigns Bosniak I-IV/IIF without stating version.',
        ungraded: 'Describes renal cysts without any Bosniak category.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      bosniak_2019: 'Use Bosniak v2019 criteria with explicit wall/septal thickness (mm), septa count, and CT/MRI attenuation language when dictated.',
      bosniak_legacy_2005: 'Preserve the dictated legacy Bosniak category (I, II, IIF, III, IV) without rewriting it into v2019 terms.',
      unversioned_bosniak: 'Include the Bosniak category (I, II, IIF, III, or IV) when dictated for complex renal cysts.',
      ungraded: 'Describe renal cyst complexity descriptively without adding a Bosniak category unless dictated.',
    },
  },
  {
    id: 'grade_pi_rads',
    category: 'grading_classifications',
    label: 'PI-RADS v2.1 Scoring on Prostate mpMRI',
    applicabilityPattern: '\\b(?:pi[- ]?rads|mpmri|multiparametric\\s+prostate|peripheral\\s+zone|transition\\s+zone|prostate\\s+mri|psa\\s+density)\\b',
    question: {
      type: 'noul',
      instructions: 'On prostate mpMRI reports, is an ACR PI-RADS v2.1 score (1-5) assigned per lesion and overall?',
      criteria: {
        true_description: 'Reports state PI-RADS score (1-5) with zone/sector and DWI/T2W/DCE findings.',
        false_description: 'Prostate MRI reports omit PI-RADS scoring.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign PI-RADS v2.1 scores (1–5) with zone (PZ/TZ), sector, size, DWI/T2W/DCE features, and extraprostatic extension status.',
    noRule: 'Describe prostate focal signal abnormalities without inserting PI-RADS scores unless dictated.',
  },
  {
    id: 'grade_o_rads',
    category: 'grading_classifications',
    label: 'O-RADS Scoring for Adnexal Masses',
    applicabilityPattern: '\\b(?:o[- ]?rads|adnexal\\s+(?:mass|lesion|cyst)|ovarian\\s+(?:mass|cyst|lesion)|endometrioma|dermoid|hydrosalpinx|simple\\s+ovarian\\s+cyst)\\b',
    question: {
      type: 'noul',
      instructions: 'On pelvic USG or MRI reports describing adnexal/ovarian lesions, is an ACR O-RADS category (0-5) assigned?',
      criteria: {
        true_description: 'Reports state O-RADS category (e.g., O-RADS 2, O-RADS 4).',
        false_description: 'Adnexal/ovarian lesions are described without O-RADS scoring.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign the ACR O-RADS US/MRI category (0–5) alongside lesion composition, color score/enhancement, and follow-up when dictated.',
    noRule: 'Describe adnexal/ovarian lesions morphologically without assigning O-RADS categories unless dictated.',
  },
  {
    id: 'grade_pancreatitis_ctsi',
    category: 'grading_classifications',
    label: 'Acute Pancreatitis CTSI vs Modified CTSI',
    applicabilityPattern: '\\b(?:balthazar|\\bctsi\\b|\\bmctsi\\b|modified\\s+ct\\s+severity|acute\\s+pancreatitis|necrotiz(?:ing|ed)\\s+pancreatitis|pancreatic\\s+necrosis)\\b',
    question: {
      type: 'choice',
      instructions: 'Which CT severity index is reported in acute pancreatitis scans?',
      criteria: {
        modified_ctsi: 'Uses Modified CTSI (mCTSI, out of 10 with extrapancreatic score).',
        balthazar_ctsi: 'Uses classic Balthazar grade (A-E) and/or original CTSI (out of 10).',
        qualitative_only: 'Describes inflammation/necrosis without Balthazar or CTSI score.',
        mixed: 'Switches between mCTSI and classic CTSI.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      modified_ctsi: 'Report Modified CTSI (mCTSI X/10) with inflammation, necrosis percentage, and extrapancreatic complications when dictated.',
      balthazar_ctsi: 'Report classic Balthazar grade (A–E) and original CTSI (X/10) when dictated for acute pancreatitis.',
      qualitative_only: 'Describe pancreatic inflammation and necrosis extent qualitatively without adding CTSI unless dictated.',
    },
  },
  {
    id: 'grade_revised_atlanta',
    category: 'grading_classifications',
    label: 'Revised Atlanta Pancreatic Collection Terms',
    applicabilityPattern: '\\b(?:revised\\s+atlanta|\\bapfc\\b|\\banc\\b|\\bwon\\b|walled[- ]off\\s+necrosis|acute\\s+necrotic\\s+collection|acute\\s+peripancreatic\\s+fluid|pseudocyst|pancreatitis)\\b',
    question: {
      type: 'noul',
      instructions: 'Do pancreatitis reports use standardized Revised Atlanta terms (APFC, pseudocyst, ANC, WON) for collections?',
      criteria: {
        true_description: 'Explicitly differentiates APFC, pseudocyst, ANC, and walled-off necrosis.',
        false_description: 'Uses generic "peripancreatic fluid/collection" without Revised Atlanta nomenclature.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Use Revised Atlanta terminology (interstitial edematous vs necrotizing; APFC, pseudocyst, ANC, or WON) accurately for pancreatitis collections.',
    noRule: 'Describe peripancreatic fluid collections neutrally without forcing Revised Atlanta labels unless dictated.',
  },
  {
    id: 'grade_hinchey_diverticulitis',
    category: 'grading_classifications',
    label: 'Hinchey / Modified Hinchey Diverticulitis Staging',
    applicabilityPattern: '\\b(?:hinchey|wasvary|diverticulitis|pericolic\\s+abscess|colonic\\s+diverticula|sigmoid\\s+diverticul)\\b',
    question: {
      type: 'noul',
      instructions: 'When acute diverticulitis is reported on CT, is a Hinchey or Modified Hinchey (Wasvary) stage assigned?',
      criteria: {
        true_description: 'Reports explicitly assign Hinchey / Modified Hinchey stage (0, Ia, Ib, II, III, IV).',
        false_description: 'Diverticulitis is described without Hinchey staging.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign the Hinchey / Modified Hinchey stage (0, Ia, Ib, II–IV) when reporting acute diverticulitis if dictated.',
    noRule: 'Describe diverticulitis severity and abscess/perforation features without adding a Hinchey stage unless dictated.',
  },
  {
    id: 'grade_aast_trauma_grade',
    category: 'grading_classifications',
    label: 'AAST Solid-Organ Trauma Grading',
    applicabilityPattern: '\\b(?:\\baast\\b|organ\\s+injury\\s+scale|blunt\\s+(?:abdominal\\s+)?trauma|splenic\\s+(?:laceration|injury)|hepatic\\s+(?:laceration|injury)|renal\\s+(?:laceration|injury)|subcapsular\\s+ha?ematoma|ha?emoperitoneum)\\b',
    question: {
      type: 'noul',
      instructions: 'On abdominal trauma CT reports with solid-organ injury, is an AAST Organ Injury Scale grade (I-V) stated?',
      criteria: {
        true_description: 'Reports explicitly state AAST grade (including active extravasation/vascular injury note).',
        false_description: 'Solid-organ lacerations/contusions are described without AAST grades.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'State the AAST 2018 Organ Injury Scale grade (I–V) and active contrast extravasation/containment status for liver, spleen, or kidney trauma when dictated.',
    noRule: 'Describe laceration depth, hematoma, and extravasation without adding an AAST grade unless dictated.',
  },
  {
    id: 'grade_appendicitis_descriptors',
    category: 'grading_classifications',
    label: 'Appendicitis Structured Criteria & Alvarado',
    applicabilityPattern: '\\b(?:appendic(?:itis|olith)|appendix|appendiceal|alvarado|periappendiceal|right\\s+iliac\\s+fossa\\s+pain|rif\\s+pain)\\b',
    question: {
      type: 'choice',
      instructions: 'How are acute appendicitis CT/USG findings structured?',
      criteria: {
        structured_with_alvarado: 'Includes structured imaging criteria plus Alvarado score/reference.',
        structured_ct_criteria: 'Reports diameter (mm), wall thickness, appendicolith, fat stranding, and perforation/abscess.',
        brief_narrative: 'Short narrative statement without full checklist metrics.',
        mixed: 'Varies across appendicitis cases.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      structured_with_alvarado: 'Report appendiceal diameter, wall thickening, appendicolith, fat stranding, perforation status, and any dictated Alvarado score.',
      structured_ct_criteria: 'Explicitly include outer diameter (mm), wall thickening, appendicolith, periappendiceal stranding, and perforation/collection negatives.',
      brief_narrative: 'Summarize appendiceal appearance concisely without expanding into unmentioned checklist items.',
    },
  },
  {
    id: 'grade_couinaud_numerals',
    category: 'grading_classifications',
    label: 'Couinaud Liver Segment Numeral Format',
    applicabilityPattern: '\\b(?:couinaud|hepatic\\s+segment|liver\\s+segment|seg(?:ment)?\\s*(?:i|ii|iii|iv|v|vi|vii|viii|[1-8])(?:a|b)?)\\b',
    question: {
      type: 'choice',
      instructions: 'Are Couinaud hepatic segments written in Roman numerals (I-VIII) or Arabic numerals (1-8)?',
      criteria: {
        roman_numerals: 'Predominantly Roman numerals (Segment II, IVa, VII, VIII).',
        arabic_numerals: 'Predominantly Arabic numerals (Segment 2, 4a, 7, 8).',
        mixed: 'Mixed Roman and Arabic numerals.',
      },
    },
    choiceThreshold: 0.62,
    choiceRules: {
      roman_numerals: 'Format Couinaud hepatic segments using Roman numerals (e.g., Segment IVa, Segment VII).',
      arabic_numerals: 'Format Couinaud hepatic segments using Arabic numerals (e.g., Segment 4a, Segment 7).',
    },
  },
  {
    id: 'grade_carotid_stenosis_method',
    category: 'grading_classifications',
    label: 'Carotid Stenosis Grading Method (NASCET vs ECST)',
    applicabilityPattern: '\\b(?:nascet|ecst|carotid\\s+(?:stenosis|doppler|angio|bulb|\\bica\\b)|internal\\s+carotid\\s+artery[^\\n]{0,250}stenosis|ica\\s*\\/\\s*cca)\\b',
    question: {
      type: 'choice',
      instructions: 'Which method is referenced when quantifying internal carotid artery stenosis?',
      criteria: {
        nascet: 'Explicitly references NASCET percentage criteria.',
        ecst: 'Explicitly references ECST percentage criteria.',
        velocity_only_or_qualitative: 'Reports percent range or PSV/ICA:CCA ratio without naming NASCET/ECST.',
        mixed: 'Inconsistent method across reports.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      nascet: 'Report internal carotid artery stenosis per NASCET criteria explicitly when dictated.',
      ecst: 'Report internal carotid artery stenosis per ECST criteria explicitly when dictated.',
      velocity_only_or_qualitative: 'Report dictated stenosis percentage and Doppler velocity ratios without attributing NASCET or ECST unless stated.',
    },
  },
  {
    id: 'grade_portal_htn_cues',
    category: 'grading_classifications',
    label: 'Portal Hypertension & Child-Pugh Cues',
    applicabilityPattern: '\\b(?:portal\\s+hypertension|child[- ]?pugh|varices|splenomegaly|recanaliz(?:ed)?\\s+umbilical|portosystemic\\s+collateral|cirrho(?:sis|tic)|chronic\\s+liver\\s+disease|\\bcld\\b)\\b',
    question: {
      type: 'noul',
      instructions: 'In cirrhosis/CLD reports, are portal hypertension stigmata (portal vein caliber, collaterals/varices, recanalized umbilical vein, splenomegaly, ascites) and any Child-Pugh cue systematically grouped?',
      criteria: {
        true_description: 'Systematically lists portal vein diameter, collaterals/varices, splenomegaly, ascites, or Child-Pugh reference.',
        false_description: 'Mentions cirrhosis/CLD without a systematic portal hypertension checklist.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Report portal hypertension stigmata systematically (portal vein caliber, portosystemic collaterals/varices, recanalized umbilical vein, splenomegaly, ascites, and any dictated Child-Pugh note).',
    noRule: 'List only the specifically dictated cirrhosis and portal vein findings without expanding unmentioned stigmata.',
  },
  {
    id: 'grade_perianal_fistula_system',
    category: 'grading_classifications',
    label: 'Perianal Fistula Grading (St. James vs Parks)',
    applicabilityPattern: '\\b(?:perianal\\s+fistula|fistula[- ]in[- ]ano|st\\.?\\s*james|parks\\s+class|intersphincteric|transsphincteric|suprasphincteric|extrasphincteric|perianal.{0,25}fiesta)\\b',
    question: {
      type: 'choice',
      instructions: 'Which classification is used on pelvic MRI (incl. T2FS/FIESTA) for perianal fistulas?',
      criteria: {
        st_james: 'Uses St. James\'s University Hospital Grade (1-5 / I-V).',
        parks: 'Uses Parks classification (intersphincteric/transsphincteric/supra/extrasphincteric).',
        both_systems: 'Reports both Parks anatomic type and St. James grade (plus clock-face openings).',
        descriptive_only: 'Describes tract course and clock-face openings without formal grade.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      st_james: 'Assign St. James\'s University Hospital Grade (I–V) along with clock-face internal/external openings and abscesses when dictated.',
      parks: 'Classify perianal fistulas using Parks terminology along with clock-face internal/external openings when dictated.',
      both_systems: 'Include both Parks anatomic type and St. James\'s University Hospital grade (plus clock-face openings and abscesses).',
      descriptive_only: 'Describe tract course relative to sphincters, abscesses, and clock-face openings without adding formal grades unless dictated.',
    },
  },
  {
    id: 'grade_renal_hydronephrosis',
    category: 'grading_classifications',
    label: 'Hydronephrosis Grading Convention',
    applicabilityPattern: '\\b(?:hydronephrosis|hydroureteronephrosis|\\bhun\\b|pelvicalyceal\\s+dilat|\\bhdn\\b|sfu\\s+grade|utd\\s+grade)\\b',
    question: {
      type: 'choice',
      instructions: 'How is hydronephrosis/pelvicalyceal dilatation graded?',
      criteria: {
        numeric_sfu_grade: 'Uses numeric/Roman SFU or UTD grade (Grade I-IV / 1-4).',
        mild_mod_severe: 'Uses descriptive terms (mild, moderate, severe/gross).',
        both: 'States both descriptive severity and numeric grade.',
        mixed: 'Mixed usage across reports.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      numeric_sfu_grade: 'Grade hydronephrosis numerically (e.g., Grade I–IV / SFU) when dictated.',
      mild_mod_severe: 'Grade hydronephrosis qualitatively as mild, moderate, or severe/gross (matching dictation).',
      both: 'Include both qualitative severity and numeric grade (e.g., moderate [Grade III]) when dictated.',
    },
  },
  {
    id: 'grade_adrenal_washout',
    category: 'grading_classifications',
    label: 'Adrenal Nodule HU & Washout Calculation',
    applicabilityPattern: '\\b(?:adrenal\\s+(?:nodule|adenoma|mass|lesion|incidentaloma)|absolute\\s+washout|relative\\s+washout|\\bapw\\b|\\brpw\\b|out[- ]of[- ]phase[^\\n]{0,250}adrenal)\\b',
    question: {
      type: 'noul',
      instructions: 'On CT/MRI reporting adrenal nodules, are unenhanced HU and/or absolute/relative washout percentages (APW/RPW) or chemical-shift dropout stated?',
      criteria: {
        true_description: 'Explicitly reports non-contrast HU, APW/RPW percentages, or in/out-of-phase signal drop.',
        false_description: 'Adrenal nodules are described without quantitative HU/washout metrics.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Include unenhanced HU, APW/RPW washout percentages, or chemical-shift signal drop when dictated for adrenal nodules.',
    noRule: 'Describe adrenal lesion size and morphology without adding washout calculations unless dictated.',
  },

  // =========================================================================
  // 1. STANDARDIZED GRADING & CLASSIFICATION SYSTEMS — BREAST/HN/THYROID (7 traits)
  // =========================================================================
  {
    id: 'grade_birads_density',
    category: 'grading_classifications',
    label: 'BI-RADS Breast Density Format (A-D vs 1-4)',
    applicabilityPattern: '\\b(?:bi[- ]?rads|mammogra|breast\\s+composition|fibroglandular|heterogeneously\\s+dense|extremely\\s+dense|entirely\\s+fatty)\\b',
    question: {
      type: 'choice',
      instructions: 'How is breast composition/density formatted on mammography reports?',
      criteria: {
        acr_a_to_d_text: 'Uses ACR BI-RADS letters A-D with full standard wording.',
        letter_only_a_d: 'Uses abbreviated ACR category letter only (e.g., "ACR B").',
        legacy_numeric_1_4: 'Uses older numeric density grades 1-4.',
        omitted: 'Does not explicitly state breast composition category.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      acr_a_to_d_text: 'State breast composition using BI-RADS category A–D with full descriptive text (e.g., Category C – heterogeneously dense).',
      letter_only_a_d: 'State breast density concisely using ACR letter category A–D.',
      legacy_numeric_1_4: 'Preserve numeric breast density categories (1–4) if dictated, rather than converting.',
      omitted: 'Do not invent a breast density category unless dictated.',
    },
  },
  {
    id: 'grade_birads_category',
    category: 'grading_classifications',
    label: 'BI-RADS Assessment Category Detail (4A-4C)',
    applicabilityPattern: '\\b(?:bi[- ]?rads|mammogra|sonomammogra|breast\\s+(?:usg|ultrasound|mri|lesion|mass))\\b',
    question: {
      type: 'choice',
      instructions: 'How are final ACR BI-RADS assessment categories reported on breast imaging?',
      criteria: {
        with_4abc_subcategories: 'Uses BI-RADS 0-6 including 4A/4B/4C subcategories where applicable.',
        basic_0_to_6: 'Uses whole-number BI-RADS 0-6 without 4A/4B/4C subdivision.',
        descriptive_only: 'Omits final BI-RADS category number.',
        mixed: 'Inconsistent use of subcategories.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      with_4abc_subcategories: 'Include ACR BI-RADS category (0–6, preserving 4A/4B/4C subcategories) per breast and overall when dictated.',
      basic_0_to_6: 'Include whole-number BI-RADS category (0–6) per breast/overall without splitting into 4A/4B/4C unless dictated.',
      descriptive_only: 'Describe breast imaging findings without inserting a BI-RADS category unless dictated.',
    },
  },
  {
    id: 'grade_tirads_system',
    category: 'grading_classifications',
    label: 'TI-RADS System (ACR vs EU vs K-TIRADS)',
    applicabilityPattern: '\\b(?:ti[- ]?rads|tirads|thyroid\\s+(?:nodule|lesion|usg|ultrasound)|eu[- ]?tirads|k[- ]?tirads|tr[1-5]\\b)\\b',
    question: {
      type: 'choice',
      instructions: 'Which thyroid nodule risk-stratification system is used?',
      criteria: {
        acr_tirads: 'Uses ACR TI-RADS (TR1-TR5).',
        eu_tirads: 'Uses EU-TIRADS (EU-TIRADS 1-5).',
        k_tirads: 'Uses K-TIRADS (K-TIRADS 2-5).',
        ungraded_narrative: 'Describes thyroid nodules without a TI-RADS system.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      acr_tirads: 'Use ACR TI-RADS (TR1–TR5) with FNA/follow-up thresholds matching dictation.',
      eu_tirads: 'Use EU-TIRADS (1–5) pattern categorization when dictated.',
      k_tirads: 'Use K-TIRADS (2–5) pattern categorization when dictated.',
      ungraded_narrative: 'Describe thyroid nodule ultrasound features without assigning a TI-RADS grade unless dictated.',
    },
  },
  {
    id: 'grade_tirads_points_breakdown',
    category: 'grading_classifications',
    label: 'ACR TI-RADS 5-Category Point Breakdown',
    applicabilityPattern: '\\b(?:acr\\s*ti[- ]?rads|tirads|tr[1-5]\\b|thyroid\\s+nodule[^\\n]{0,250}(?:echogenicity|echogenic\\s+foci|taller[- ]than[- ]wide))\\b',
    question: {
      type: 'noul',
      instructions: 'When assigning ACR TI-RADS, are all five feature categories and/or point totals explicitly broken down?',
      criteria: {
        true_description: 'Lists composition, echogenicity, shape, margin, echogenic foci, and/or total points.',
        false_description: 'Gives only the final TR category (e.g., TR3) without feature/point breakdown.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'List all five ACR TI-RADS descriptors (composition, echogenicity, shape, margin, echogenic foci) and total point score alongside the TR level.',
    noRule: 'State the final TR category concisely without appending an itemized point-scoring table unless dictated.',
  },
  {
    id: 'grade_ni_rads',
    category: 'grading_classifications',
    label: 'NI-RADS Head & Neck Surveillance Category',
    applicabilityPattern: '\\b(?:ni[- ]?rads|head\\s+(?:and|&)\\s+neck\\s+(?:cancer|surveillance|squamous|post[- ]treatment)|primary\\s+site\\s+ni[- ]?rads|post[- ]rt\\s+neck)\\b',
    question: {
      type: 'noul',
      instructions: 'On post-treatment head-and-neck cancer CT/MRI/PET-CT reports, is an ACR NI-RADS score (0-4) assigned separately for primary site and neck nodes?',
      criteria: {
        true_description: 'Reports explicitly assign NI-RADS category for primary site and/or cervical lymph nodes.',
        false_description: 'Post-treatment head/neck surveillance reports omit NI-RADS.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign ACR NI-RADS categories (0–4) separately for the primary site and neck lymph nodes on post-treatment surveillance studies when dictated.',
    noRule: 'Describe post-treatment head-and-neck changes without assigning NI-RADS categories unless dictated.',
  },
  {
    id: 'grade_lund_mackay',
    category: 'grading_classifications',
    label: 'Lund-Mackay CT Score in Sinusitis',
    applicabilityPattern: '\\b(?:lund[- ]?mackay|paranasal\\s+sinus(?:es)?\\s+ct|ct\\s+pns|pns\\s+ct|rhinosinusitis|sinusitis|ostiomeatal|osteomeatal|\\bomc\\b)\\b',
    question: {
      type: 'noul',
      instructions: 'On paranasal sinus CT reports for sinusitis, is a numeric Lund-Mackay score (out of 24) reported?',
      criteria: {
        true_description: 'Includes total and/or per-sinus Lund-Mackay score.',
        false_description: 'Describes sinus mucosal thickening/opacification without Lund-Mackay scoring.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Include the Lund-Mackay CT score (right/left subtotal and total /24) when dictated on paranasal sinus CT reports.',
    noRule: 'Describe sinus opacification and OMC patency qualitatively without adding a Lund-Mackay score unless dictated.',
  },
  {
    id: 'grade_pns_fess_variants',
    category: 'grading_classifications',
    label: 'FESS Pre-Op PNS Checklist (Keros/Onodi/Agger Nasi)',
    applicabilityPattern: '\\b(?:keros|onodi|agger\\s+nasi|haller\\s+cell|concha\\s+bullosa|\\bfess\\b|ct\\s+pns|pns\\s+ct|paranasal\\s+sinus(?:es)?\\s+ct|cribriform|lamina\\s+papyracea)\\b',
    question: {
      type: 'noul',
      instructions: 'Do PNS CT reports routinely include a FESS surgical variant checklist (Keros depth/type, Onodi cell, agger nasi, optic/ICA dehiscence, lamina papyracea)?',
      criteria: {
        true_description: 'Explicitly lists Keros type, Onodi/Haller/agger nasi variants, and bony canal dehiscence negatives.',
        false_description: 'Reports sinus disease without a FESS anatomical variant checklist.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Include the FESS variant checklist (Keros type I–III, Onodi cell, agger nasi, Haller cell, optic/ICA walls, lamina papyracea) when dictated.',
    noRule: 'Report only explicitly dictated sinus variations without injecting unmentioned FESS checklist items.',
  },

  // =========================================================================
  // 1. STANDARDIZED GRADING & CLASSIFICATION SYSTEMS — MSK / SPINE (12 traits)
  // =========================================================================
  {
    id: 'grade_pfirrmann_disc',
    category: 'grading_classifications',
    label: 'Pfirrmann Disc Degeneration Grade',
    applicabilityPattern: '\\b(?:pfirrmann|intervertebral\\s+disc|disc\\s+(?:desiccation|degeneration|bulge|protrusion|extrusion)|mri\\s+(?:ls|lumbar|cervical|thoracic|dorsal)?\\s*spine|(?:lumbar|cervical|thoracic|dorsal|ls)\\s*spine\\s*mri)\\b',
    question: {
      type: 'noul',
      instructions: 'On degenerative spine MRI reports, are intervertebral discs graded using the Pfirrmann scale (I-V)?',
      criteria: {
        true_description: 'Reports explicitly assign Pfirrmann Grade I-V.',
        false_description: 'Disc desiccation/degeneration is described without Pfirrmann grading.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign Pfirrmann disc degeneration grades (I–V) per level when dictated on spine MRI.',
    noRule: 'Describe disc desiccation and height loss descriptively without adding Pfirrmann grades unless dictated.',
  },
  {
    id: 'grade_modic_endplate',
    category: 'grading_classifications',
    label: 'Modic Endplate Signal Classification',
    applicabilityPattern: '\\b(?:modic|endplate\\s+(?:changes?|edema|sclerosis|fatty)|vertebral\\s+endplate|degenerative\\s+endplate|discogenic)\\b',
    question: {
      type: 'noul',
      instructions: 'When vertebral endplate signal changes occur on spine MRI, are they classified as Modic Type I, II, or III?',
      criteria: {
        true_description: 'Uses Modic Type I/II/III (or 1/2/3) labels.',
        false_description: 'Describes endplate edema/fat/sclerosis without Modic typing.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Classify vertebral endplate marrow changes as Modic Type I, II, or III when dictated on spine MRI.',
    noRule: 'Describe endplate marrow edema, fatty change, or sclerosis without attaching Modic labels unless dictated.',
  },
  {
    id: 'grade_lee_foraminal',
    category: 'grading_classifications',
    label: 'Lee Neural Foraminal Stenosis Grading',
    applicabilityPattern: '\\b(?:lee\\s+(?:grade|class)|neural\\s+foramin|foraminal\\s+(?:narrowing|stenosis)|perineural\\s+fat\\s+obliteration|exit\\s+foramin)\\b',
    question: {
      type: 'noul',
      instructions: 'On lumbar/spine MRI reports, is neural foraminal stenosis graded using the Lee scale (0-3) based on perineural fat obliteration and nerve root deformity?',
      criteria: {
        true_description: 'Explicitly references Lee Grade 0-3 or perineural fat obliteration criteria.',
        false_description: 'Uses only mild/moderate/severe foraminal narrowing without Lee grading.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Grade neural foraminal stenosis using the Lee classification (Grades 0–3, noting perineural fat obliteration and root morphology) when dictated.',
    noRule: 'Grade neural foraminal narrowing qualitatively (mild/moderate/severe) without inserting Lee grades unless dictated.',
  },
  {
    id: 'grade_schizas_canal',
    category: 'grading_classifications',
    label: 'Schizas Central Canal Stenosis Grading',
    applicabilityPattern: '\\b(?:schizas|central\\s+(?:spinal\\s+)?canal\\s+stenosis|thecal\\s+sac\\s+compression|cauda\\s+equina[^\\n]{0,250}(?:rootlet|redundant)|canal\\s+narrowing)\\b',
    question: {
      type: 'noul',
      instructions: 'On lumbar spine MRI reports, is central spinal canal stenosis graded with the Schizas scale (Grades A-D)?',
      criteria: {
        true_description: 'Reports explicitly assign Schizas Grade A, B, C, or D (CSF-to-rootlet ratio).',
        false_description: 'Central canal stenosis uses AP diameter or mild/moderate/severe without Schizas grades.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign Schizas central canal stenosis grades (A–D) alongside AP canal diameter when dictated on lumbar MRI.',
    noRule: 'Describe central canal narrowing via AP diameter or qualitative severity without adding Schizas grades unless dictated.',
  },
  {
    id: 'grade_meyerding_listhesis',
    category: 'grading_classifications',
    label: 'Meyerding Spondylolisthesis Grading',
    applicabilityPattern: '\\b(?:meyerding|spondylolisthesis|anterolisthesis|retrolisthesis|pars\\s+interarticularis|spondylolysis)\\b',
    question: {
      type: 'noul',
      instructions: 'When spondylolisthesis/anterolisthesis is present, is a Meyerding grade (Grade I-V) explicitly stated?',
      criteria: {
        true_description: 'Assigns Meyerding Grade I-V (or Grade 1-5) slippage.',
        false_description: 'Reports slippage only in mm/percentage without a Meyerding grade.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Grade anterolisthesis/retrolisthesis using the Meyerding scale (Grade I–V) and preserve any dictated mm offset.',
    noRule: 'Report vertebral slippage distance in millimeters without adding a Meyerding grade unless dictated.',
  },
  {
    id: 'grade_genant_vertebral_fx',
    category: 'grading_classifications',
    label: 'Genant Vertebral Compression Fracture Grade',
    applicabilityPattern: '\\b(?:genant|vertebral\\s+(?:compression|wedge|biconcave|crush)\\s+fracture|height\\s+loss|osteoporotic\\s+fracture|compression\\s+deformity)\\b',
    question: {
      type: 'noul',
      instructions: 'When vertebral compression fractures are reported, is Genant semi-quantitative grading (Grade 1-3 / mild-mod-severe %) applied?',
      criteria: {
        true_description: 'References Genant grade or explicit wedge/biconcave/crush percent height-loss tiers.',
        false_description: 'Compression fractures are reported qualitatively without Genant grading.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Classify vertebral compression fractures using Genant semi-quantitative grading (Grade 1: 20–25%, Grade 2: 25–40%, Grade 3: >40%; wedge/biconcave/crush) when dictated.',
    noRule: 'Describe vertebral height loss directly without forcing Genant grades unless dictated.',
  },
  {
    id: 'grade_kellgren_lawrence',
    category: 'grading_classifications',
    label: 'Kellgren-Lawrence Osteoarthritis Grading',
    applicabilityPattern: '\\b(?:kellgren[- ]?(?:and|&)?[- ]?lawrence|\\bkl\\s*grade\\b|osteoarthritis|osteoarthrosis|joint\\s+space\\s+narrowing|subchondral\\s+sclerosis|marginal\\s+osteophyte)\\b',
    question: {
      type: 'noul',
      instructions: 'On joint radiographs showing osteoarthritis, is a Kellgren-Lawrence (KL) grade (0-4) assigned?',
      criteria: {
        true_description: 'Reports explicitly state Kellgren-Lawrence / KL Grade I-IV (or 0-4).',
        false_description: 'Osteoarthritis is described qualitatively (mild/moderate/severe) without KL grade.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Assign the Kellgren-Lawrence grade (0–4) when reporting knee or hip radiographic osteoarthritis if dictated.',
    noRule: 'Describe joint space narrowing, osteophytes, and sclerosis qualitatively without adding a KL grade unless dictated.',
  },
  {
    id: 'grade_outerbridge_cartilage',
    category: 'grading_classifications',
    label: 'Outerbridge / ICRS Cartilage Grading',
    applicabilityPattern: '\\b(?:outerbridge|\\bicrs\\b|chondromalacia|articular\\s+cartilage|cartilage\\s+(?:loss|defect|fissuring|thinning)|full[- ]thickness\\s+cartilage)\\b',
    question: {
      type: 'noul',
      instructions: 'On joint MRI reports with chondral pathology, is an Outerbridge or ICRS grade (I-IV / 1-4) assigned?',
      criteria: {
        true_description: 'Explicitly assigns Outerbridge or ICRS Grade I-IV.',
        false_description: 'Uses descriptive partial/full-thickness wording without Outerbridge/ICRS grades.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Grade articular cartilage defects using Outerbridge or ICRS (Grades I–IV) when dictated on joint MRI.',
    noRule: 'Describe chondral thinning, fissuring, or full-thickness loss without assigning Outerbridge/ICRS grades unless dictated.',
  },
  {
    id: 'grade_fracture_eponym_system',
    category: 'grading_classifications',
    label: 'Orthopedic Fracture Classification Systems',
    applicabilityPattern: '\\b(?:neer|ao\\s*\\/\\s*ota|ao\\s+spine|salter[- ]harris|schatzker|danis[- ]?weber|weber\\s+(?:type|grade|[abc]\\b)|physeal\\s+fracture|tibial\\s+plateau|proximal\\s+humerus\\s+fracture|malleol(?:ar|us)\\s+fracture)\\b',
    question: {
      type: 'choice',
      instructions: 'Which classification style is used for orthopedic fractures (proximal humerus, physeal, tibial plateau, ankle, long bone)?',
      criteria: {
        explicit_eponym_grade: 'Uses named eponym classifications (Neer, Salter-Harris, Schatzker, Weber).',
        ao_ota_code: 'Uses alphanumeric AO/OTA or AO Spine codes.',
        descriptive_only: 'Describes fracture planes/displacement without named classification codes.',
        mixed: 'Combines descriptive prose and sporadic classifications.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      explicit_eponym_grade: 'Include named orthopedic fracture classifications (Neer, Salter-Harris, Schatzker, Danis-Weber) when dictated.',
      ao_ota_code: 'Include exact AO/OTA or AO Spine alphanumeric classification codes when dictated.',
      descriptive_only: 'Describe fracture location, comminution, angulation, and displacement without inserting eponym/AO codes unless dictated.',
    },
  },
  {
    id: 'grade_meniscal_tear_grade',
    category: 'grading_classifications',
    label: 'Meniscal Signal/Tear Grading (Stoller)',
    applicabilityPattern: '\\b(?:menisc(?:us|al)|stoller|bucket[- ]handle\\s+tear|radial\\s+tear|horizontal\\s+tear|intrameniscal\\s+signal)\\b',
    question: {
      type: 'choice',
      instructions: 'On knee MRI reports, how are meniscal signal changes and tears graded?',
      criteria: {
        stoller_numeric_grade: 'Assigns numeric Stoller/signal Grades 1, 2, or 3 (I-III).',
        morphology_only: 'Uses tear morphology (horizontal, radial, oblique, bucket-handle, root) without Grade 1-3.',
        both: 'Combines Grade 1-3 with tear morphology.',
        mixed: 'Inconsistent meniscal grading.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      stoller_numeric_grade: 'Assign meniscal signal/tear grades (Grade 1–3, Stoller) distinguishing intrameniscal degeneration from articular-surface tears.',
      morphology_only: 'Describe meniscal tears by tear orientation/morphology (horizontal, oblique, radial, bucket-handle, complex) without numeric Grades 1–3 unless dictated.',
      both: 'Include both numeric grade (1–3) and tear morphology/articular surface extension when dictated.',
    },
  },
  {
    id: 'grade_ligament_sprain_grade',
    category: 'grading_classifications',
    label: 'Ligament / Tendon Tear Grading Convention',
    applicabilityPattern: '\\b(?:\\bacl\\b|\\bpcl\\b|\\bmcl\\b|\\blcl\\b|\\batfl\\b|rotator\\s+cuff|supraspinatus|achilles|ligament\\s+(?:tear|sprain)|tendon\\s+(?:tear|tendinopathy))\\b',
    question: {
      type: 'choice',
      instructions: 'How are ligament sprains and tendon tears graded on MSK MRI/USG?',
      criteria: {
        grade_1_to_3: 'Uses numeric Grade I/II/III sprain or tear scale.',
        partial_vs_full_thickness: 'Uses descriptive partial-thickness (low/high-grade or %) vs full-thickness tear wording.',
        both: 'Combines Grade I-III and partial/full-thickness percent wording.',
        mixed: 'Inconsistent across joints.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      grade_1_to_3: 'Grade ligament and tendon injuries using Grade I/II/III terminology when dictated.',
      partial_vs_full_thickness: 'Use partial-thickness (low-grade/high-grade or %) vs full-thickness tear phrasing (with retraction if present) rather than numeric Grades I–III.',
      both: 'Combine Grade I–III with partial/full-thickness depth and retraction details when dictated.',
    },
  },
  {
    id: 'grade_bone_rads',
    category: 'grading_classifications',
    label: 'Bone-RADS / Matrix Classification for Bone Lesions',
    applicabilityPattern: '\\b(?:bone[- ]?rads|incidental\\s+bone\\s+lesion|solitary\\s+bone\\s+lesion|lytic\\s+lesion|sclerotic\\s+lesion|lodwick|zone\\s+of\\s+transition|chondroid\\s+matrix|osteoid\\s+matrix|enchondroma|bone\\s+island)\\b',
    question: {
      type: 'choice',
      instructions: 'How are solitary/incidental bone lesions risk-stratified on CT, MRI, or X-ray?',
      criteria: {
        bone_rads_category: 'Assigns SSR Bone-RADS 1-4 category.',
        lodwick_or_matrix_only: 'Uses zone-of-transition/Lodwick/matrix descriptors without Bone-RADS.',
        descriptive_only: 'Describes lesion appearance narratively without Bone-RADS or Lodwick grading.',
        mixed: 'Varies across cases.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      bone_rads_category: 'Assign SSR Bone-RADS category (1–4) with management recommendation for incidental solitary bone lesions when dictated.',
      lodwick_or_matrix_only: 'Describe zone of transition, cortical integrity, periosteal reaction, and matrix mineralization (chondroid/osteoid/ground-glass) without adding Bone-RADS unless dictated.',
      descriptive_only: 'Describe bone lesion location, size, margins, and matrix neutrally without appending Bone-RADS or Lodwick scores.',
    },
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — CT BRAIN (5 traits)
  // =========================================================================
  {
    id: 'mod_ct_brain_gw_diff',
    category: 'modality_specific',
    label: 'CT Brain Grey-White Differentiation Statement',
    applicabilityPattern: '\\b(?:(?:ncct|cect|ct)\\s+(?:brain|head)|(?:brain|head)\\s+ct)\\b',
    question: {
      type: 'noul',
      instructions: 'On CT Brain reports, is grey-white matter differentiation explicitly stated as maintained/preserved or lost?',
      criteria: {
        true_description: 'Routinely includes an explicit grey-white differentiation line.',
        false_description: 'Omits grey-white differentiation wording in normal/routine CT Brain reports.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include an explicit statement on grey-white matter differentiation in CT Brain reports.',
    noRule: 'Do not inject a boilerplate grey-white differentiation line unless dictated or abnormal.',
  },
  {
    id: 'mod_ct_brain_deep_nuclei',
    category: 'modality_specific',
    label: 'CT Brain Basal Ganglia & Internal Capsule Line',
    applicabilityPattern: '\\b(?:(?:ncct|cect|ct)\\s+(?:brain|head)|(?:brain|head)\\s+ct)\\b',
    question: {
      type: 'noul',
      instructions: 'Do CT Brain reports explicitly mention the bilateral basal ganglia, thalami, and internal capsules?',
      criteria: {
        true_description: 'Dedicated statement covers basal ganglia, thalami, and internal capsules.',
        false_description: 'Groups deep grey structures generically into "brain parenchyma normal".',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly mention bilateral basal ganglia, thalami, and internal capsules in CT Brain findings.',
    noRule: 'Keep normal CT Brain deep grey structures grouped concisely rather than spelling out separate sub-lines unless dictated.',
  },
  {
    id: 'mod_ct_brain_sulci_cisterns',
    category: 'modality_specific',
    label: 'CT Brain Sulci, Cisterns & Midline Shift',
    applicabilityPattern: '\\b(?:(?:ncct|cect|ct)\\s+(?:brain|head)|(?:brain|head)\\s+ct)\\b',
    question: {
      type: 'noul',
      instructions: 'Do CT Brain reports explicitly check sulcal spaces, basal cisterns, and absence/presence of midline shift?',
      criteria: {
        true_description: 'Explicitly comments on sulci/gyri, basal cisterns, and midline shift.',
        false_description: 'Omits one or more of sulci, cisterns, or midline shift statements.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly comment on cerebral sulci, basal cisterns, and midline shift in every CT Brain report.',
    noRule: 'Only include sulci, basal cisterns, or midline shift lines when dictated or clinically pertinent.',
  },
  {
    id: 'mod_ct_brain_posterior_fossa',
    category: 'modality_specific',
    label: 'CT Brain Posterior Fossa Line',
    applicabilityPattern: '\\b(?:(?:ncct|cect|ct)\\s+(?:brain|head)|(?:brain|head)\\s+ct)\\b',
    question: {
      type: 'noul',
      instructions: 'Do CT Brain reports include a dedicated line for the posterior fossa (brainstem, cerebellum, and 4th ventricle)?',
      criteria: {
        true_description: 'Explicitly mentions brainstem, cerebellum, and/or 4th ventricle separately.',
        false_description: 'Omits dedicated posterior fossa review wording.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include a dedicated line covering brainstem, cerebellum, and fourth ventricle in CT Brain reports.',
    noRule: 'Do not add a separate posterior fossa line unless dictated.',
  },
  {
    id: 'mod_ct_brain_calvarium_pns_scalp',
    category: 'modality_specific',
    label: 'CT Brain Calvarium, Mastoids, PNS & Scalp',
    applicabilityPattern: '\\b(?:(?:ncct|cect|ct)\\s+(?:brain|head)|(?:brain|head)\\s+ct)\\b',
    question: {
      type: 'choice',
      instructions: 'How thoroughly are extracranial structures (calvarium/bones, mastoids/PNS, extracranial soft tissues/scalp) checked on CT Brain?',
      criteria: {
        explicit_all_three: 'Explicitly covers calvarium, mastoids/PNS, and extracranial scalp/soft tissues.',
        bone_pns_only: 'Covers calvarium and mastoids/PNS, omitting scalp soft tissues.',
        combined_brief_line: 'Uses a single brief negative line (e.g., "Visualized bones and sinuses normal").',
        omitted: 'Routinely omits calvarium, PNS, and scalp review.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      explicit_all_three: 'Include dedicated negative/positive statements for calvarium/skull base, mastoids/visualized PNS, and extracranial scalp soft tissues on CT Brain.',
      bone_pns_only: 'Include calvarium and mastoids/visualized PNS lines on CT Brain without adding an unmentioned scalp line.',
      combined_brief_line: 'Combine visualized bones, mastoids, and PNS into a single concise closing line on CT Brain.',
      omitted: 'Do not append extracranial bone/PNS/scalp boilerplate lines unless dictated.',
    },
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — HRCT / CECT CHEST (6 traits)
  // =========================================================================
  {
    id: 'mod_chest_lobar_localization',
    category: 'modality_specific',
    label: 'Chest CT Localization Depth (Segment vs Lobe)',
    applicabilityPattern: '\\b(?:hrct\\s+(?:chest|thorax)|cect\\s+(?:chest|thorax)|ct\\s+(?:chest|thorax)|ctpa|bronchopulmonary\\s+segment|right\\s+upper\\s+lobe|left\\s+lower\\s+lobe|lingula)\\b',
    question: {
      type: 'choice',
      instructions: 'On Chest CT reports, to what anatomic precision are lung parenchymal findings localized?',
      criteria: {
        bronchopulmonary_segment: 'Routinely specifies named bronchopulmonary segments (e.g., posterior segment of RUL).',
        lobar_only: 'Localizes to lobes/lingula without routine segmental breakdown.',
        zone_upper_mid_lower: 'Uses zones (upper/mid/lower) rather than lobes or segments.',
        mixed: 'Mixes lobes, segments, and zones.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      bronchopulmonary_segment: 'Preserve exact bronchopulmonary segment names (e.g., apicoposterior segment of left upper lobe) when dictated on Chest CT.',
      lobar_only: 'Localize Chest CT parenchymal findings by lobe/lingula concisely.',
      zone_upper_mid_lower: 'Use upper/mid/lower lung zone descriptors when dictated.',
    },
  },
  {
    id: 'mod_chest_lymph_node_stations',
    category: 'modality_specific',
    label: 'Chest CT Mediastinal Lymph Node Stations',
    applicabilityPattern: '\\b(?:hrct\\s+(?:chest|thorax)|cect\\s+(?:chest|thorax)|ct\\s+(?:chest|thorax)|mediastinal\\s+lymph|pretracheal|subcarinal|precarinal|hilar\\s+lymph|iaslc|station\\s+[247]\\b)\\b',
    question: {
      type: 'choice',
      instructions: 'How are mediastinal/hilar lymph nodes named on Chest CT reports?',
      criteria: {
        iaslc_stations: 'Uses numeric IASLC stations (e.g., 4R, 7, 10L).',
        compartment_names: 'Uses anatomical names only (pretracheal, subcarinal, AP window, hilar).',
        both: 'Gives anatomical name with IASLC station number.',
        mixed: 'Inconsistent usage across Chest CT reports.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      iaslc_stations: 'Label mediastinal/hilar lymph nodes using IASLC station numbers (e.g., station 4R, 7, 10L) when dictated.',
      compartment_names: 'Label mediastinal/hilar lymph nodes by anatomical compartment names (pretracheal, subcarinal, AP window, hilar) without inserting IASLC numbers unless dictated.',
      both: 'Include both anatomical compartment name and IASLC station number (e.g., subcarinal [station 7]).',
    },
  },
  {
    id: 'mod_chest_airways_bronchiectasis',
    category: 'modality_specific',
    label: 'Chest CT Airways & Bronchiectasis Check',
    applicabilityPattern: '\\b(?:hrct\\s+(?:chest|thorax)|cect\\s+(?:chest|thorax)|ct\\s+(?:chest|thorax)|main\\s+bronch|bronchiectasis|mucous\\s+plugging|tree[- ]in[- ]bud|bronchial\\s+wall\\s+thickening)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Chest CT reports routinely include a dedicated airways statement (trachea, central bronchi, bronchiectasis, bronchial wall thickening, mucous plugging)?',
      criteria: {
        true_description: 'Has explicit central airways and/or bronchiectasis line.',
        false_description: 'Omits a dedicated airways line in routine Chest CT reports.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include a dedicated line covering trachea, central bronchi, and absence/presence of bronchiectasis or mucous plugging on Chest CT.',
    noRule: 'Only mention airways or bronchiectasis when explicitly dictated or abnormal.',
  },
  {
    id: 'mod_chest_pleura_pericardium',
    category: 'modality_specific',
    label: 'Chest CT Separate Pleura & Pericardium Lines',
    applicabilityPattern: '\\b(?:hrct\\s+(?:chest|thorax)|cect\\s+(?:chest|thorax)|ct\\s+(?:chest|thorax)|(?:chest|thorax)\\s+ct|pericardial\\s+effusion)\\b',
    question: {
      type: 'noul',
      instructions: 'On Chest CT, are pleura (effusion/pneumothorax) and heart/pericardium given separate structured lines rather than omitted or merged?',
      criteria: {
        true_description: 'Separate explicit statements for pleura and heart/pericardium.',
        false_description: 'Omitted or merged into one brief mediastinum sentence.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Report pleura (effusion, pneumothorax, thickening) and heart/pericardium under separate lines on Chest CT.',
    noRule: 'Keep normal pleura/pericardium brief or grouped unless separately dictated.',
  },
  {
    id: 'mod_chest_osseous_window',
    category: 'modality_specific',
    label: 'Chest CT Osseous Window & Chest Wall Statement',
    applicabilityPattern: '\\b(?:hrct\\s+(?:chest|thorax)|cect\\s+(?:chest|thorax)|ct\\s+(?:chest|thorax)|bone\\s+window|thoracic\\s+cage|bony\\s+thorax|chest\\s+wall|rib\\s+fracture|sternum)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Chest CT reports explicitly mention the visualized bony thoracic cage/osseous window and chest wall soft tissues?',
      criteria: {
        true_description: 'Routinely includes bones/osseous window/chest wall assessment line.',
        false_description: 'Omits osseous window/chest wall statements.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include an explicit statement on visualized osseous cage/thoracic spine and chest wall soft tissues on Chest CT.',
    noRule: 'Omit chest wall/bone-window boilerplate unless dictated.',
  },
  {
    id: 'mod_chest_upper_abdomen_cuts',
    category: 'modality_specific',
    label: 'Chest CT Visualized Upper Abdomen Cuts',
    applicabilityPattern: '\\b(?:hrct\\s+(?:chest|thorax)|cect\\s+(?:chest|thorax)|ct\\s+(?:chest|thorax)|upper\\s+abdomen|visualized\\s+(?:liver|abdomen|sections?\\s+of\\s+(?:the\\s+)?upper\\s+abdomen))\\b',
    question: {
      type: 'noul',
      instructions: 'Do Chest CT reports routinely end findings with a line covering visualized upper abdomen cuts?',
      criteria: {
        true_description: 'Explicitly notes visualized upper abdomen sections (liver, adrenals, spleen, etc.).',
        false_description: 'Ends Chest CT findings without commenting on upper abdominal cuts.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include a closing findings line for visualized sections of the upper abdomen on Chest CT when dictated or standard.',
    noRule: 'Do not append a visualized upper-abdomen line unless dictated.',
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — CT/MRI ABDOMEN-PELVIS (9 traits)
  // =========================================================================
  {
    id: 'mod_abd_hepatic_steatosis_hu',
    category: 'modality_specific',
    label: 'Abdomen CT Hepatic Steatosis HU Reporting',
    applicabilityPattern: '\\b(?:(?:cect|ncct|ct)\\s+(?:whole\\s+)?(?:abdomen|liver)|liver\\s+attenuation|hounsfield|\\bhu\\b.{0,20}liver|steatosis.{0,20}(?:hu|attenuation))\\b',
    question: {
      type: 'noul',
      instructions: 'On Abdomen CT reports noting hepatic steatosis/fatty liver, are quantitative HU values (and/or liver-minus-spleen attenuation) reported?',
      criteria: {
        true_description: 'States numeric HU attenuation of liver (and optionally spleen) for steatosis.',
        false_description: 'Describes hepatic steatosis qualitatively without HU measurements.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.25,
    yesRule: 'Include hepatic CT attenuation in HU (and liver-spleen difference if given) when reporting steatosis on Abdomen CT.',
    noRule: 'Describe diffuse hepatic steatosis qualitatively without inserting HU values unless dictated.',
  },
  {
    id: 'mod_abd_hepatic_portal_veins',
    category: 'modality_specific',
    label: 'Abdomen CT/MRI Hepatic, Portal & IVC Patency',
    applicabilityPattern: '\\b(?:(?:ct|mri|cect|cemri)\\s+(?:abdomen|liver|triphasic)|portal\\s+vein|hepatic\\s+veins?|\\bivc\\b|inferior\\s+vena\\s+cava|splenic\\s+vein|smv)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Abdomen CT/MRI reports explicitly state patency and caliber of the portal vein, hepatic veins, and/or IVC?',
      criteria: {
        true_description: 'Explicitly notes hepatic veins, portal vein, and/or IVC patency.',
        false_description: 'Omits hepatic/portal vein patency lines on routine scans.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include explicit patency statements for the portal vein, hepatic veins, and IVC in Abdomen CT/MRI reports.',
    noRule: 'Only mention hepatic/portal veins or IVC patency when dictated or abnormal.',
  },
  {
    id: 'mod_abd_biliary_gb_cbd_ihbrd',
    category: 'modality_specific',
    label: 'Abdomen Biliary Triad (GB Wall, CBD, IHBRD)',
    applicabilityPattern: '\\b(?:gall\\s*bladder|\\bgb\\b|\\bcbd\\b|common\\s+bile\\s+duct|\\bihbrd?\\b|intrahepatic\\s+biliary|\\bmrcp\\b|cholelithiasis|cholecystitis)\\b',
    question: {
      type: 'noul',
      instructions: 'When evaluating the biliary tree (CT/MRI/MRCP/USG), are gallbladder wall/calculus, CBD caliber, and IHBRD all routinely stated together?',
      criteria: {
        true_description: 'Explicitly reports GB distension/wall/calculi, CBD caliber, and IHBRD status.',
        false_description: 'Uses a generic "GB and biliary tree unremarkable" line without detailing all three.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'State gallbladder distension/wall thickness/calculi, CBD caliber, and presence/absence of IHBRD explicitly.',
    noRule: 'Use concise single-line normal gallbladder/biliary phrasing unless individual metrics are dictated.',
  },
  {
    id: 'mod_abd_pancreas_mpd',
    category: 'modality_specific',
    label: 'Abdomen Pancreas, MPD & Peripancreatic Fat',
    applicabilityPattern: '\\b(?:(?:ct|mri|cect|ncct|cemri)\\s+(?:whole\\s+)?abdomen|mrcp|\\bmpd\\b|main\\s+pancreatic\\s+duct|peripancreatic)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Abdomen CT/MRI reports explicitly state pancreatic parenchymal appearance, main pancreatic duct (MPD) caliber, and peripancreatic fat status?',
      criteria: {
        true_description: 'Addresses parenchyma, MPD dilatation, and peripancreatic fat stranding/fluid.',
        false_description: 'Only writes "Pancreas is normal" without mentioning MPD or peripancreatic fat.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly comment on pancreatic parenchyma, MPD dilatation, and peripancreatic fat stranding/collections.',
    noRule: 'Keep normal pancreas phrasing concise without expanding unmentioned MPD/fat negatives.',
  },
  {
    id: 'mod_abd_spleen_adrenals',
    category: 'modality_specific',
    label: 'Abdomen Separate Spleen & Bilateral Adrenal Lines',
    applicabilityPattern: '\\b(?:(?:ct|mri|cect|ncct|cemri)\\s+(?:whole\\s+)?abdomen|adrenals?|suprarenal)\\b',
    question: {
      type: 'noul',
      instructions: 'Are the spleen and bilateral adrenal glands each given dedicated separate lines/headings on Abdomen CT/MRI?',
      criteria: {
        true_description: 'Separate organ lines for SPLEEN and ADRENALS.',
        false_description: 'Adrenals omitted or merged into another organ paragraph.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'List spleen and bilateral adrenal glands as separate explicit lines/headings in Abdomen CT/MRI reports.',
    noRule: 'Only add separate spleen or adrenal lines if dictated or present in the template.',
  },
  {
    id: 'mod_abd_kub_ureter_vuj',
    category: 'modality_specific',
    label: 'Abdomen/KUB Kidneys, Ureters, VUJ & Bladder Check',
    applicabilityPattern: '\\b(?:\\bkub\\b|ct\\s+kub|ct\\s+urogra|kidneys?|ureters?|\\bvuj\\b|\\bpuj\\b|vesicoureteric|urinary\\s+bladder|nephrolithiasis|urolithiasis)\\b',
    question: {
      type: 'noul',
      instructions: 'Do KUB/Abdomen CT reports explicitly trace kidneys, bilateral ureters, VUJ, and urinary bladder wall/lumen?',
      criteria: {
        true_description: 'Separately covers kidneys, ureters, VUJ, and urinary bladder.',
        false_description: 'Omits ureters or VUJ in routine normal abdomen/KUB reports.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly trace bilateral kidneys, ureters, PUJ/VUJ, and urinary bladder wall/calculi in KUB and Abdomen-Pelvis reports.',
    noRule: 'Mention ureters or VUJ only when dictated or obstructed.',
  },
  {
    id: 'mod_abd_bowel_appendix',
    category: 'modality_specific',
    label: 'Abdomen Bowel Loops, Appendix & Mesentery',
    applicabilityPattern: '\\b(?:(?:ct|cect|ncct|mri)\\s+abdomen|bowel\\s+loops?|small\\s+bowel|large\\s+bowel|colon|appendix|mesenter(?:y|ic)|enterography)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Abdomen CT/MRI reports routinely comment separately on small/large bowel loops, appendix, and mesentery?',
      criteria: {
        true_description: 'Explicitly addresses bowel caliber/wall, appendix visualization/status, and mesentery.',
        false_description: 'Uses minimal or omitted bowel/appendix phrasing.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include explicit statements for bowel loops (caliber/wall), appendix (if visualized), and mesentery in Abdomen CT/MRI reports.',
    noRule: 'Do not inject unmentioned appendix or mesentery lines unless dictated.',
  },
  {
    id: 'mod_abd_nodes_free_fluid_air',
    category: 'modality_specific',
    label: 'Abdomen Lymph Nodes, Free Fluid & Free Air',
    applicabilityPattern: '\\b(?:(?:ct|cect|ncct|mri)\\s+(?:whole\\s+)?abdomen|retroperitoneal|para[- ]?aortic\\s+(?:lymph\\s+)?node|ascites|pneumoperitoneum|free\\s+air|free\\s+fluid)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Abdomen CT reports explicitly check retroperitoneal/pelvic lymph nodes, free fluid/ascites, and pneumoperitoneum/free air?',
      criteria: {
        true_description: 'Explicitly comments on lymph nodes, free fluid, and free air.',
        false_description: 'Omits one or more of those standard peritoneal negatives.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly state absence/presence of retroperitoneal/pelvic lymphadenopathy, free fluid/ascites, and pneumoperitoneum on Abdomen CT.',
    noRule: 'Include lymph node, free fluid, and free air lines only when dictated or pertinent.',
  },
  {
    id: 'mod_abd_pelvic_organs_sex',
    category: 'modality_specific',
    label: 'Abdomen-Pelvis Uterus/Adnexa vs Prostate/SV Lines',
    applicabilityPattern: '\\b(?:uterus|endometrium|myometrium|ovar(?:y|ies|ian)|adnexa|pouch\\s+of\\s+douglas|\\bpod\\b|prostate|seminal\\s+vesicles?|abdomen[- ]?(?:and|&)?[- ]?pelvis)\\b',
    question: {
      type: 'noul',
      instructions: 'On Abdomen-Pelvis or Pelvis reports, are sex-appropriate pelvic organs (uterus/endometrium/ovaries/POD or prostate/seminal vesicles) itemized explicitly?',
      criteria: {
        true_description: 'Explicitly itemizes uterus/ovaries/POD (female) or prostate/seminal vesicles (male).',
        false_description: 'Uses vague "pelvic viscera unremarkable" without organ-specific lines.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Itemize uterus/endometrium/bilateral ovaries/POD (female) or prostate/seminal vesicles (male) explicitly on Abdomen-Pelvis studies.',
    noRule: 'Keep normal pelvic viscera brief unless organ-specific findings are dictated.',
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — MRI BRAIN (5 traits)
  // =========================================================================
  {
    id: 'mod_mri_brain_sequences_listed',
    category: 'modality_specific',
    label: 'MRI Brain Pulse Sequences Listed',
    applicabilityPattern: '\\b(?:(?:mri|mr|cemri)\\s+brain|brain\\s+mri|mprage|flair|swi)\\b',
    question: {
      type: 'noul',
      instructions: 'Do MRI Brain reports explicitly enumerate the acquired pulse sequences and imaging planes (e.g., Axial T1, T2, FLAIR, DWI/ADC, SWI, Sagittal T1)?',
      criteria: {
        true_description: 'Technique lists specific MRI sequences and/or planes.',
        false_description: 'Technique omits sequence lists or simply says "Routine MRI Brain performed".',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'List exact MRI Brain sequences and planes (e.g., T1, T2, FLAIR, DWI/ADC, SWI/GRE, post-contrast if given) in the Technique section.',
    noRule: 'Keep MRI Brain Technique concise without expanding unmentioned pulse sequences.',
  },
  {
    id: 'mod_mri_brain_dwi_adc',
    category: 'modality_specific',
    label: 'MRI Brain Paired DWI/ADC Restriction Phrasing',
    applicabilityPattern: '\\b(?:(?:mri|mr|cemri)\\s+brain|brain\\s+mri|\\bdwi\\b|\\badc\\b|diffusion\\s+restriction|restricted\\s+diffusion)\\b',
    question: {
      type: 'noul',
      instructions: 'On MRI Brain reports, are DWI signal and ADC map correspondence paired explicitly (e.g., "restricted diffusion on DWI with corresponding ADC hypointensity")?',
      criteria: {
        true_description: 'Explicitly pairs DWI hyperintensity with ADC drop/darkening or negative "no restricted diffusion on DWI/ADC".',
        false_description: 'Mentions only DWI or "diffusion" without referencing ADC correlation.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Always pair DWI findings with corresponding ADC map signal (e.g., "no restricted diffusion on DWI/ADC" or "corresponding low ADC").',
    noRule: 'Match the exact dictated DWI phrasing without appending ADC wording unless stated.',
  },
  {
    id: 'mod_mri_brain_swi_blooming',
    category: 'modality_specific',
    label: 'MRI Brain SWI/GRE Blooming Statement',
    applicabilityPattern: '\\b(?:(?:mri|mr|cemri)\\s+brain|brain\\s+mri|\\bswi\\b|\\bgre\\b|blooming|microbleed|susceptibility\\s+artifact|ha?emosiderin)\\b',
    question: {
      type: 'noul',
      instructions: 'Do MRI Brain reports routinely include an explicit SWI/GRE blooming statement (microbleeds, hemorrhage, or calcification)?',
      criteria: {
        true_description: 'Routinely states presence/absence of blooming/susceptibility on SWI or GRE.',
        false_description: 'Mentions SWI/GRE only when abnormal hemorrhage is found.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include an explicit statement regarding susceptibility/blooming on SWI/GRE in MRI Brain reports.',
    noRule: 'Mention SWI/GRE blooming only when dictated or abnormal.',
  },
  {
    id: 'mod_mri_brain_flair_t2',
    category: 'modality_specific',
    label: 'MRI Brain T2/FLAIR Hyperintensity Wording',
    applicabilityPattern: '\\b(?:(?:mri|mr|cemri)\\s+brain|brain\\s+mri|\\bflair\\b|t2\\s*\\/?\\s*flair)\\b',
    question: {
      type: 'noul',
      instructions: 'Do MRI Brain reports explicitly state T2/FLAIR parenchymal signal intensity (including a negative line when normal)?',
      criteria: {
        true_description: 'Explicitly describes T2/FLAIR hyperintensities or normal parenchymal signal intensity.',
        false_description: 'Uses generic "normal brain parenchyma" without mentioning T2/FLAIR signal.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Specify T2/FLAIR parenchymal signal characteristics explicitly (both positive foci and normal negatives) on MRI Brain.',
    noRule: 'Describe MRI Brain parenchyma neutrally without adding "T2/FLAIR" phrasing unless dictated.',
  },
  {
    id: 'mod_mri_brain_flow_voids_sella',
    category: 'modality_specific',
    label: 'MRI Brain Flow Voids/MRA & Pituitary/Sella',
    applicabilityPattern: '\\b(?:mri\\s+brain|mr\\s+brain|flow\\s+void|\\bmra\\b|circle\\s+of\\s+willis|pituitary|sella|infundibul|cavernous\\s+sinus|empty\\s+sella)\\b',
    question: {
      type: 'choice',
      instructions: 'Which secondary intracranial checklist items are routinely stated on MRI Brain reports?',
      criteria: {
        both_flow_voids_and_sella: 'Routinely covers both major arterial flow voids/MRA and pituitary/sella.',
        flow_voids_only: 'Covers arterial flow voids/circle of Willis, omitting sella unless abnormal.',
        sella_only: 'Mentions pituitary/sella, omitting routine flow-void line.',
        omitted: 'Omits both flow voids and sella unless clinically indicated/abnormal.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      both_flow_voids_and_sella: 'Include explicit statements for both major intracranial vascular flow voids/MRA and the pituitary/sella on MRI Brain.',
      flow_voids_only: 'Include major intracranial arterial flow voids on MRI Brain; mention sella/pituitary only when dictated or abnormal.',
      sella_only: 'Include a pituitary/sella line on MRI Brain; mention flow voids only when dictated or abnormal.',
      omitted: 'Do not append boilerplate flow-void or pituitary/sella lines unless dictated.',
    },
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — MRI SPINE (5 traits)
  // =========================================================================
  {
    id: 'mod_spine_numbering_convention',
    category: 'modality_specific',
    label: 'MRI Spine Numbering & Transitional Vertebra Note',
    applicabilityPattern: '\\b(?:mri\\s+(?:ls|lumbar|cervical|thoracic|dorsal|whole)?\\s*spine|transitional\\s+vertebra|\\blstv\\b|sacraliz|lumbariz|castellvi|l5[- ]s1|counted\\s+from\\s+c2)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Spine MRI reports explicitly state the vertebral numbering assumption (e.g., counting from C2 / 5 lumbar-type vertebrae / L5-S1 convention) or transitional vertebra (LSTV) status?',
      criteria: {
        true_description: 'Includes a numbering basis line or transitional vertebra statement.',
        false_description: 'Begins directly at vertebral/disc findings without stating numbering convention.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Include an explicit vertebral numbering convention statement (and note any transitional vertebra/LSTV) at the start of Spine MRI findings.',
    noRule: 'Do not insert a boilerplate vertebral numbering disclaimer unless dictated.',
  },
  {
    id: 'mod_spine_alignment_marrow',
    category: 'modality_specific',
    label: 'MRI Spine Alignment & Marrow Signal Line',
    applicabilityPattern: '\\b(?:mri\\s+(?:ls|lumbar|cervical|thoracic|dorsal|whole)?\\s*spine|lordosis|kyphosis|scoliosis|alignment|marrow\\s+signal|vertebral\\s+bod(?:y|ies))\\b',
    question: {
      type: 'noul',
      instructions: 'Do Spine MRI reports include dedicated statements for spinal alignment/curvature and vertebral body height/marrow signal?',
      criteria: {
        true_description: 'Explicitly covers alignment/lordosis/kyphosis, vertebral height, and marrow signal.',
        false_description: 'Skips alignment or marrow signal statements in routine spine reports.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Report spinal curvature/alignment, vertebral body heights, and bone marrow signal explicitly in Spine MRI reports.',
    noRule: 'Include curvature or marrow lines only when dictated or abnormal.',
  },
  {
    id: 'mod_spine_cord_conus_level',
    category: 'modality_specific',
    label: 'MRI Spine Cord Signal & Conus Level',
    applicabilityPattern: '\\b(?:mri\\s+(?:ls|lumbar|cervical|thoracic|dorsal|whole)?\\s*spine|spinal\\s+cord|conus\\s+medullaris|cauda\\s+equina|myelomalacia|cord\\s+signal|cord\\s+edema)\\b',
    question: {
      type: 'noul',
      instructions: 'On Spine MRI reports, are spinal cord signal intensity and exact conus medullaris termination level (e.g., L1/L1-L2) routinely specified?',
      criteria: {
        true_description: 'Explicitly gives cord signal normality/abnormality and conus level.',
        false_description: 'Omits conus termination level or genericizes cord/cauda review.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'State spinal cord caliber/signal intensity and exact conus medullaris termination level (e.g., L1 body or L1–L2 disc) when dictated on Spine MRI.',
    noRule: 'Only state the exact conus level when dictated.',
  },
  {
    id: 'mod_spine_disc_reporting_layout',
    category: 'modality_specific',
    label: 'MRI Spine Level-by-Level vs Grouped Discs',
    applicabilityPattern: '\\b(?:mri\\s+(?:ls|lumbar|cervical|thoracic|dorsal)?\\s*spine|c[2-7][- ]c[3-7]|l[1-5][- ](?:l[2-5]|s1)|disc\\s+(?:bulge|protrusion|extrusion|herniation))\\b',
    question: {
      type: 'choice',
      instructions: 'How are intervertebral disc levels laid out in Spine MRI reports?',
      criteria: {
        every_level_separate: 'Every individual level (e.g., L1-L2 through L5-S1) gets its own subheading/bullet even if normal.',
        abnormal_separate_normal_grouped: 'Abnormal levels are itemized individually; normal levels are grouped in one summary line.',
        paragraph_narrative: 'Disc levels are described together in continuous narrative prose.',
        mixed: 'Varies inconsistently across spine reports.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      every_level_separate: 'Format Spine MRI disc findings with one separate labeled line/subheading for every level (including normal levels).',
      abnormal_separate_normal_grouped: 'Give each abnormal disc level its own line/bullet and group remaining normal levels into one concise summary line.',
      paragraph_narrative: 'Write Spine MRI disc findings as flowing prose paragraphs without per-level subheadings.',
    },
  },
  {
    id: 'mod_spine_nerve_root_terminology',
    category: 'modality_specific',
    label: 'MRI Spine Nerve Root Contact vs Compression',
    applicabilityPattern: '\\b(?:nerve\\s+root|traversing\\s+(?:l[1-5]|s1)|exiting\\s+(?:c[2-8]|l[1-5])|abutting|impingement|root\\s+compression|lateral\\s+recess)\\b',
    question: {
      type: 'choice',
      instructions: 'How strictly does the radiologist distinguish nerve root mass effect (contact/abutment vs displacement vs compression)?',
      criteria: {
        graded_abut_compress: 'Explicitly distinguishes contacting/abutting, displacing, and compressing (plus exiting vs traversing root).',
        generic_impingement: 'Uses umbrella terms like "impingement" or "indentation" without graduated descriptors.',
        mixed: 'Mixes graded and generic terms.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      graded_abut_compress: 'Distinguish precisely between nerve root contact/abutment, displacement, and compression, always naming exiting vs traversing root and side.',
      generic_impingement: 'Preserve the dictated nerve root descriptor (e.g., impingement/indentation) without upgrading or downgrading severity.',
    },
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — MRI MSK / JOINTS (3 traits)
  // =========================================================================
  {
    id: 'mod_msk_compartment_ligaments',
    category: 'modality_specific',
    label: 'MSK MRI Compartment & Ligament Checklist',
    applicabilityPattern: '\\b(?:mri\\s+(?:right|left|bilateral)?\\s*(?:knee|shoulder|ankle|wrist|hip|elbow)|\\bacl\\b|\\bpcl\\b|\\bmcl\\b|rotator\\s+cuff|labrum|medial\\s+compartment|lateral\\s+compartment|patellofemoral)\\b',
    question: {
      type: 'noul',
      instructions: 'Do joint MRI reports use structured named subheadings for compartments, ligaments, tendons, and menisci/labrum?',
      criteria: {
        true_description: 'Organizes joint MRI under separate anatomical structure subheadings (e.g., ACL, PCL, Medial Meniscus, Cartilage).',
        false_description: 'Writes joint MRI as unsegmented prose paragraphs.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Organize joint MRI reports into explicit anatomical/ligament/tendon/compartment subheadings.',
    noRule: 'Keep joint MRI findings in compact prose paragraphs unless subheadings are dictated.',
  },
  {
    id: 'mod_msk_marrow_edema_effusion',
    category: 'modality_specific',
    label: 'MSK MRI Marrow Edema, Effusion & Baker Cyst',
    applicabilityPattern: '\\b(?:mri\\s+(?:right|left|bilateral)?\\s*(?:knee|shoulder|ankle|wrist|hip|elbow)|marrow\\s+edema|bone\\s+(?:bruise|contusion)|joint\\s+effusion|synovitis|baker(?:\'?s)?\\s+cyst|popliteal\\s+cyst)\\b',
    question: {
      type: 'noul',
      instructions: 'Do joint MRI reports explicitly document bone marrow edema, joint effusion/synovitis, and (for knee) Baker/popliteal cyst?',
      criteria: {
        true_description: 'Explicitly checks marrow edema, joint effusion/synovitis, and Baker cyst (when knee).',
        false_description: 'Omits effusion/synovitis/Baker cyst negatives unless abnormal.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly report bone marrow edema, joint effusion/synovitis, and Baker/popliteal cyst status (on knee MRI).',
    noRule: 'Mention marrow edema, effusion, synovitis, or Baker cyst only when dictated.',
  },
  {
    id: 'mod_msk_cartilage_thickness',
    category: 'modality_specific',
    label: 'MSK MRI Articular Cartilage Defect Detail',
    applicabilityPattern: '\\b(?:articular\\s+cartilage|chondral|chondromalacia|t2\\s+mapping|subchondral\\s+(?:cyst|edema)|patellofemoral|femoral\\s+condyle|tibial\\s+plateau|glenoid\\s+cartilage)\\b',
    question: {
      type: 'noul',
      instructions: 'Do joint MRI reports explicitly comment on articular cartilage thickness/surface defect depth (or T2 mapping/subchondral bone reaction when performed)?',
      criteria: {
        true_description: 'Specifies cartilage thickness loss, fissuring, defect size/depth, subchondral edema, or T2 mapping.',
        false_description: 'Mentions only "cartilage normal" or omits cartilage assessment.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Specify articular cartilage thickness/defect depth, subchondral reaction, and any dictated T2 mapping values on joint MRI.',
    noRule: 'Keep normal articular cartilage statements concise without adding unmentioned thickness/T2-mapping details.',
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — USG / DOPPLER / OB / THYROID (5 traits)
  // =========================================================================
  {
    id: 'mod_usg_fatty_liver_grade',
    category: 'modality_specific',
    label: 'USG Fatty Liver Echotexture Grading',
    applicabilityPattern: '\\b(?:(?:usg|ultrasound)\\s+(?:whole\\s+)?abdomen|fatty\\s+(?:infiltration|liver|change)|hepatic\\s+steatosis|echogenicity[^\\n]{0,250}liver|liver[^\\n]{0,250}echotexture)\\b',
    question: {
      type: 'choice',
      instructions: 'How is fatty liver / hepatic steatosis graded on abdominal ultrasound?',
      criteria: {
        grade_roman_or_arabic: 'Uses numeric/Roman grades (Grade I/II/III or Grade 1/2/3).',
        mild_mod_severe: 'Uses qualitative terms (mild/moderate/severe fatty infiltration).',
        descriptive_only: 'Describes increased echogenicity and vascular blurring without grading.',
        mixed: 'Combines Grade 1-3 and mild/mod/severe inconsistently.',
      },
    },
    choiceThreshold: 0.58,
    choiceRules: {
      grade_roman_or_arabic: 'Grade fatty liver on ultrasound as Grade I/II/III (or Grade 1–3 matching dictation) with echotexture description.',
      mild_mod_severe: 'Describe hepatic steatosis on ultrasound as mild, moderate, or severe fatty infiltration rather than Grade I–III unless dictated.',
      descriptive_only: 'Describe hepatic echogenicity and portal/diaphragm obscuration without assigning a numeric steatosis grade unless dictated.',
    },
  },
  {
    id: 'mod_usg_kub_cmd_shadowing',
    category: 'modality_specific',
    label: 'USG KUB Renal CMD, Shadowing & PVR',
    applicabilityPattern: '\\b(?:(?:usg|ultrasound)\\s+(?:kub|abdomen|renal)|corticomedullary|\\bcmd\\b|posterior\\s+acoustic\\s+shadow|acoustic\\s+shadowing|post[- ]void\\s+residual|\\bpvr\\b|renal\\s+calcul)\\b',
    question: {
      type: 'noul',
      instructions: 'On USG Abdomen/KUB reports, are renal corticomedullary differentiation (CMD), posterior acoustic shadowing of calculi, and post-void residual (PVR) volume routinely documented?',
      criteria: {
        true_description: 'Explicitly notes renal CMD, acoustic shadowing for stones, and bladder PVR volume.',
        false_description: 'Omits CMD, acoustic shadowing, or PVR details in routine KUB scans.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly report renal CMD, posterior acoustic shadowing for calculi, and pre-/post-void urinary bladder volumes (PVR) when dictated on USG KUB/Abdomen.',
    noRule: 'Include CMD, acoustic shadowing, or PVR values only when explicitly dictated.',
  },
  {
    id: 'mod_usg_thyroid_parenchyma',
    category: 'modality_specific',
    label: 'USG Thyroid Lobe Size & Vascularity',
    applicabilityPattern: '\\b(?:(?:usg|ultrasound|sonograph).{0,25}thyroid|thyroid.{0,25}(?:usg|ultrasound|doppler|echotexture|isthmus\\s+thickness|inferno)|thyroiditis)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Thyroid USG reports explicitly give bilateral lobe + isthmus measurements, background parenchymal echotexture, and Doppler vascularity?',
      criteria: {
        true_description: 'Covers right/left lobe dimensions, isthmus AP thickness, background echotexture, and Doppler vascularity.',
        false_description: 'Focuses only on nodules without routine lobe dimensions or vascularity.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Report bilateral thyroid lobe dimensions, isthmus thickness, background echotexture, and color Doppler vascularity on Thyroid USG.',
    noRule: 'Only include lobe dimensions, isthmus thickness, or Doppler vascularity when dictated.',
  },
  {
    id: 'mod_doppler_spectral_indices',
    category: 'modality_specific',
    label: 'Doppler Spectral Waveforms & RI/PI/PSV/EDV',
    applicabilityPattern: '\\b(?:doppler|duplex|spectral\\s+waveform|triphasic|biphasic|monophasic|resistive\\s+index|pulsatility\\s+index|\\bpsv\\b|\\bedv\\b|s\\s*\\/\\s*d\\s+ratio|peak\\s+systolic|end[- ]diastolic)\\b',
    question: {
      type: 'choice',
      instructions: 'How are arterial/fetal/renal Doppler flow findings documented?',
      criteria: {
        full_waveform_and_indices: 'Gives waveform morphology (triphasic/biphasic/AEDF/REDF) plus quantitative RI, PI, PSV, EDV, or S/D.',
        ri_psv_only: 'Reports selective quantitative indices (e.g., PSV or RI/PI only) without full waveform descriptions.',
        qualitative_flow_only: 'Describes color flow/waveform qualitatively without numeric indices.',
        mixed: 'Varies across Doppler studies.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      full_waveform_and_indices: 'Report exact spectral waveform pattern (e.g., triphasic/biphasic/AEDF/REDF) together with all dictated quantitative indices (PSV, EDV, RI, PI, S/D).',
      ri_psv_only: 'Preserve dictated PSV/RI/PI values cleanly without fabricating omitted waveform descriptors.',
      qualitative_flow_only: 'Describe flow direction and waveform qualitatively without inventing numeric RI/PI/PSV/EDV values.',
    },
  },
  {
    id: 'mod_ob_biometry_checklist',
    category: 'modality_specific',
    label: 'Obstetric USG Biometry & Survey Completeness',
    applicabilityPattern: '\\b(?:obstetric|ob\\s+(?:usg|scan|doppler)|growth\\s+scan|anomaly\\s+scan|tiffa|nt\\s*scan|nuchal\\s+translucency|\\bbpd\\b|\\befw\\b|\\bafi\\b|\\bsdp\\b|\\bfhr\\b|placenta\\s+previa|cervical\\s+length)\\b',
    question: {
      type: 'score',
      instructions: 'Rate completeness of the OB ultrasound checklist (BPD/HC/AC/FL/EFW, AFI/SDP, placenta, FHR, cervix, NT/anomaly).',
      criteria: [
        '0 - Brief narrative (1-2 basic fetal parameters).',
        '1 - Core biometry (BPD/HC/AC/FL/EFW), FHR, placenta only.',
        '2 - Full growth metrics plus AFI/SDP and cervical length.',
        '3 - Full checklist adding placenta-os distance and NT/anomaly survey.',
      ],
    },
    scoreRules: [
      'Keep OB ultrasound reports minimal, reporting only the specific dictated fetal parameters.',
      'Include core OB biometry (BPD, HC, AC, FL, EFW), FHR, and placental location concisely.',
      'Structure OB reports with full biometry (BPD, HC, AC, FL, EFW), AFI/SDP, placenta, FHR, and cervical length.',
      'Output a comprehensive structured OB checklist covering biometry, AFI/SDP, placenta/os distance, FHR, cervical length, and NT or targeted anomaly survey strictly per dictated findings.',
    ],
  },

  // =========================================================================
  // 2. MODALITY-SPECIFIC MICRO-HABITS — X-RAY / CHEST PA / MAMMOGRAM (3 traits)
  // =========================================================================
  {
    id: 'mod_cxr_ctr_cp_angles',
    category: 'modality_specific',
    label: 'Chest X-Ray CTR & Costophrenic Angles',
    applicabilityPattern: '\\b(?:chest\\s+(?:x[- ]?ray|radiograph|pa|ap)|\\bcxr\\b|cardiothoracic\\s+ratio|\\bctr\\b|costophrenic|\\bcp\\s+angle|cardiophrenic)\\b',
    question: {
      type: 'noul',
      instructions: 'Do Chest X-ray reports explicitly state cardiothoracic ratio (CTR) / cardiac size and costophrenic (CP) angle status?',
      criteria: {
        true_description: 'Explicitly notes CTR/cardiomediastinal contour and bilateral CP angles (plus cardiophrenic if noted).',
        false_description: 'Omits CTR or CP angle mention in routine Chest X-ray reports.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly document cardiothoracic ratio (CTR) / cardiac silhouette and bilateral costophrenic angles on Chest X-ray reports.',
    noRule: 'Only include CTR values or cardiophrenic angle statements when dictated.',
  },
  {
    id: 'mod_cxr_markings_bones_proj',
    category: 'modality_specific',
    label: 'Chest X-Ray Projection, Markings & Bony Cage',
    applicabilityPattern: '\\b(?:chest\\s+(?:x[- ]?ray|radiograph|pa|ap)|\\bcxr\\b|bronchovascular\\s+markings?|bony\\s+(?:cage|thorax)|inspiratory|rotated|exposure|hemidiaphragm)\\b',
    question: {
      type: 'choice',
      instructions: 'Which baseline quality and anatomical lines are routinely included on Chest X-ray reports?',
      criteria: {
        explicit_all_three: 'Includes projection/exposure note (PA/AP, inspiration/rotation), bronchovascular markings, and bony cage/soft tissues.',
        markings_and_bones: 'Covers bronchovascular markings and bony cage, omitting projection/exposure critique.',
        minimal_prose: 'Short 2-3 sentence summary focusing on lungs/heart only.',
        mixed: 'Inconsistent across Chest X-ray reports.',
      },
    },
    choiceThreshold: 0.56,
    choiceRules: {
      explicit_all_three: 'Include projection/exposure adequacy (PA/AP, inspiration/rotation), bronchovascular markings, and bony cage/soft-tissue lines on Chest X-ray.',
      markings_and_bones: 'Include bronchovascular markings and bony cage lines on Chest X-ray without adding exposure/rotation comments unless dictated.',
      minimal_prose: 'Keep normal Chest X-ray reports ultra-concise (lung fields, heart, CP angles only).',
    },
  },
  {
    id: 'mod_mammo_calc_distortion',
    category: 'modality_specific',
    label: 'Mammogram Calcifications & Distortion Negatives',
    applicabilityPattern: '\\b(?:mammogra|digital\\s+breast\\s+tomosynthesis|\\bdbt\\b|microcalcification|architectural\\s+distortion|skin\\s+thickening|nipple\\s+retraction|axillary\\s+node|clock[- ]face)\\b',
    question: {
      type: 'noul',
      instructions: 'On mammography/DBT reports, are suspicious calcifications, architectural distortion, asymmetries, skin/nipple changes, and axillae explicitly addressed (even when normal) along with clock-face/quadrant localization?',
      criteria: {
        true_description: 'Explicitly lists negatives/positives for calcifications, architectural distortion, asymmetries, skin/nipple, and axillae.',
        false_description: 'Uses a brief generic normal mammogram sentence without listing each feature.',
      },
    },
    yesThreshold: 0.72,
    noThreshold: 0.28,
    yesRule: 'Explicitly address masses (clock-face/quadrant/depth), calcifications (morphology/distribution), architectural distortion, asymmetries, skin/nipple changes, and axillae on mammography/DBT reports.',
    noRule: 'Keep negative mammography reports concise without enumerating unmentioned skin/nipple/axillary lines unless dictated.',
  },
];
