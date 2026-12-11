export type RoleId = "employee" | "finance" | "engineering" | "sre" | "hr";

export type KnowledgeChunk = {
  chunkId: string;
  documentId: string;
  title: string;
  version: string;
  page: number;
  groups: string[];
  text: string;
};

export type Source = {
  chunk_id: string;
  document_id: string;
  title: string;
  version: string;
  page_number: number;
  quote: string;
};

export type AnswerPayload = {
  state:
    | "answered"
    | "insufficient_evidence"
    | "conflicting_sources"
    | "clarification_required";
  answer: string;
  sources: Source[];
  retrieval_pipeline: string;
  generation_provider: string;
  citation_validation: {
    valid: boolean;
    errors: string[];
  };
  metadata?: {
    request_id: string;
    retrieved_count: number;
    top_k: number;
    latency_ms?: number;
    completed_at?: string;
  };
};

export type PortfolioDocument = {
  id: string;
  title: string;
  category: string;
  version: string;
  effective: string;
  pages: number;
  chunks: number;
  status: "Active" | "Restricted" | "Superseded";
  access: string;
  updated: string;
  groups: string[];
};

export const roles: Array<{
  id: RoleId;
  label: string;
  shortLabel: string;
  groups: string[];
}> = [
  {
    id: "employee",
    label: "Employee workspace",
    shortLabel: "Employee",
    groups: ["employees"],
  },
  {
    id: "finance",
    label: "Finance workspace",
    shortLabel: "Finance",
    groups: ["employees", "finance"],
  },
  {
    id: "engineering",
    label: "Engineering workspace",
    shortLabel: "Engineering",
    groups: ["employees", "engineering"],
  },
  {
    id: "sre",
    label: "SRE workspace",
    shortLabel: "SRE",
    groups: ["employees", "engineering", "sre"],
  },
  {
    id: "hr",
    label: "People Ops workspace",
    shortLabel: "People Ops",
    groups: ["employees", "hr"],
  },
];

export const documents: PortfolioDocument[] = [
  {
    id: "employee-handbook-2026",
    title: "Employee Handbook",
    category: "People",
    version: "2026.1",
    effective: "Jan 1, 2026",
    pages: 3,
    chunks: 3,
    status: "Active",
    access: "All employees",
    updated: "2 hours ago",
    groups: ["employees", "hr", "engineering", "sre", "finance"],
  },
  {
    id: "expense-policy-2026",
    title: "Travel and Expense Policy",
    category: "Finance",
    version: "2026.2",
    effective: "Mar 15, 2026",
    pages: 2,
    chunks: 2,
    status: "Active",
    access: "All employees",
    updated: "1 day ago",
    groups: ["employees", "hr", "engineering", "sre", "finance"],
  },
  {
    id: "information-security-policy-2026",
    title: "Information Security Policy",
    category: "Security",
    version: "2026.1",
    effective: "Feb 1, 2026",
    pages: 3,
    chunks: 3,
    status: "Active",
    access: "All employees",
    updated: "4 days ago",
    groups: ["employees", "hr", "engineering", "sre", "finance"],
  },
  {
    id: "production-deployment-runbook-2026",
    title: "Production Deployment Runbook",
    category: "Engineering",
    version: "2026.3",
    effective: "Apr 1, 2026",
    pages: 3,
    chunks: 3,
    status: "Restricted",
    access: "Engineering + SRE",
    updated: "6 days ago",
    groups: ["engineering", "sre"],
  },
  {
    id: "remote-work-policy-2026",
    title: "Remote Work Policy",
    category: "People",
    version: "2026.1",
    effective: "Jan 15, 2026",
    pages: 2,
    chunks: 2,
    status: "Active",
    access: "All employees",
    updated: "1 week ago",
    groups: ["employees", "hr", "engineering", "sre", "finance"],
  },
  {
    id: "employee-handbook-2025",
    title: "Employee Handbook",
    category: "People",
    version: "2025.1",
    effective: "Jan 1, 2025",
    pages: 1,
    chunks: 1,
    status: "Superseded",
    access: "Excluded from answers",
    updated: "Jan 1, 2026",
    groups: ["employees", "hr", "engineering", "sre", "finance"],
  },
];

