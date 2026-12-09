import type {
  AuditReport,
  AuditedFile,
  PresetCriterion,
  TeamRulebook,
  UserPersona,
} from '../types/audit';

export const DEFAULT_PRESET_CRITERIA: PresetCriterion[] = [
  {
    id: 'owasp-top-10',
    label: 'OWASP Top 10 Security',
    category: 'Security',
    description:
      'Checks for injection flaws, broken access control, exposed secrets, XSS sinks, insecure CORS/CSP headers, and vulnerable patterns.',
    enabled: true,
  },
  {
    id: 'gdpr-hipaa-privacy',
    label: 'HIPAA / GDPR Data Privacy',
    category: 'Privacy',
    description:
      'Verifies PII minimization, encryption/hashing of sensitive data, consent flows, audit logging, and safe client-side storage practices.',
    enabled: false,
  },
  {
    id: 'mobile-pwa-readiness',
    label: 'Mobile & PWA Readiness',
    category: 'Frontend',
    description:
      'Inspects viewport configuration, touch target sizing, responsive breakpoints, manifest/service worker presence, and offline resilience.',
    enabled: false,
  },
  {
    id: 'wcag-accessibility',
    label: 'WCAG Accessibility',
    category: 'Accessibility',
    description:
      'Evaluates semantic HTML landmarks, form label pairing, color contrast, keyboard navigation, and screen-reader ARIA correctness.',
    enabled: true,
  },
  {
    id: 'api-rate-limiting',
    label: 'API Rate Limiting & Abuse Prevention',
    category: 'Architecture',
    description:
      'Checks request throttling, payload size limits, brute-force protection, timeout bounds, and resource exhaustion safeguards.',
    enabled: true,
  },
  {
    id: 'db-indexing-performance',
    label: 'Database Indexing & Query Speed',
    category: 'Database',
    description:
      'Audits foreign keys, composite indexes, N+1 query loops, unbounded SELECT queries, and pagination discipline.',
    enabled: true,
  },
  {
    id: 'seo-core-web-vitals',
    label: 'SEO & Core Web Vitals',
    category: 'Performance',
    description:
      'Inspects meta tags, OpenGraph tags, image dimensions/loading, bundle splitting, and render-blocking resources.',
    enabled: false,
  },
];

export const SAMPLE_COIN_VAULT_FILES: AuditedFile[] = [
  {
    path: 'package.json',
    language: 'json',
    size: 468,
    content: `{
  "name": "numisvault-app",
  "version": "1.0.0",
  "type": "module",
  "dependencies": {
    "express": "^4.21.0",
    "pg": "^8.13.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  }
}`,
  },
  {
    path: 'src/db/schema.sql',
    language: 'sql',
    size: 612,
    content: `CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE coin_collections (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  coin_title TEXT NOT NULL,
  mint_year INTEGER NOT NULL,
  mint_mark TEXT,
  sheldon_grade TEXT NOT NULL,
  purchase_price_cents INTEGER,
  estimated_value_cents INTEGER,
  notes TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);`,
  },
  {
    path: 'server.ts',
    language: 'typescript',
    size: 1410,
    content: `import express from 'express';
import { Pool } from 'pg';

const app = express();
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const ADMIN_DEBUG_TOKEN = 'nv_live_debug_99812a';

app.get('/api/coins', async (req, res) => {
  const search = String(req.query.q ?? '');
  // Search coins by title
  const sql = \`SELECT * FROM coin_collections WHERE coin_title ILIKE '%\${search}%' ORDER BY created_at DESC\`;
  const result = await pool.query(sql);
  res.json(result.rows);
});

app.post('/api/coins', async (req, res) => {
  const { userId, coinTitle, mintYear, mintMark, sheldonGrade, purchasePriceCents } = req.body;
  const result = await pool.query(
    'INSERT INTO coin_collections (user_id, coin_title, mint_year, mint_mark, sheldon_grade, purchase_price_cents) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [userId, coinTitle, mintYear, mintMark, sheldonGrade, purchasePriceCents]
  );
  res.status(201).json(result.rows[0]);
});

app.delete('/api/coins/:id', async (req, res) => {
  await pool.query('DELETE FROM coin_collections WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

app.listen(3000);`,
  },
  {
    path: 'src/components/CoinGradingForm.tsx',
    language: 'tsx',
    size: 1620,
    content: `import React, { useState } from 'react';

const GRADE_OPTIONS = ['Good (G-4)', 'Fine (F-12)', 'Very Fine (VF-20)', 'Extremely Fine (EF-40)', 'Uncirculated (MS-60)', 'Gem (MS-65)'];

export function CoinGradingForm({ onSaved }: { onSaved: () => void }) {
  const [coinTitle, setCoinTitle] = useState('');
  const [mintYear, setMintYear] = useState('1921');
  const [mintMark, setMintMark] = useState('');
  const [sheldonGrade, setSheldonGrade] = useState(GRADE_OPTIONS[0]);
  const [price, setPrice] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await fetch('/api/coins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 1,
        coinTitle,
        mintYear: Number(mintYear),
        mintMark,
        sheldonGrade,
        purchasePriceCents: Math.round(Number(price) * 100),
      }),
    });
    onSaved();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <input
        placeholder="Coin Name (e.g. Morgan Silver Dollar)"
        value={coinTitle}
        onChange={(e) => setCoinTitle(e.target.value)}
      />
      <input
        type="number"
        placeholder="Year"
        value={mintYear}
        onChange={(e) => setMintYear(e.target.value)}
      />
      <input
        placeholder="Mint Mark"
        value={mintMark}
        onChange={(e) => setMintMark(e.target.value)}
      />
      <select value={sheldonGrade} onChange={(e) => setSheldonGrade(e.target.value)}>
        {GRADE_OPTIONS.map((g) => (
          <option key={g} value={g}>{g}</option>
        ))}
      </select>
      <input
        type="number"
        placeholder="Purchase Price ($)"
        value={price}
        onChange={(e) => setPrice(e.target.value)}
      />
      <button type="submit">Add to Collection</button>
    </form>
  );
}`,
  },
];

