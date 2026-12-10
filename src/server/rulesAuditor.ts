/**
 * Deterministic, rule-based audit — no LLM, no tokens, no key, no cost.
 *
 * This is the default audit mode for a published copy of StackAudit AI:
 * Emily asked for the app to run WITHOUT spending her Google limit, tokens,
 * or daily cap, and no free non-Google provider cleanly runs the full
 * 3-phase LLM panel at volume (see PROVIDERS.md). So when no LLM provider
 * is configured — and no visitor-supplied key is given — the audit still
 * runs, using only static checks over the submitted files.
 *
 * What it can catch: leaked secrets and credentials in pasted code, unsafe
 * code patterns (eval, innerHTML, string-built SQL), wide-open Firestore
 * rules, missing auth on server routes, wildcard dependencies, and basic
 * hygiene (TODOs, console.log leftovers, huge files). What it CANNOT do:
 * judge architecture, grade custom criteria with real evidence, or play a
 * domain-expert persona — the report says so plainly, and every criteria
 * item is graded PARTIAL with "rule-based check only" as its evidence, so
 * a rule-based report can never be mistaken for an AI-panel report.
 *
 * Scores start at 100 per category and drop by severity. The report summary
 * always opens with the rule-based disclaimer.
 */

import type {
  AuditCategoryScores,
  AuditReport,
  AuditedFile,
  CriteriaScorecardItem,
  InputMode,
  TechnicalIssue,
  UrlInspectionMetadata,
} from '../types/audit';
import { selectFilesForAuditBudget } from '../utils/fileFilter';

export const RULES_AUDIT_DISCLAIMER =
  'Rule-based audit — no AI model was called. Static checks only: secrets, unsafe patterns, open Firestore rules, missing auth, and basic hygiene. Architecture judgement, criteria grading, and persona reviews need an LLM provider (bring your own key, or configure one on the server). See PROVIDERS.md.';

interface Finding {
  title: string;
  severity: TechnicalIssue['severity'];
  role: TechnicalIssue['role'];
  filePath: string;
  lineRange?: string;
  riskExplanation: string;
  recommendation: string;
  currentCodeSnippet?: string;
  fixedCodeSnippet?: string;
}

