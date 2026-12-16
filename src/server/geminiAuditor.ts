import { ThinkingLevel, Type } from '@google/genai';
import type { LlmProvider } from './llmProvider';
import type {
  AuditCategoryScores,
  AuditReport,
  AuditedFile,
  CriteriaScorecardItem,
  InputMode,
  PersonaReview,
  TechnicalIssue,
  UrlInspectionMetadata,
  UserPersona,
} from '../types/audit';
import { selectFilesForAuditBudget } from '../utils/fileFilter';
import { parseModelJson } from './jsonRepair';

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        // Free models sometimes return nothing at all; a retry usually
        // lands on a different model in the rotating roster.
        msg.includes('empty response');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 800 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

/**
 * Run one structured-JSON model call through whichever provider is active
 * (Gemini, Groq, OpenRouter, or any OpenAI-compatible endpoint). The call
 * sites below keep their original Google-style request literals; this
 * adapter translates them into the provider interface.
 */
async function generateStructured(
  provider: LlmProvider,
  args: {
    contents: string;
    config: {
      systemInstruction: string;
      thinkingConfig: { thinkingLevel: ThinkingLevel };
      responseMimeType: string;
      responseSchema: Record<string, unknown>;
    };
  }
): Promise<string> {
  const level = args.config.thinkingConfig.thinkingLevel;
  const thinking = level === ThinkingLevel.HIGH ? 'high' : level === ThinkingLevel.LOW ? 'low' : 'medium';
  const first = await provider.generateJson({
    systemPrompt: args.config.systemInstruction,
    userPrompt: args.contents,
    schema: args.config.responseSchema,
    thinking,
  });
  if (parseModelJson(first)) return first;

  // Free models sometimes answer in prose or broken JSON. One retry
  // with an explicit format demand rescues most of those audits
  // instead of failing the whole run.
  const second = await provider.generateJson({
    systemPrompt: args.config.systemInstruction,
    userPrompt:
      `${args.contents}\n\nIMPORTANT: Your previous reply was not valid JSON. ` +
      'Reply with ONLY the JSON object matching the schema — no markdown fences, ' +
      'no commentary before or after, no trailing commas.',
    schema: args.config.responseSchema,
    thinking,
  });
  return second;
}

/**
 * Parse model JSON tolerantly (fences, prose, trailing commas,
 * truncation — see jsonRepair.ts), throwing a clear error only when
 * nothing usable can be recovered.
 */
function parseJsonOrThrow(text: string, label: string): Record<string, unknown> {
  const parsed = parseModelJson(text ?? '');
  if (!parsed) {
    throw new Error(
      `The audit model returned invalid JSON for ${label}, even after a retry. ` +
        'The audit was not completed — run it again; free models vary run to run.'
    );
  }
  return parsed;
}

function buildCodebaseBundleText(
  files: AuditedFile[],
  urlMetadata?: UrlInspectionMetadata
): { bundleText: string; selectedCount: number; omittedCount: number } {
  const { selected, omittedCount } = selectFilesForAuditBudget(files);
  const parts: string[] = [];

  if (urlMetadata) {
    parts.push('=== LIVE URL / REPOSITORY INSPECTION METADATA ===');
    parts.push(JSON.stringify(urlMetadata, null, 2));
    parts.push('');
  }

  parts.push(`=== AUDITED FILE MANIFEST (${selected.length} files included) ===`);
  for (const f of selected) {
    parts.push(`- ${f.path} (${f.language}, ${f.size} bytes)`);
  }
  parts.push('');

  for (const f of selected) {
    parts.push(`--- FILE: ${f.path} ---`);
    parts.push(f.content);
    parts.push('');
  }

  return {
    bundleText: parts.join('\n'),
    selectedCount: selected.length,
    omittedCount,
  };
}