export const SAMPLE_PERSONAS: UserPersona[] = [
  {
    id: 'persona-numismatist',
    name: 'Dr. Arthur Pendelton',
    roleTitle: 'Certified Numismatic Specialist (ANA)',
    type: 'domain_expert',
    background: '25 years appraising US & world coinage, PCGS/NGC grading specialist, auction cataloger.',
    evaluationFocus: ['Sheldon 1–70 scale accuracy', 'Mint marks & varieties', 'Provenance & certification tracking'],
    autoDetected: true,
  },
  {
    id: 'persona-collector',
    name: 'Maya Lin',
    roleTitle: 'Everyday Weekend Coin Collector',
    type: 'everyday_user',
    background: 'Inherited a family coin album and tracks silver dollars and state quarters on mobile.',
    evaluationFocus: ['Clear terminology without jargon', 'Error feedback on forms', 'Fast price & melt value lookup'],
    autoDetected: true,
  },
];

export const SAMPLE_AUDIT_REPORT: AuditReport = {
  id: 'sample-numisvault-audit',
  projectName: 'numisvault-app (Sample Demo Audit)',
  sourceType: 'paste',
  auditedAt: '2026-12-09T14:15:00.000Z',
  detectedDomain: 'Numismatics & Collectible Asset Inventory',
  summary:
    'NumisVault provides a clean foundational schema and form workflow for cataloging coins, but has critical security gaps including unparameterized SQL search, missing authentication/ownership checks on DELETE and POST routes, and a hardcoded debug token. From a numismatic domain perspective, the Sheldon grading scale is truncated at MS-65 and lacks mint mark standardization or certification number fields.',
  overallHealthScore: 54,
  securityScore: 34,
  userReadinessScore: 68,
  categoryScores: {
    security: 34,
    architecture: 58,
    databaseAndPerf: 52,
    complianceAndQa: 48,
    domainUx: 68,
  },
  filesAuditedCount: 4,
  filteredOutCount: 0,
  criteriaScorecard: [
    {
      id: 'crit-owasp',
      criterionName: 'OWASP Top 10 Security',
      source: 'preset',
      grade: 'FAIL',
      evidence:
        'SQL injection via template literal interpolation in GET /api/coins, hardcoded ADMIN_DEBUG_TOKEN in server.ts, and missing authorization checks on DELETE /api/coins/:id.',
      fileReferences: ['server.ts'],
      remediation: 'Use parameterized SQL queries, move secrets to process.env, and enforce session auth + user_id ownership checks.',
    },
    {
      id: 'crit-a11y',
      criterionName: 'WCAG Accessibility',
      source: 'preset',
      grade: 'FAIL',
      evidence:
        'CoinGradingForm renders 5 form inputs and a select element relying solely on placeholder attributes without <label> associations or aria-label attributes.',
      fileReferences: ['src/components/CoinGradingForm.tsx'],
      remediation: 'Pair every input and select with an explicit <label htmlFor="..."> element.',
    },
    {
      id: 'crit-ratelimit',
      criterionName: 'API Rate Limiting & Abuse Prevention',
      source: 'preset',
      grade: 'FAIL',
      evidence:
        'No rate-limiting middleware, no pagination limit on GET /api/coins, and no request payload validation or size cap.',
      fileReferences: ['server.ts'],
      remediation: 'Add express-rate-limit, enforce LIMIT/OFFSET pagination, and validate request bodies with Zod.',
    },
    {
      id: 'crit-db',
      criterionName: 'Database Indexing & Query Speed',
      source: 'preset',
      grade: 'PARTIAL',
      evidence:
        'Foreign key user_id on coin_collections lacks an index, and ILIKE with leading wildcard prevents B-tree index usage.',
      fileReferences: ['src/db/schema.sql', 'server.ts'],
      remediation: 'Add INDEX idx_coin_collections_user_id and a GIN trigram index for title search.',
    },
    {
      id: 'crit-custom-1',
      criterionName: 'Verify all user routes check database ownership',
      source: 'custom',
      grade: 'FAIL',
      evidence:
        'POST /api/coins trusts client-supplied userId in req.body, and DELETE /api/coins/:id deletes by id alone without checking user_id.',
      fileReferences: ['server.ts', 'src/components/CoinGradingForm.tsx'],
      remediation: 'Derive user_id from verified server session and include AND user_id = $2 in DELETE.',
    },
  ],
  technicalIssues: [
    {
      id: 'iss-sqli',
      title: 'SQL Injection via Unescaped Search Parameter',
      severity: 'Critical',
      role: 'Application Security Engineer',
      filePath: 'server.ts',
      lineRange: 'L10-L15',
      riskExplanation:
        'User query parameter req.query.q is interpolated directly into the SQL string passed to pool.query, allowing arbitrary SQL execution and data exfiltration.',
      recommendation:
        'Replace template literal interpolation with parameterized $1 placeholders and escape LIKE wildcards.',
      currentCodeSnippet: `const search = String(req.query.q ?? '');
const sql = \`SELECT * FROM coin_collections WHERE coin_title ILIKE '%\${search}%' ORDER BY created_at DESC\`;
const result = await pool.query(sql);`,
      fixedCodeSnippet: `const search = String(req.query.q ?? '').trim();
const result = await pool.query(
  'SELECT * FROM coin_collections WHERE user_id = $1 AND coin_title ILIKE $2 ORDER BY created_at DESC LIMIT 50',
  [req.user.id, \`%\${search}%\`]
);`,
    },
    {
      id: 'iss-idor',
      title: 'Broken Object Level Authorization (IDOR) on Coin Deletion & Creation',
      severity: 'Critical',
      role: 'Application Security Engineer',
      filePath: 'server.ts',
      lineRange: 'L18-L31',
      riskExplanation:
        'Any unauthenticated caller can delete any collector’s coin record by ID or spoof userId in POST /api/coins.',
      recommendation:
        'Authenticate the caller on the server and scope all queries to the authenticated user ID.',
      currentCodeSnippet: `app.delete('/api/coins/:id', async (req, res) => {
  await pool.query('DELETE FROM coin_collections WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});`,
      fixedCodeSnippet: `app.delete('/api/coins/:id', requireAuth, async (req, res) => {
  const coinId = Number(req.params.id);
  if (!Number.isInteger(coinId) || coinId <= 0) {
    return res.status(400).json({ error: 'Invalid coin ID' });
  }
  const result = await pool.query(
    'DELETE FROM coin_collections WHERE id = $1 AND user_id = $2 RETURNING id',
    [coinId, req.user.id]
  );
  if (result.rowCount === 0) return res.status(404).json({ error: 'Coin not found' });
  res.json({ ok: true });
});`,
    },
    {
      id: 'iss-secret',
      title: 'Hardcoded Debug Token Committed in Server Source',
      severity: 'High',
      role: 'Application Security Engineer',
      filePath: 'server.ts',
      lineRange: 'L8',
      riskExplanation:
        'A static token literal (ADMIN_DEBUG_TOKEN) is committed directly in source control.',
      recommendation:
        'Remove hardcoded credentials and load environment secrets exclusively from process.env.',
      currentCodeSnippet: `const ADMIN_DEBUG_TOKEN = 'nv_live_debug_99812a';`,
      fixedCodeSnippet: `const ADMIN_DEBUG_TOKEN = process.env.ADMIN_DEBUG_TOKEN;`,
    },
    {
      id: 'iss-idx',
      title: 'Missing Foreign-Key Index & Unbounded Query on coin_collections',
      severity: 'Medium',
      role: 'Database & Performance Lead',
      filePath: 'src/db/schema.sql',
      lineRange: 'L8-L19',
      riskExplanation:
        'Queries filtering by user_id and sorting by created_at will trigger sequential table scans as collections grow.',
      recommendation:
        'Create a composite B-tree index on (user_id, created_at DESC) and enforce LIMIT/OFFSET pagination.',
      currentCodeSnippet: `CREATE TABLE coin_collections (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),`,
      fixedCodeSnippet: `CREATE TABLE coin_collections (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ...
);
CREATE INDEX idx_coin_collections_user_created ON coin_collections (user_id, created_at DESC);`,
    },
    {
      id: 'iss-form-ux',
      title: 'Missing Validation, Loading/Error States & Accessible Labels',
      severity: 'Medium',
      role: 'QA & Compliance Lead',
      filePath: 'src/components/CoinGradingForm.tsx',
      lineRange: 'L13-L61',
      riskExplanation:
        'handleSubmit silently ignores failed fetch responses, allows empty coinTitle or negative prices, and lacks <label> elements.',
      recommendation:
        'Add explicit labels, client-side validation, disabled submitting state, and error feedback.',
      currentCodeSnippet: `await fetch('/api/coins', {
  method: 'POST', ...
});
onSaved();`,
      fixedCodeSnippet: `if (!coinTitle.trim()) {
  setError('Coin name is required.');
  return;
}
const res = await fetch('/api/coins', { method: 'POST', ... });
if (!res.ok) {
  setError('Failed to save coin. Please try again.');
  return;
}
onSaved();`,
    },
  ],
  personaReviews: [
    {
      id: 'rev-numismatist',
      personaName: 'Dr. Arthur Pendelton',
      roleTitle: 'Certified Numismatic Specialist (ANA)',
      starRating: 3,
      verdictSummary:
        'Promising cataloging core, but the grading scale and mint mark model fall short of professional numismatic standards.',
      domainAccuracyAndTrust:
        'The Sheldon grading dropdown stops at Gem (MS-65) and omits MS-66 through MS-70, Proof (PF/PR) designations, and Details/Problem grades (Cleaned, Environmental Damage). Mint marks are free-text with no standard presets (P, D, S, O, CC, W).',
      whatWorksWell: [
        'Storing monetary amounts in integer cents prevents floating-point rounding drift.',
        'Separating purchase price from estimated value supports portfolio gain tracking.',
      ],
      uxFrictionPoints: [
        'Free-text mint mark entry invites inconsistent formatting ("San Francisco" vs "S").',
        'No distinction between circulated business strikes and Proof strikes.',
      ],
      missingDomainFeatures: [
        'Third-party grading service tracking (PCGS / NGC / CAC slab certification number & lookup).',
        'Precious metal weight & live silver/gold melt-value floor calculation.',
        'Obverse and reverse image attachment slots for condition verification.',
      ],
      recommendations: [
        'Provide the full Sheldon 1–70 scale including MS-66–MS-70 and Proof/SP designations.',
        'Add optional Grading Service (Raw, PCGS, NGC, ANACS) and Cert Number fields.',
      ],
    },
    {
      id: 'rev-collector',
      personaName: 'Maya Lin',
      roleTitle: 'Everyday Weekend Coin Collector',
      starRating: 3,
      verdictSummary:
        'Simple enough to start typing right away, though I would quickly get confused by raw Sheldon codes and silent form errors.',
      domainAccuracyAndTrust:
        'Having both plain names and codes ("Fine (F-12)") is helpful for beginners, though I do not know how to tell a Good-4 from a Fine-12 without visual guidance.',
      whatWorksWell: [
        'Single-screen quick add flow without multi-page onboarding friction.',
        'Helpful placeholder example ("Morgan Silver Dollar") shows what to type.',
      ],
      uxFrictionPoints: [
        'If the server fails or I forget the coin name, clicking "Add to Collection" gives no error message.',
        'I do not know what to enter in "Mint Mark" if my coin has no letter on it (Philadelphia).',
      ],
      missingDomainFeatures: [
        'Helper tooltip showing where to locate mint marks on common US coins.',
        'Option to mark "No Mint Mark (Philadelphia)" cleanly.',
      ],
      recommendations: [
        'Add clear field labels with a quick "Where is the mint mark?" helper note.',
        'Show immediate inline validation and a confirmation message when a coin is saved.',
      ],
    },
  ],
};