const SECRET_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'AWS access key', re: /AKIA[0-9A-Z]{16}/ },
  { label: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9_]{20,}/ },
  { label: 'Generic API key assignment', re: /(api[_-]?key|apikey)\s*[:=]\s*['"][^'"]{8,}['"]/i },
  { label: 'Password assignment', re: /password\s*[:=]\s*['"][^'"]{4,}['"]/i },
  { label: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { label: 'OpenAI-style key', re: /sk-[A-Za-z0-9]{20,}/ },
  { label: 'Slack token', re: /xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { label: 'Firebase/GCP service-account hint', re: /"private_key"\s*:\s*"-----BEGIN/ },
];

const UNSAFE_PATTERNS: Array<{
  label: string;
  re: RegExp;
  severity: Finding['severity'];
  recommendation: string;
}> = [
  {
    label: 'eval() / Function() constructor',
    re: /\beval\s*\(|new\s+Function\s*\(/,
    severity: 'High',
    recommendation: 'Remove eval()/new Function() — they run arbitrary strings as code. Parse data (JSON.parse) or dispatch on an allow-list instead.',
  },
  {
    label: 'dangerouslySetInnerHTML / innerHTML with untrusted content',
    re: /dangerouslySetInnerHTML|\.innerHTML\s*=/,
    severity: 'High',
    recommendation: 'Render text as text (React escapes it by default). If HTML is truly needed, sanitize it first and keep the allow-list tight.',
  },
  {
    label: 'document.write()',
    re: /document\.write\s*\(/,
    severity: 'Medium',
    recommendation: 'Replace document.write() with DOM updates — it blocks parsing and is an injection vector.',
  },
  {
    label: 'String-built SQL query',
    re: /query\s*\(\s*[`'"][^`'"]*\$\{|query\s*\(\s*['"`][^'"`]*['"`]\s*\+/,
    severity: 'High',
    recommendation: 'Use parameterized queries / prepared statements. Never concatenate user input into SQL.',
  },
  {
    label: 'Math.random() used for security',
    re: /Math\.random\(\)[^;]*(token|secret|password|key|salt)/i,
    severity: 'Medium',
    recommendation: 'Use a cryptographic RNG (crypto.randomBytes / crypto.getRandomValues) for tokens, secrets, and salts.',
  },
];

function lineNumberOf(content: string, index: number): number {
  return content.slice(0, index).split('\n').length;
}

function snippetAround(content: string, index: number): string {
  const lines = content.split('\n');
  const lineIdx = lineNumberOf(content, index) - 1;
  return lines.slice(Math.max(0, lineIdx - 1), lineIdx + 2).join('\n').slice(0, 400);
}

export interface RulesAuditInput {
  projectName: string;
  sourceType: InputMode;
  files: AuditedFile[];
  filteredOutCount: number;
  presetCriteria: Array<{ id: string; label: string; description: string }>;
  customRules: Array<{ id: string; text: string }>;
  urlMetadata?: UrlInspectionMetadata;
}

const DEDUCT: Record<Finding['severity'], number> = {
  Critical: 25,
  High: 15,
  Medium: 8,
  Low: 3,
  Info: 1,
};

function scoreFrom(findings: Finding[], role: Finding['role']): number {
  let score = 100;
  for (const f of findings) {
    if (f.role === role) score -= DEDUCT[f.severity];
  }
  return Math.max(0, score);
}

export function runRulesAudit(input: RulesAuditInput): AuditReport {
  const { selected, omittedCount } = selectFilesForAuditBudget(input.files);
  const findings: Finding[] = [];
  const allText = selected.map((f) => f.content).join('\n');

  // 1. Secrets in submitted content.
  for (const file of selected) {
    for (const pattern of SECRET_PATTERNS) {
      const match = pattern.re.exec(file.content);
      if (match) {
        findings.push({
          title: `Possible secret in code: ${pattern.label}`,
          severity: 'Critical',
          role: 'Application Security Engineer',
          filePath: file.path,
          lineRange: `line ${lineNumberOf(file.content, match.index)}`,
          riskExplanation: `A value matching a ${pattern.label} pattern was found in this file. Secrets in code get committed, copied, and leaked — and this audit report itself would have carried it onward.`,
          recommendation: 'Remove the secret from the code immediately, revoke/rotate it, and move it to an environment variable or secret store. Never commit secrets.',
          currentCodeSnippet: snippetAround(file.content, match.index),
        });
        break;
      }
    }
  }

  // 2. Unsafe code patterns.
  for (const file of selected) {
    for (const pattern of UNSAFE_PATTERNS) {
      const match = pattern.re.exec(file.content);
      if (match) {
        findings.push({
          title: pattern.label,
          severity: pattern.severity,
          role: 'Application Security Engineer',
          filePath: file.path,
          lineRange: `line ${lineNumberOf(file.content, match.index)}`,
          riskExplanation: `Static scan found a ${pattern.label} pattern in this file.`,
          recommendation: pattern.recommendation,
          currentCodeSnippet: snippetAround(file.content, match.index),
        });
      }
    }
  }

  // 3. Firestore rules left wide open.
  for (const file of selected) {
    if (file.path.endsWith('.rules') && /allow\s+read,\s*write\s*:\s*if\s+true/.test(file.content)) {
      findings.push({
        title: 'Firestore rules allow all reads and writes',
        severity: 'Critical',
        role: 'Application Security Engineer',
        filePath: file.path,
        riskExplanation: 'The rules grant any unauthenticated caller full read/write access to the database.',
        recommendation: 'Deny by default and allow only the signed-in owner (ownerId == request.auth.uid with a verified email), as in this repo’s own firestore.rules.',
        currentCodeSnippet: 'allow read, write: if true;',
        fixedCodeSnippet: 'allow read, write: if false; // then open only what each role needs',
      });
    }
  }

  // 4. Server routes with no sign of auth.
  const serverFiles = selected.filter((f) => /server|route|api/i.test(f.path));
  if (serverFiles.length > 0 && !/auth|verifyIdToken|requireAuth|isAuthenticated/i.test(allText)) {
    findings.push({
      title: 'No authentication found on server routes',
      severity: 'High',
      role: 'Application Security Engineer',
      filePath: serverFiles[0].path,
      riskExplanation: 'Server/API files are present but nothing in the submitted code mentions auth, token verification, or an auth guard. Unauthenticated endpoints can be called by anyone.',
      recommendation: 'Require a verified auth token on every API route (see this repo’s src/server/auth.ts) and add a per-user daily quota.',
    });
  }

  // 5. Wildcard dependencies.
  const pkg = selected.find((f) => f.path.endsWith('package.json'));
  if (pkg) {
    try {
      const parsed = JSON.parse(pkg.content) as { dependencies?: Record<string, string> };
      const wildcards = Object.entries(parsed.dependencies ?? {}).filter(([, v]) =>
        ['*', 'latest'].includes(String(v).trim())
      );
      if (wildcards.length > 0) {
        findings.push({
          title: `Wildcard dependency versions: ${wildcards.map(([k]) => k).join(', ')}`,
          severity: 'Medium',
          role: 'Principal Full-Stack Architect',
          filePath: pkg.path,
          riskExplanation: 'Wildcard/latest versions make installs non-reproducible — a future release can break the build or slip in a bad dependency unnoticed.',
          recommendation: 'Pin versions (or use a lockfile and install with --frozen-lockfile in CI/deploy).',
        });
      }
    } catch {
      // Unparseable package.json is not itself a rules-audit finding.
    }
  }

  // 6. Hygiene: TODOs, console.log, huge files.
  let todoCount = 0;
  let consoleCount = 0;
  for (const file of selected) {
    todoCount += (file.content.match(/TODO|FIXME|HACK/g) ?? []).length;
    consoleCount += (file.content.match(/console\.(log|debug)\s*\(/g) ?? []).length;
    if (file.content.length > 100_000) {
      findings.push({
        title: `Very large file: ${file.path} (${Math.round(file.content.length / 1024)} KB)`,
        severity: 'Low',
        role: 'Principal Full-Stack Architect',
        filePath: file.path,
        riskExplanation: 'Oversized files are hard to review, slow to load in editors, and usually hide several responsibilities in one place.',
        recommendation: 'Split the file by responsibility (routes, logic, UI) and keep files focused.',
      });
    }
  }
  if (todoCount > 0) {
    findings.push({
      title: `${todoCount} TODO / FIXME / HACK marker(s) left in code`,
      severity: 'Info',
      role: 'QA & Compliance Lead',
      filePath: selected[0]?.path ?? 'General',
      riskExplanation: 'Unresolved markers mean known unfinished work is shipping as-is.',
      recommendation: 'Triage the markers: fix them, file them as tasks, or remove them if they no longer apply.',
    });
  }
  if (consoleCount > 0) {
    findings.push({
      title: `${consoleCount} console.log/debug call(s) left in code`,
      severity: 'Info',
      role: 'QA & Compliance Lead',
      filePath: selected[0]?.path ?? 'General',
      riskExplanation: 'Debug logging in shipped code leaks internals to anyone with devtools open and adds noise.',
      recommendation: 'Remove debug logs or gate them behind a debug flag that is off in production.',
    });
  }

  const categoryScores: AuditCategoryScores = {
    security: scoreFrom(findings, 'Application Security Engineer'),
    architecture: scoreFrom(findings, 'Principal Full-Stack Architect'),
    databaseAndPerf: 75,
    complianceAndQa: scoreFrom(findings, 'QA & Compliance Lead'),
    domainUx: 70,
  };
  const overallHealthScore = Math.round(
    categoryScores.security * 0.28 +
      categoryScores.architecture * 0.2 +
      categoryScores.databaseAndPerf * 0.18 +
      categoryScores.complianceAndQa * 0.16 +
      categoryScores.domainUx * 0.18
  );

  const technicalIssues: TechnicalIssue[] = findings.map((f, idx) => ({
    id: `rule-issue-${idx}`,
    title: f.title,
    severity: f.severity,
    role: f.role,
    filePath: f.filePath,
    lineRange: f.lineRange,
    riskExplanation: f.riskExplanation,
    recommendation: f.recommendation,
    currentCodeSnippet: f.currentCodeSnippet,
    fixedCodeSnippet: f.fixedCodeSnippet,
  }));

  const criteriaScorecard: CriteriaScorecardItem[] = [
    ...input.presetCriteria.map((c, idx) => ({
      id: `criteria-${idx}`,
      criterionName: c.label,
      source: 'preset' as const,
      grade: 'PARTIAL' as const,
      evidence: 'Rule-based check only — no LLM grading ran, so this cannot be confirmed PASS or FAIL.',
      fileReferences: [] as string[],
      remediation: 'Run the full AI-panel audit (bring your own LLM key) for a real grade.',
    })),
    ...input.customRules.map((r, idx) => ({
      id: `criteria-custom-${idx}`,
      criterionName: r.text.slice(0, 120),
      source: 'custom' as const,
      grade: 'PARTIAL' as const,
      evidence: 'Rule-based check only — no LLM grading ran, so this cannot be confirmed PASS or FAIL.',
      fileReferences: [] as string[],
      remediation: 'Run the full AI-panel audit (bring your own LLM key) for a real grade.',
    })),
  ];

  return {
    id: `audit-rules-${Date.now()}`,
    projectName: input.projectName,
    sourceType: input.sourceType,
    auditedAt: new Date().toISOString(),
    summary: `${RULES_AUDIT_DISCLAIMER} ${findings.length} static finding(s) across ${selected.length} file(s).`,
    detectedDomain: 'General Web Application',
    overallHealthScore,
    securityScore: categoryScores.security,
    userReadinessScore: categoryScores.domainUx,
    categoryScores,
    technicalIssues,
    criteriaScorecard,
    personaReviews: [
      {
        id: 'review-rules-0',
        personaName: 'Rule-Based Auditor',
        roleTitle: 'Deterministic static checks (no AI)',
        starRating: Math.max(1, Math.min(5, Math.round(overallHealthScore / 20))),
        verdictSummary:
          'This report comes from static rules only. It catches concrete, checkable problems — leaked secrets, unsafe patterns, open rules — but it cannot judge whether the app is well designed or pleasant to use.',
        domainAccuracyAndTrust: 'Not assessed — domain judgement needs a human or an AI panel.',
        uxFrictionPoints: ['No UX review ran in rule-based mode.'],
        missingDomainFeatures: ['No domain review ran in rule-based mode.'],
        whatWorksWell:
          findings.length === 0
            ? ['No static findings — the submitted code passes every rule-based check.']
            : [],
        recommendations:
          findings.length > 0
            ? ['Fix the Critical/High findings above first — they are concrete and checkable.']
            : ['For a deeper review, run the AI panel with your own LLM key.'],
      },
    ],
    ...(input.urlMetadata?.liveDomTelemetry
      ? { liveDomTelemetry: input.urlMetadata.liveDomTelemetry }
      : {}),
    filesAuditedCount: selected.length,
    filteredOutCount: input.filteredOutCount + omittedCount,
  };
}