export const knowledgeChunks: KnowledgeChunk[] = [
  {
    chunkId: "employee-handbook-2026-p001-c001",
    documentId: "employee-handbook-2026",
    title: "Employee Handbook",
    version: "2026.1",
    page: 1,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Employment Basics. Northstar Technologies uses a 37.5-hour standard work week for full-time employees. New full-time and fixed-term employees complete a 90-calendar-day probation period. Managers conduct a documented review before the probation period ends. Employees must act professionally, protect confidential information, and report harassment or retaliation to People Operations.",
  },
  {
    chunkId: "employee-handbook-2026-p002-c001",
    documentId: "employee-handbook-2026",
    title: "Employee Handbook",
    version: "2026.1",
    page: 2,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Leave and Time Off. Full-time employees receive 20 paid annual-leave days per calendar year. Requests for five or more consecutive working days should be submitted at least four weeks in advance. Full-time employees receive 10 paid sick-leave days per calendar year. Eligible full-time employees receive 16 weeks of paid parental leave after completing six months of service. Contractors are not covered by the employee leave program and should refer to their individual service agreement.",
  },
  {
    chunkId: "employee-handbook-2026-p003-c001",
    documentId: "employee-handbook-2026",
    title: "Employee Handbook",
    version: "2026.1",
    page: 3,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Special Leave and Policy Administration. Employees may take up to five paid working days following the death of an immediate family member. Northstar continues base pay for up to ten working days for jury or required civic duty. When policies conflict, employees should use the document with the newer effective date and ask People Operations to confirm material ambiguity.",
  },
  {
    chunkId: "expense-policy-2026-p001-c001",
    documentId: "expense-policy-2026",
    title: "Travel and Expense Policy",
    version: "2026.2",
    page: 1,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Reimbursable Expenses. The daily meal limit is USD 75 per traveler. The standard lodging limit is USD 250 per night before taxes. Higher lodging costs require written manager approval. An itemized receipt is required for any individual expense over USD 25. Expense reports must be submitted within ten business days. Personal entertainment, traffic fines, minibar purchases, and gym memberships are not reimbursable.",
  },
  {
    chunkId: "expense-policy-2026-p002-c001",
    documentId: "expense-policy-2026",
    title: "Travel and Expense Policy",
    version: "2026.2",
    page: 2,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Approval Requirements. Purchases up to USD 1,000 require the employee's budget owner. Purchases over USD 1,000 require both the budget owner and Finance. Purchases over USD 10,000 also require Chief Financial Officer approval before a commitment is made. International travel requires manager approval and submission at least 14 calendar days before departure.",
  },
  {
    chunkId: "information-security-policy-2026-p001-c001",
    documentId: "information-security-policy-2026",
    title: "Information Security Policy",
    version: "2026.1",
    page: 1,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Information Classification. Northstar uses four information classifications: Public, Internal, Confidential, and Restricted. Confidential and Restricted information must be encrypted in transit and at rest. Restricted information may be stored only in approved systems and may not be copied into personal notes, consumer file-sharing services, or public AI tools.",
  },
  {
    chunkId: "information-security-policy-2026-p002-c001",
    documentId: "information-security-policy-2026",
    title: "Information Security Policy",
    version: "2026.1",
    page: 2,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Security Incident Response. Suspected security incidents must be reported to the Security Operations channel within 15 minutes of discovery. Confirmed compromised production credentials must be revoked or rotated within four hours. Relevant security logs must be preserved for at least 90 days after an incident is opened.",
  },
  {
    chunkId: "information-security-policy-2026-p003-c001",
    documentId: "information-security-policy-2026",
    title: "Information Security Policy",
    version: "2026.1",
    page: 3,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Identity and Device Security. Multi-factor authentication is required for email, source control, production systems, and administrative consoles. Hardware-backed authentication is required for production administrators. Passwords must contain at least 14 characters. Company-managed devices must install critical security updates within seven calendar days.",
  },
  {
    chunkId: "production-deployment-runbook-2026-p001-c001",
    documentId: "production-deployment-runbook-2026",
    title: "Production Deployment Runbook",
    version: "2026.3",
    page: 1,
    groups: ["engineering", "sre"],
    text:
      "Standard Deployment Process. Standard production deployments occur Tuesday through Thursday between 09:00 and 15:00 UTC. Every deployment requires a peer-approved change, passing automated checks, a written rollback procedure, and a named deployment owner. After deployment, the owner monitors errors, latency, and key business metrics for at least 15 minutes.",
  },
  {
    chunkId: "production-deployment-runbook-2026-p002-c001",
    documentId: "production-deployment-runbook-2026",
    title: "Production Deployment Runbook",
    version: "2026.3",
    page: 2,
    groups: ["engineering", "sre"],
    text:
      "Rollback and Incident Escalation. The deployment owner must begin rollback when the service error rate exceeds two percent for five consecutive minutes and the increase is attributable to the change. For a suspected severity-one incident, page the incident commander and primary service on-call within five minutes. Post incident updates at least every 30 minutes while customer impact continues.",
  },
  {
    chunkId: "production-deployment-runbook-2026-p003-c001",
    documentId: "production-deployment-runbook-2026",
    title: "Production Deployment Runbook",
    version: "2026.3",
    page: 3,
    groups: ["engineering", "sre"],
    text:
      "Emergency Changes and Follow-up. An emergency production deployment requires approval from both the incident commander and the affected service's on-call engineer. It still requires a documented rollback procedure. A written post-incident review must be completed within two business days after a severity-one incident is resolved. This runbook is restricted to Engineering and Site Reliability Engineering.",
  },
  {
    chunkId: "remote-work-policy-2026-p001-c001",
    documentId: "remote-work-policy-2026",
    title: "Remote Work Policy",
    version: "2026.1",
    page: 1,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Eligibility and Scheduling. Employees may request a hybrid or remote arrangement after completing the 90-calendar-day probation period. Remote employees must normally be available from 10:00 to 15:00 in their local time zone. Hybrid employees work from their designated office at least two days per week unless a manager approves a temporary exception.",
  },
  {
    chunkId: "remote-work-policy-2026-p002-c001",
    documentId: "remote-work-policy-2026",
    title: "Remote Work Policy",
    version: "2026.1",
    page: 2,
    groups: ["employees", "hr", "engineering", "sre", "finance"],
    text:
      "Security and Equipment. Employees must use the company VPN when connecting from public or shared networks. Approved remote employees may claim up to USD 800 for home-office equipment once every three years. Approved remote employees receive an internet stipend of USD 50 per month and do not need monthly receipts for the standard stipend.",
  },
];