export async function detectDomainPersonas(
  provider: LlmProvider,
  files: AuditedFile[],
  projectName: string,
  urlMetadata?: UrlInspectionMetadata
): Promise<{ detectedDomain: string; personas: UserPersona[] }> {
  const { bundleText } = buildCodebaseBundleText(files.slice(0, 20), urlMetadata);

  const response = await withRetry(() =>
    generateStructured(provider, {
      contents: `Analyze this application ("${projectName}") and generate 3 distinct, hyper-relevant user and domain-expert personas to peer-review it.
Always include at least 1 seasoned Domain Specialist/Practitioner (e.g., Certified Numismatic Specialist for a coin app, Certified Personal Trainer for a fitness app, HIPAA Compliance Officer for health, etc.) and 1–2 realistic End Users (e.g., skeptical first-time user, mobile power user).

CODEBASE CONTEXT:
${bundleText.slice(0, 75_000)}`,
      config: {
        systemInstruction:
          'You are a Principal Product Researcher. Detect the exact industry domain of the software and generate realistic domain-expert and user personas who will critique domain accuracy, UX friction, and missing domain features.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedDomain: {
              type: Type.STRING,
              description: 'Specific domain of the app (e.g. "Numismatics & Coin Collection", "Personal Fitness Coaching").',
            },
            personas: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  roleTitle: { type: Type.STRING },
                  type: {
                    type: Type.STRING,
                    description: 'Must be either "domain_expert" or "everyday_user"',
                  },
                  background: { type: Type.STRING },
                  evaluationFocus: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['name', 'roleTitle', 'type', 'background', 'evaluationFocus'],
              },
            },
          },
          required: ['detectedDomain', 'personas'],
        },
      },
    })
  );

  const parsed = parseJsonOrThrow(response, 'persona detection') as {
    detectedDomain?: string;
    personas?: Array<{
      name: string;
      roleTitle: string;
      type: string;
      background: string;
      evaluationFocus: string[];
    }>;
  };

  const personas: UserPersona[] = (parsed.personas ?? []).slice(0, 4).map((p, idx) => ({
    id: `auto-persona-${Date.now()}-${idx}`,
    name: p.name,
    roleTitle: p.roleTitle,
    type: p.type === 'domain_expert' ? 'domain_expert' : 'everyday_user',
    background: p.background,
    evaluationFocus: p.evaluationFocus ?? [],
    autoDetected: true,
  }));

  return {
    detectedDomain: parsed.detectedDomain || 'General Web Application',
    personas,
  };
}

export interface AuditInputPayload {
  projectName: string;
  sourceType: InputMode;
  files: AuditedFile[];
  filteredOutCount: number;
  presetCriteria: Array<{ id: string; label: string; description: string }>;
  customRules: Array<{ id: string; text: string }>;
  personas: UserPersona[];
  urlMetadata?: UrlInspectionMetadata;
}