export const BUILT_IN_RULEBOOKS: TeamRulebook[] = [
  {
    id: 'builtin-fintech-launch',
    name: 'FinTech & High-Security Launch Pack',
    description:
      'Strict OWASP, rate limiting, PII isolation, and skeptical buyer trust checks for payment or asset apps.',
    enabledPresetIds: [
      'owasp-top-10',
      'gdpr-hipaa-privacy',
      'api-rate-limiting',
      'db-indexing-performance',
    ],
    customRules: [
      {
        id: 'ft-1',
        text: 'Verify all user routes check database ownership and server session',
        source: 'manual',
      },
      {
        id: 'ft-2',
        text: 'Ensure monetary values use integer cents or fixed-precision decimals, never floats',
        source: 'manual',
      },
    ],
    personas: [
      {
        id: 'ft-p1',
        name: 'Marcus Sterling',
        roleTitle: 'Compliance & Fraud Reviewer',
        type: 'domain_expert',
        background: 'Audits consumer fintech apps for SOC 2 readiness, audit trails, and clear fee disclosures.',
        evaluationFocus: ['Audit logging', 'Clear monetary precision', 'Ownership boundaries'],
      },
      {
        id: 'ft-p2',
        name: 'Elena Vance',
        roleTitle: 'Skeptical First-Time Buyer',
        type: 'everyday_user',
        background: 'Abandons apps immediately if forms fail silently or security/privacy expectations feel unclear.',
        evaluationFocus: ['Trust signals', 'Form error recovery', 'Clarity of pricing'],
      },
    ],
    isBuiltIn: true,
  },
  {
    id: 'builtin-consumer-pwa',
    name: 'Consumer SaaS & Accessibility Pack',
    description:
      'Focuses on WCAG keyboard/label compliance, mobile viewport readiness, Core Web Vitals, and first-time user onboarding.',
    enabledPresetIds: [
      'wcag-accessibility',
      'mobile-pwa-readiness',
      'seo-core-web-vitals',
      'owasp-top-10',
    ],
    customRules: [
      {
        id: 'cs-1',
        text: 'Every form input must have an associated label and clear inline validation message',
        source: 'manual',
      },
      {
        id: 'cs-2',
        text: 'All async actions must render explicit loading and error states',
        source: 'manual',
      },
    ],
    personas: [
      {
        id: 'cs-p1',
        name: 'Priya Nair',
        roleTitle: 'Mobile Power User & Accessibility Advocate',
        type: 'everyday_user',
        background: 'Navigates web apps via keyboard and mobile Safari on the go.',
        evaluationFocus: ['Keyboard focus & labels', 'Mobile touch targets', 'Zero horizontal overflow'],
      },
    ],
    isBuiltIn: true,
  },
];

