import type { NewCategory } from './categories.repository.js';

/**
 * Starting categories for a university setting. Admins can relabel or deactivate them;
 * sensitivity decides how carefully requests are handled (staff approval, no details in alerts).
 */
export const DEFAULT_CATEGORIES: NewCategory[] = [
  { slug: 'academic', label: 'Academic issues', sensitivity: 'low', defaultUrgency: 'medium', description: 'Marks, exams, registration, lecturers, course problems.' },
  { slug: 'administrative', label: 'Administrative and documents', sensitivity: 'low', defaultUrgency: 'low', description: 'Certificates, transcripts, ID cards, records.' },
  { slug: 'financial', label: 'Fees and financial aid', sensitivity: 'low', defaultUrgency: 'medium', description: 'Fees, scholarships, bursaries, financial hardship.' },
  { slug: 'housing', label: 'Housing and accommodation', sensitivity: 'low', defaultUrgency: 'medium', description: 'Hostels, landlords, eviction, living conditions.' },
  { slug: 'career', label: 'Career guidance', sensitivity: 'low', defaultUrgency: 'low', description: 'Internships, jobs, orientation.' },
  { slug: 'health', label: 'Physical health', sensitivity: 'high', defaultUrgency: 'medium', description: 'Illness, injury, medical care.' },
  { slug: 'mental-health', label: 'Mental health and wellbeing', sensitivity: 'high', defaultUrgency: 'high', description: 'Stress, anxiety, depression, grief, counselling.' },
  { slug: 'disability', label: 'Disability support', sensitivity: 'high', defaultUrgency: 'medium', description: 'Accessibility, accommodations for exams and classes.' },
  { slug: 'discrimination', label: 'Discrimination and rights', sensitivity: 'high', defaultUrgency: 'high', description: 'Unfair treatment, rights violations.' },
  { slug: 'legal', label: 'Legal assistance', sensitivity: 'high', defaultUrgency: 'medium', description: 'Legal advice, disputes, police matters.' },
  { slug: 'harassment', label: 'Harassment and bullying', sensitivity: 'critical', defaultUrgency: 'high', description: 'Harassment, intimidation, bullying, extortion.' },
  { slug: 'sexual-violence', label: 'Sexual harassment and violence', sensitivity: 'critical', defaultUrgency: 'critical', description: 'Sexual harassment, assault, abuse.' },
  { slug: 'safety', label: 'Safety and security', sensitivity: 'critical', defaultUrgency: 'critical', description: 'Immediate danger, threats, insecurity.' },
];