export async function runMultiPerspectiveAudit(
  provider: LlmProvider,
  payload: AuditInputPayload,
  onProgress: (stepId: string, status: 'active' | 'done', detail?: string) => void
): Promise<AuditReport> {

  onProgress('prepare', 'active', 'Prioritizing source files and building audit context...');
  const { bundleText, selectedCount, omittedCount } = buildCodebaseBundleText(
    payload.files,
    payload.urlMetadata
  );
  const totalFilteredOut = payload.filteredOutCount + omittedCount;
  onProgress('prepare', 'done', `${selectedCount} source files indexed (${totalFilteredOut} ignored/excluded).`);

  // Ensure we have personas if none were explicitly added
  let activePersonas = payload.personas;
  let detectedDomainHint = 'Web Application';
  if (activePersonas.length === 0) {
    onProgress('personas', 'active', 'Auto-detecting domain specialist and user personas...');
    const detected = await detectDomainPersonas(
      provider,
      payload.files,
      payload.projectName,
      payload.urlMetadata
    );
    activePersonas = detected.personas;
    detectedDomainHint = detected.detectedDomain;
  }

  onProgress('security_arch', 'active', 'Security Engineer, Architect, and Database Lead auditing codebase...');
  onProgress('qa_criteria', 'active', 'QA & Compliance Lead grading presets and custom criteria...');
  onProgress('personas', 'active', 'Simulating domain-expert and end-user walkthroughs...');

  const criteriaLines = [
    ...payload.presetCriteria.map((c) => `[PRESET] ${c.label}: ${c.description}`),
    ...payload.customRules.map((r) => `[CUSTOM] ${r.text}`),
  ];

  // Phase A: Engineering Panel (Security + Principal Architect + DB/Performance)
  const engineeringPromise = withRetry(() =>
    generateStructured(provider, {
      contents: `Audit the following project "${payload.projectName}" from the perspectives of:
1. Application Security Engineer (OWASP Top 10, secrets/API keys, auth/RBAC/IDOR, injection, XSS, insecure CORS/CSP headers, vulnerable dependencies)
2. Principal Full-Stack Architect (folder structure, state management, API error handling, rate limiting, scalability)
3. Database & Performance Lead (schema design, missing indexes, N+1 queries, unbounded queries, bundle & rendering performance)
4. QA & Compliance Lead (edge cases, loading/error states, validation, deployment readiness)

Return concrete, evidence-backed findings referencing exact file paths from the manifest, with realistic "currentCodeSnippet" and "fixedCodeSnippet" patches where applicable.

CODEBASE:
${bundleText}`,
      config: {
        systemInstruction:
          'You are a strict principal engineering audit panel. Only report findings supported by actual evidence in the provided files or HTTP headers. Be concise, accurate, and actionable. Provide valid scores 0-100.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedDomain: { type: Type.STRING },
            summary: { type: Type.STRING },
            securityScore: { type: Type.INTEGER },
            architectureScore: { type: Type.INTEGER },
            databaseAndPerfScore: { type: Type.INTEGER },
            complianceAndQaScore: { type: Type.INTEGER },
            technicalIssues: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  severity: {
                    type: Type.STRING,
                    description: 'One of: Critical, High, Medium, Low, Info',
                  },
                  role: {
                    type: Type.STRING,
                    description:
                      'One of: Application Security Engineer, Principal Full-Stack Architect, Database & Performance Lead, QA & Compliance Lead',
                  },
                  filePath: { type: Type.STRING },
                  lineRange: { type: Type.STRING },
                  riskExplanation: { type: Type.STRING },
                  recommendation: { type: Type.STRING },
                  currentCodeSnippet: { type: Type.STRING },
                  fixedCodeSnippet: { type: Type.STRING },
                },
                required: ['title', 'severity', 'role', 'filePath', 'riskExplanation', 'recommendation'],
              },
            },
          },
          required: [
            'detectedDomain',
            'summary',
            'securityScore',
            'architectureScore',
            'databaseAndPerfScore',
            'complianceAndQaScore',
            'technicalIssues',
          ],
        },
      },
    })
  ).then((res) => {
    onProgress('security_arch', 'done', 'Engineering & Database review complete.');
    return res;
  });

  // Phase B: QA Criteria Scorecard (only if criteria exist, otherwise empty array)
  const criteriaPromise =
    criteriaLines.length > 0
      ? withRetry(() =>
          generateStructured(provider, {
                  contents: `Grade EVERY single criterion listed below strictly as PASS, FAIL, or PARTIAL based on concrete evidence in "${payload.projectName}". Do not skip any criterion.

CRITERIA TO GRADE:
${criteriaLines.map((line, i) => `${i + 1}. ${line}`).join('\n')}

CODEBASE:
${bundleText}`,
            config: {
              systemInstruction:
                'You are a strict QA & Compliance Lead. Grade every single requested preset and custom rule individually as PASS, FAIL, or PARTIAL with exact file evidence and remediation.',
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  scorecard: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        criterionName: { type: Type.STRING },
                        source: {
                          type: Type.STRING,
                          description: 'Either "preset" or "custom"',
                        },
                        grade: {
                          type: Type.STRING,
                          description: 'Strictly one of: PASS, FAIL, PARTIAL',
                        },
                        evidence: { type: Type.STRING },
                        fileReferences: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        remediation: { type: Type.STRING },
                      },
                      required: ['criterionName', 'source', 'grade', 'evidence', 'fileReferences'],
                    },
                  },
                },
                required: ['scorecard'],
              },
            },
          })
        ).then((res) => {
          onProgress('qa_criteria', 'done', `${criteriaLines.length} rules graded PASS / FAIL / PARTIAL.`);
          return res;
        })
      : Promise.resolve(null).then(() => {
          onProgress('qa_criteria', 'done', 'No custom or preset criteria selected.');
          return null;
        });

  // Phase C: Dynamic Peer & Domain User Persona Walkthroughs
  const personaPromise = withRetry(() =>
    generateStructured(provider, {
      contents: `Simulate realistic, in-voice user & domain-specialist walkthrough reviews of "${payload.projectName}" for EACH of the following personas:

PERSONAS:
${activePersonas
  .map(
    (p, i) =>
      `${i + 1}. ${p.name} (${p.roleTitle}) [${p.type}] — Background: ${p.background}. Focus: ${p.evaluationFocus.join(', ')}`
  )
  .join('\n')}

For EACH persona, evaluate:
1. Domain Accuracy & Trust (terminology, industry formulas, grading/data models, workflows)
2. End-to-End UX Friction (confusing copy, silent errors, dead ends, mobile friction)
3. Missing Domain Features (critical expectations for real users or experts)
4. What Works Well & Actionable Domain Recommendations
5. A 1–5 star rating (integer 1 to 5) and a Domain UX score (0-100).

CODEBASE:
${bundleText}`,
      config: {
        systemInstruction:
          'You are simulating authentic peer & user persona reviews. Write each review in the authentic voice and expertise level of that specific persona, referencing actual components, fields, formulas, and UI flows from the codebase.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            domainUxScore: { type: Type.INTEGER },
            reviews: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  personaName: { type: Type.STRING },
                  roleTitle: { type: Type.STRING },
                  starRating: { type: Type.INTEGER },
                  verdictSummary: { type: Type.STRING },
                  domainAccuracyAndTrust: { type: Type.STRING },
                  uxFrictionPoints: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  missingDomainFeatures: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  whatWorksWell: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  recommendations: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: [
                  'personaName',
                  'roleTitle',
                  'starRating',
                  'verdictSummary',
                  'domainAccuracyAndTrust',
                  'uxFrictionPoints',
                  'missingDomainFeatures',
                  'whatWorksWell',
                  'recommendations',
                ],
              },
            },
          },
          required: ['domainUxScore', 'reviews'],
        },
      },
    })
  ).then((res) => {
    onProgress('personas', 'done', `${activePersonas.length} peer & domain persona reviews completed.`);
    return res;
  });

  const [engRes, critRes, perRes] = await Promise.all([
    engineeringPromise,
    criteriaPromise,
    personaPromise,
  ]);

  onProgress('synthesis', 'active', 'Synthesizing multi-disciplinary audit dashboard...');

  const engData = parseJsonOrThrow(engRes, 'engineering panel') as {
    detectedDomain?: string;
    summary?: string;
    securityScore?: number;
    architectureScore?: number;
    databaseAndPerfScore?: number;
    complianceAndQaScore?: number;
    technicalIssues?: Array<Omit<TechnicalIssue, 'id'>>;
  };

  const critData = critRes
    ? (parseJsonOrThrow(critRes, 'criteria grading') as {
        scorecard?: Array<Omit<CriteriaScorecardItem, 'id'>>;
      })
    : { scorecard: [] };

  const perData = parseJsonOrThrow(perRes, 'persona reviews') as {
    domainUxScore?: number;
    reviews?: Array<Omit<PersonaReview, 'id'>>;
  };

  const clampScore = (val: unknown, fallback = 65): number => {
    const n = typeof val === 'number' ? val : Number(val);
    if (Number.isNaN(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };

  const categoryScores: AuditCategoryScores = {
    security: clampScore(engData.securityScore, 65),
    architecture: clampScore(engData.architectureScore, 70),
    databaseAndPerf: clampScore(engData.databaseAndPerfScore, 70),
    complianceAndQa: clampScore(engData.complianceAndQaScore, 65),
    domainUx: clampScore(perData.domainUxScore, 72),
  };

  const overallHealthScore = Math.round(
    (categoryScores.security * 0.28 +
      categoryScores.architecture * 0.2 +
      categoryScores.databaseAndPerf * 0.18 +
      categoryScores.complianceAndQa * 0.16 +
      categoryScores.domainUx * 0.18)
  );

  const normalizeSeverity = (s: string): TechnicalIssue['severity'] => {
    if (s === 'Critical' || s === 'High' || s === 'Medium' || s === 'Low' || s === 'Info') return s;
    return 'Medium';
  };

  const normalizeRole = (r: string): TechnicalIssue['role'] => {
    if (
      r === 'Application Security Engineer' ||
      r === 'Principal Full-Stack Architect' ||
      r === 'Database & Performance Lead' ||
      r === 'QA & Compliance Lead'
    ) {
      return r;
    }
    return 'Principal Full-Stack Architect';
  };

  const normalizeGrade = (g: string): CriteriaScorecardItem['grade'] => {
    const upper = String(g).toUpperCase();
    if (upper === 'PASS' || upper === 'FAIL' || upper === 'PARTIAL') return upper;
    return 'PARTIAL';
  };

  const technicalIssues: TechnicalIssue[] = (engData.technicalIssues ?? []).map((issue, idx) => ({
    id: `issue-${Date.now()}-${idx}`,
    title: issue.title,
    severity: normalizeSeverity(issue.severity),
    role: normalizeRole(issue.role),
    filePath: issue.filePath || 'General',
    lineRange: issue.lineRange,
    riskExplanation: issue.riskExplanation,
    recommendation: issue.recommendation,
    currentCodeSnippet: issue.currentCodeSnippet,
    fixedCodeSnippet: issue.fixedCodeSnippet,
  }));

  const criteriaScorecard: CriteriaScorecardItem[] = (critData.scorecard ?? []).map((item, idx) => ({
    id: `criteria-${Date.now()}-${idx}`,
    criterionName: item.criterionName,
    source: item.source === 'custom' ? 'custom' : 'preset',
    grade: normalizeGrade(item.grade),
    evidence: item.evidence,
    fileReferences: item.fileReferences ?? [],
    remediation: item.remediation,
  }));

  const personaReviews: PersonaReview[] = (perData.reviews ?? []).map((rev, idx) => ({
    id: `review-${Date.now()}-${idx}`,
    personaName: rev.personaName,
    roleTitle: rev.roleTitle,
    starRating: Math.max(1, Math.min(5, Math.round(Number(rev.starRating) || 3))),
    verdictSummary: rev.verdictSummary,
    domainAccuracyAndTrust: rev.domainAccuracyAndTrust,
    uxFrictionPoints: rev.uxFrictionPoints ?? [],
    missingDomainFeatures: rev.missingDomainFeatures ?? [],
    whatWorksWell: rev.whatWorksWell ?? [],
    recommendations: rev.recommendations ?? [],
  }));

  onProgress('synthesis', 'done', 'Audit report finalized.');

  return {
    id: `audit-${Date.now()}`,
    projectName: payload.projectName,
    sourceType: payload.sourceType,
    auditedAt: new Date().toISOString(),
    summary: engData.summary || 'Audit completed across engineering, compliance, and user persona tracks.',
    detectedDomain: engData.detectedDomain || detectedDomainHint,
    overallHealthScore,
    securityScore: categoryScores.security,
    userReadinessScore: categoryScores.domainUx,
    categoryScores,
    technicalIssues,
    criteriaScorecard,
    personaReviews,
    ...(payload.urlMetadata?.liveDomTelemetry
      ? { liveDomTelemetry: payload.urlMetadata.liveDomTelemetry }
      : {}),
    filesAuditedCount: selectedCount,
    filteredOutCount: totalFilteredOut,
  };
}

export interface FollowUpInput {
  projectName: string;
  detectedDomain: string;
  reportSummary: string;
  responderRole: string;
  responderContext: string;
  question: string;
  history: Array<{ sender: 'user' | 'assistant'; text: string }>;
  files: AuditedFile[];
}

export async function askAuditFollowup(
  provider: LlmProvider,
  input: FollowUpInput
): Promise<{ answer: string; codeSnippet?: string }> {
  const { bundleText } = buildCodebaseBundleText(input.files.slice(0, 12));

  const transcript = input.history
    .slice(-8)
    .map((m) => `${m.sender === 'user' ? 'Developer' : input.responderRole}: ${m.text}`)
    .join('\n');

  const response = await withRetry(() =>
    generateStructured(provider, {
      contents: `Project: ${input.projectName} (${input.detectedDomain})
Audit Summary: ${input.reportSummary}

Focus Context:
${input.responderContext}

${transcript ? `Conversation History:\n${transcript}\n` : ''}
Developer Question:
${input.question}

Relevant Codebase Context:
${bundleText.slice(0, 50_000)}`,
      config: {
        systemInstruction: `You are acting strictly in the role and voice of: ${input.responderRole}. Answer the developer's follow-up question clearly, concisely, and grounded in the project context. If code or SQL/schema changes help, include a clean ready-to-paste codeSnippet.`,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: {
              type: Type.STRING,
              description: 'Direct, actionable answer in the voice of the selected auditor or persona.',
            },
            codeSnippet: {
              type: Type.STRING,
              description: 'Optional concrete code, SQL migration, or config fix snippet.',
            },
          },
          required: ['answer'],
        },
      },
    })
  );

  const parsed = parseJsonOrThrow(response, 'follow-up answer') as {
    answer?: string;
    codeSnippet?: string;
  };

  return {
    answer: parsed.answer || 'No response generated.',
    codeSnippet: parsed.codeSnippet?.trim() ? parsed.codeSnippet : undefined,
  };
}