export const SAMPLE_BASELINE_REPORT: AuditReport = {
  ...SAMPLE_AUDIT_REPORT,
  id: 'sample-numisvault-baseline',
  projectName: 'numisvault-app (Earlier Baseline v0.9)',
  auditedAt: '2026-12-01T09:00:00.000Z',
  overallHealthScore: 42,
  securityScore: 25,
  userReadinessScore: 58,
  categoryScores: {
    security: 25,
    architecture: 48,
    databaseAndPerf: 45,
    complianceAndQa: 40,
    domainUx: 58,
  },
  criteriaScorecard: [
    ...SAMPLE_AUDIT_REPORT.criteriaScorecard,
    {
      id: 'crit-base-extra',
      criterionName: 'Ensure monetary values use integer cents',
      source: 'custom',
      grade: 'PARTIAL',
      evidence: 'Schema uses cents but client form still converts floats directly.',
      fileReferences: ['src/components/CoinGradingForm.tsx'],
    },
  ],
  technicalIssues: [
    ...SAMPLE_AUDIT_REPORT.technicalIssues,
    {
      id: 'iss-base-cors',
      title: 'Wildcard CORS Origin Enabled on Express App',
      severity: 'High',
      role: 'Application Security Engineer',
      filePath: 'server.ts',
      lineRange: 'L5',
      riskExplanation: 'Allowing arbitrary origins with credentials exposes authenticated routes.',
      recommendation: 'Restrict CORS allowlist to known frontend origins.',
    },
  ],
  personaReviews: SAMPLE_AUDIT_REPORT.personaReviews.map((p) => ({
    ...p,
    starRating: 2,
  })),
};

