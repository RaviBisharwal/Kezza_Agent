export type ServiceCategory = {
  id: string;
  label: string;
  summary: string;
  intakePrompt: string;
  options: string[];
};

export type ServiceFamily = {
  id: string;
  label: string;
  description: string;
  categories: ServiceCategory[];
};

/** Intake taxonomy based on Kezza's supplied service overview. */
export const SERVICE_FAMILIES: ServiceFamily[] = [
  {
    id: 'hair',
    label: 'Hair restoration & hair services',
    description: 'Transplant, regrowth, scalp assessment, hair systems and related care.',
    categories: [
      { id: 'hair-transplant', label: 'Hair transplant & reconstruction', summary: 'Surgical restoration and repair enquiries.', intakePrompt: 'Is the concern scalp hair, facial hair, a previous transplant, or a specific area such as the crown or hairline?', options: ['Sapphire FUE', 'DHI / Choi Pen', 'Hairline, crown, temple or sideburn', 'Beard, moustache or eyebrow grafting', 'Revision / repair transplant'] },
      { id: 'hair-regrowth', label: 'Non-surgical hair regrowth', summary: 'Non-surgical options for thinning or hair fall.', intakePrompt: 'Are you looking for a non-surgical option for thinning or hair fall?', options: ['PRP', 'GFC', 'Mesotherapy', 'Low-level laser therapy (LLLT)'] },
      { id: 'hair-assessment', label: 'Hair & scalp assessment', summary: 'Consultation, history and scalp review.', intakePrompt: 'Would you like a hair-loss assessment first?', options: ['Hair consultation', 'Scalp review / digital trichoscopy', 'Cause assessment'] },
      { id: 'scalp-care', label: 'Scalp care', summary: 'Dandruff and other scalp-care enquiries.', intakePrompt: 'Is the concern mainly itching, flaking, irritation, or hair thinning?', options: ['Anti-dandruff care', 'Scalp treatment', 'Dandruff / irritation assessment'] },
      { id: 'womens-hair', label: "Women's hair care", summary: 'Private hair consultation and density concerns.', intakePrompt: 'Would you prefer a private consultation, and is the concern diffuse thinning, a part line, postpartum shedding, or another pattern?', options: ['No-shave / long-hair FUE', 'PRP / GFC', 'Crown or part-line density', 'Cause assessment (clinician-guided)', 'Confidential consultation'] },
      { id: 'white-grey-hair', label: 'White / grey hair removal', summary: 'Electrolysis / micro-epilation assessment.', intakePrompt: 'Is the hair white/grey or dark? This helps route the enquiry for clinical assessment.', options: ['Electrolysis', 'Micro-epilation'] },
      { id: 'hair-replacement', label: 'Non-surgical hair replacement', summary: 'Wigs, custom hair systems and patches.', intakePrompt: 'Are you enquiring about a hair system or wig rather than a regrowth procedure?', options: ['Custom wig', 'Hair system', 'Hair patch'] },
    ],
  },
  {
    id: 'skin',
    label: 'Skin, dermatology & laser',
    description: 'Skin consultation, laser, rejuvenation and medical dermatology enquiries.',
    categories: [
      { id: 'facials', label: 'Facials & skin rejuvenation', summary: 'Hydration, glow and rejuvenation services.', intakePrompt: 'Is the goal cleansing / hydration, glow, or a specific skin concern?', options: ['HydraFacial MD', 'Medical facial', 'PRP / Vampire Glow', 'Glutathione therapy'] },
      { id: 'acne-scars', label: 'Acne & scars', summary: 'Acne-care and acne-scar assessment.', intakePrompt: 'Is acne currently active, or is the main concern old scars, marks, or uneven texture?', options: ['Acne-control program', 'Topical / oral medication enquiry', 'Oil regulation', 'Peel / LED / acne laser', 'Scar care: microneedling / fractional / subcision / PRP'] },
      { id: 'laser-hair', label: 'Laser hair reduction', summary: 'Face and body hair-reduction enquiries.', intakePrompt: 'Which area would you like assessed, and is the hair dark or white/grey?', options: ['Face', 'Underarms', 'Bikini', 'Arms / legs', 'Multiple body areas'] },
      { id: 'pigmentation', label: 'Pigmentation & melasma', summary: 'Uneven tone, tanning and pigmentation concerns.', intakePrompt: 'Is the concern tanning, spots, melasma, or post-acne marks?', options: ['Pigmentation consultation', 'Q-switched Nd:YAG toning enquiry', 'Chemical peel enquiry', 'Melasma program enquiry', 'PRP / glutathione options'] },
      { id: 'facial-aesthetics', label: 'Anti-aging & facial aesthetics', summary: 'Expression lines, volume and skin-tightening enquiries.', intakePrompt: 'Which concern is primary: expression lines, volume, skin laxity, or the under-eye area?', options: ['Botox', 'Dermal fillers', 'HIFU / RF tightening', 'Under-eye rejuvenation', 'Fractional laser'] },
      { id: 'dark-circles', label: 'Dark circles', summary: 'Assessment for under-eye appearance concerns.', intakePrompt: 'Is the concern mainly pigmentation, hollowing / shadow, or bluish discoloration?', options: ['Dark-circle consultation', 'Peel / laser-toning enquiry', 'Tear-trough filler enquiry', 'GFC / PRP enquiry', 'RF microneedling / skincare enquiry'] },
      { id: 'stretch-marks', label: 'Stretch marks', summary: 'Consultation for stretch marks and skin texture.', intakePrompt: 'Which area is affected, and would you like a clinician to assess it?', options: ['Fractional laser enquiry', 'Microneedling RF enquiry', 'Skin boosters / PRP enquiry', 'Consultation'] },
      { id: 'medical-dermatology', label: 'Medical dermatology & minor procedures', summary: 'Route symptoms, growths and medical skin concerns for clinician review.', intakePrompt: 'Please describe the skin concern in your own words; a clinician should assess symptoms or growths.', options: ['Mole / wart / skin tag assessment', 'Eczema / dermatitis / psoriasis', 'Allergy testing', 'Skin infection care'] },
      { id: 'skin-consultation', label: 'Skin consultation', summary: 'Start with a specialist assessment and personalized plan.', intakePrompt: 'Would you like a skin specialist to assess the concern before choosing a service?', options: ['Dermatology consultation', 'Skin analysis', 'Follow-up consultation'] },
    ],
  },
  {
    id: 'weight',
    label: 'Weight management & body sculpting',
    description: 'Assessment, supervised planning and body-contouring enquiries.',
    categories: [
      { id: 'weight-assessment', label: 'BMI & weight assessment', summary: 'A consultation starting point; BMI is for routing, not diagnosis.', intakePrompt: 'Would you like to start with a BMI assessment and clinician consultation?', options: ['BMI assessment', 'Weight-management consultation'] },
      { id: 'weight-plan', label: 'Weight-management plan', summary: 'Supervised nutrition and metabolic planning enquiries.', intakePrompt: 'Are you seeking a broader supervised weight-management plan?', options: ['Clinical nutrition plan', 'Metabolic assessment', 'Doctor-supervised plan'] },
      { id: 'fat-reduction', label: 'Fat reduction & contouring', summary: 'Targeted-area body-contouring enquiries.', intakePrompt: 'Which body area is your priority?', options: ['Cryolipolysis / fat freezing', 'Abdomen / tummy', 'Love handles', 'Thighs / hips', 'Arms / back', 'Double chin', 'Full body / multiple areas'] },
      { id: 'tightening', label: 'Tightening & lifting', summary: 'Skin-toning and body-tightening enquiries.', intakePrompt: 'Is your primary goal contouring, skin tightening, or both?', options: ['RF tightening / skin toning', 'HIFU body sculpting'] },
      { id: 'jawline', label: 'Jawline & double chin', summary: 'Under-chin fullness and jawline-contouring enquiries.', intakePrompt: 'Is the enquiry specifically for under-chin fullness or jawline contouring?', options: ['Jawline consultation', 'Double-chin assessment', 'HIFU / contouring enquiry'] },
    ],
  },
  {
    id: 'pmu',
    label: 'Permanent makeup (PMU)',
    description: 'Brows, eyes, lips and existing PMU consultation enquiries.',
    categories: [
      { id: 'pmu-brows', label: 'Brows', summary: 'Microblading and brow-shading enquiries.', intakePrompt: 'Are you looking for hair-like strokes, shading, or a consultation to choose?', options: ['Microblading', 'Hybrid brows', 'Brow shading'] },
      { id: 'pmu-eyes', label: 'Eyes', summary: 'Eyeliner and lash-line enhancement enquiries.', intakePrompt: 'Would you prefer a subtle lash-line enhancement or a more defined eyeliner look?', options: ['Permanent eyeliner', 'Lash enhancement'] },
      { id: 'pmu-lips', label: 'Lips', summary: 'Lip tint and lip-blush enquiries.', intakePrompt: 'Is your goal tint, definition, or correction of uneven color?', options: ['Lip tint', 'Lip blush'] },
      { id: 'pmu-correction', label: 'Corrections & enhancements', summary: 'Existing PMU should be reviewed before a procedure is quoted.', intakePrompt: 'Do you already have PMU that needs assessment or correction?', options: ['PMU correction / refresh', 'Beauty spot', 'Subtle enhancement'] },
      { id: 'pmu-consult', label: 'Consultation & safety', summary: 'Design mapping, suitability review and aftercare discussion.', intakePrompt: 'A consultation can assess design and suitability before choosing a PMU service.', options: ['PMU consultation', 'Design mapping', 'Patch-test enquiry', 'Follow-up / touch-up'] },
    ],
  },
];

export const SERVICE_WORKFLOWS: Record<string, string> = {
  hair: 'Consultation and assessment → digital hair / scalp analysis → treatment and hairline / zone planning → graft extraction and preparation → implantation (Sapphire or DHI, if clinician-approved) → recovery, aftercare and reviews.',
  skin: 'Consultation → skin analysis → personalized plan → procedure (if suitable) → post-care and follow-up.',
  weight: 'Capture the concern and target area → assessment / consultation → clinician review → record only the clinician-approved plan.',
  pmu: 'Consultation and face analysis → design mapping and client approval → preparation → procedure → aftercare and follow-up.',
};
