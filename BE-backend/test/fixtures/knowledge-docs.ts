/**
 * Synthetic knowledge documents for tests and the RAG evaluation (written for SIA; not taken
 * from any real institution). `key` is how evaluation pairs refer to them.
 */
export interface FixtureDocument {
  key: string;
  title: string;
  contentType: 'application/pdf' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' | 'text/markdown';
  filename: string;
  /** PDF: one string per page. DOCX/Markdown: lines (`# ` marks a heading). */
  content: string[];
}

export const FEES_GUIDE: FixtureDocument = {
  key: 'fees',
  title: 'Tuition Fees Payment Guide',
  contentType: 'application/pdf',
  filename: 'fees-guide.pdf',
  content: [
    [
      'Tuition fees are paid at the bursary or through the approved bank account.',
      'The first instalment of tuition fees must be paid before 30 October.',
      'Students keep the bank receipt and show it at the faculty registry.',
    ].join('\n'),
    [
      'Late payment of tuition fees incurs a penalty of 10000 FCFA.',
      'Students in financial hardship may apply for a fee waiver at the Dean of Students office.',
      'A fee waiver application needs a letter and proof of hardship.',
    ].join('\n'),
  ],
};

export const COUNSELLING_LEAFLET: FixtureDocument = {
  key: 'counselling',
  title: 'Counselling Unit Leaflet',
  contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  filename: 'counselling.docx',
  content: [
    '# Counselling sessions',
    'The counselling unit offers free and confidential counselling sessions to every registered student.',
    'Counselling sessions help with stress, anxiety, grief and exam pressure.',
    '# Booking an appointment',
    'Students book a counselling appointment at the counselling unit in block C, Monday to Friday from 8 am to 4 pm.',
  ],
};

export const HOSTEL_RULES: FixtureDocument = {
  key: 'hostel',
  title: 'Hostel Rules and Accommodation',
  contentType: 'text/markdown',
  filename: 'hostel-rules.md',
  content: [
    '# Hostel accommodation',
    'Hostel rooms are allocated by the housing office at the start of each academic year.',
    'Hostel fees are paid each semester at the housing office.',
    '# Visitors',
    'Visitors must leave the hostel by 10 pm and sign the visitors book at the gate.',
  ],
};

export const FIXTURE_DOCUMENTS = [FEES_GUIDE, COUNSELLING_LEAFLET, HOSTEL_RULES];
