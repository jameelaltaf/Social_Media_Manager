/**
 * Healthcare advertising safety checks. These are conservative pattern checks that FLAG copy for human review;
 * they never rewrite content and are not a substitute for clinician or legal review.
 */
export type Severity = "clinical" | "claim" | "warning";

export interface SafetyFlag {
  id: string;
  severity: Severity;
  message: string;
  match: string;
}

const rules: { id: string; severity: Severity; re: RegExp; message: string }[] = [
  { id: "guarantee", severity: "claim", re: /\bguarantee(d|s)?\b|\b100\s?%\s?(results?|success)\b|\brisk[- ]free\b/i,
    message: "Guarantee language. Do not promise patients, revenue or outcomes." },
  { id: "statistic", severity: "claim", re: /\b\d+(\.\d+)?\s?(%|x\b|times\b)|\b\d{2,}\s?(new )?(patients|leads|clients|bookings)\b/i,
    message: "Numeric claim. Attach a verifiable source or remove it." },
  { id: "results_claim", severity: "claim", re: /\b(double|triple|10x|skyrocket|explode)\w*\b.*\b(patients|revenue|bookings|leads)\b/i,
    message: "Outcome claim. Make sure it is substantiated and not misleading." },
  { id: "superlative", severity: "warning", re: /\b(#1|number one|the best|best (dentist|clinic|agency)|world[- ]class)\b/i,
    message: "Unverifiable superlative." },
  { id: "testimonial", severity: "claim", re: /(★{3,}|\b(testimonial|review from|said our (patient|client))\b|["“][^"”]{10,}["”]\s*[—-]\s*\w+)/i,
    message: "Looks like a testimonial or quote. Only use real, consented, attributable testimonials." },
  { id: "before_after", severity: "clinical", re: /\bbefore\s*(\/|&|and|-)\s*after\b/i,
    message: "Before/after content. Needs patient consent, clinician review and must not be misleading." },
  { id: "treatment_efficacy", severity: "clinical",
    re: /\b(painless|pain[- ]free|permanent(ly)?|cure[sd]?|no side effects|clinically proven|fda[- ]approved|safe and effective|instant results|whiter in|reverse[sd]? (aging|gum disease))\b/i,
    message: "Treatment benefit or safety statement. Requires clinician review." },
  { id: "treatment_terms", severity: "clinical",
    re: /\b(botox|filler|veneers?|implants?|aligners?|invisalign|whitening|laser|peel|microneedling|prp|root canal)\b.*\b(results?|lasts?|heals?|removes?|fix(es)?|treats?)\b/i,
    message: "Mentions a treatment together with an outcome. Requires clinician review." },
  { id: "patient_privacy", severity: "clinical", re: /\b(patient (name|photo|record)s?|our patient [A-Z][a-z]+)\b/i,
    message: "Possible patient-identifying content. Confirm written consent and privacy compliance." },
];

export function checkSafety(texts: string[]): SafetyFlag[] {
  const flags: SafetyFlag[] = [];
  const seen = new Set<string>();
  const joined = texts.filter(Boolean).join("\n");
  for (const r of rules) {
    const m = joined.match(r.re);
    if (m && !seen.has(r.id)) {
      seen.add(r.id);
      flags.push({ id: r.id, severity: r.severity, message: r.message, match: m[0].slice(0, 120) });
    }
  }
  return flags;
}

export const needsClinicalReview = (flags: SafetyFlag[]) => flags.some((f) => f.severity === "clinical");