export const stopWords = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "do",
  "does",
  "for",
  "from",
  "how",
  "i",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "or",
  "our",
  "the",
  "to",
  "what",
  "when",
  "where",
  "which",
  "who",
  "with",
]);

const expansions: Record<string, string[]> = {
  pto: ["leave", "annual"],
  cfo: ["chief", "financial", "officer"],
  mfa: ["multi", "factor", "authentication"],
};

export function tokenize(value: string): string[] {
  const tokens = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !stopWords.has(token));

  return tokens.flatMap((token) => [token, ...(expansions[token] ?? [])]);
}

function bestSentence(text: string, queryTokens: Set<string>): string {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 25);

  return (
    sentences
      .map((sentence) => ({
        sentence,
        score: tokenize(sentence).filter((token) => queryTokens.has(token)).length,
      }))
      .sort((a, b) => b.score - a.score)[0]?.sentence ?? text
  );
}

export function answerFromDemoCorpus(
  query: string,
  groups: string[],
): AnswerPayload {
  const queryTokens = new Set(tokenize(query));
  const authorized = knowledgeChunks.filter((chunk) =>
    chunk.groups.some((group) => groups.includes(group)),
  );

  const ranked = authorized
    .map((chunk) => {
      const chunkTokens = tokenize(chunk.text);
      const overlap = chunkTokens.filter((token) => queryTokens.has(token));
      const uniqueOverlap = new Set(overlap);
      const exactBoost = Array.from(queryTokens).reduce(
        (total, token) =>
          total + (chunk.text.toLowerCase().includes(token) ? 0.35 : 0),
        0,
      );
      return {
        chunk,
        score: uniqueOverlap.size + exactBoost,
        coverage:
          queryTokens.size === 0 ? 0 : uniqueOverlap.size / queryTokens.size,
      };
    })
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  if (!best || best.score < 2 || best.coverage < 0.22) {
    return {
      state: "insufficient_evidence",
      answer:
        "I couldn’t find enough authorized evidence in the current knowledge base to answer that. Try asking about leave, expenses, security, remote work, or—if your role allows it—production deployments.",
      sources: [],
      retrieval_pipeline: "embedded_hybrid_demo",
      generation_provider: "extractive",
      citation_validation: { valid: true, errors: [] },
      metadata: {
        request_id: "embedded_demo",
        retrieved_count: 0,
        top_k: 5,
      },
    };
  }

  const sentence = bestSentence(best.chunk.text, queryTokens);
  return {
    state: "answered",
    answer: sentence,
    sources: [
      {
        chunk_id: best.chunk.chunkId,
        document_id: best.chunk.documentId,
        title: best.chunk.title,
        version: best.chunk.version,
        page_number: best.chunk.page,
        quote: sentence,
      },
    ],
    retrieval_pipeline: "embedded_hybrid_demo",
    generation_provider: "extractive",
    citation_validation: { valid: true, errors: [] },
    metadata: {
      request_id: "embedded_demo",
      retrieved_count: Math.min(5, ranked.length),
      top_k: 5,
    },
  };
}
