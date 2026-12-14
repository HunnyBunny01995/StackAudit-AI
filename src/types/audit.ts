export type InputMode = 'zip' | 'url' | 'paste' | 'app';

export interface AuditedFile {
  path: string;
  content: string;
  size: number;
  language: string;
}

export interface FileTreeNode {
  name: string;
  path: string;
  type: 'folder' | 'file';
  size?: number;
  language?: string;
  children?: FileTreeNode[];
}

export interface LiveDomTelemetry {
  hasViewportMeta: boolean;
  blocksZoom: boolean;
  fixedLargeWidthHints: number;
  hasMainLandmark: boolean;
  hasNavLandmark: boolean;
  hasHeaderLandmark: boolean;
  h1Count: number;
  imgCount: number;
  missingAltCount: number;
  formControlCount: number;
  unlabeledInputCount: number;
  emptyButtonOrLinkCount: number;
  htmlBytes: number;
  headBlockingScriptsCount: number;
  externalScriptsCount: number;
  stylesheetCount: number;
  hasMetaDescription: boolean;
  hasOgTitle: boolean;
  securityHeadersPresent: string[];
  missingSecurityHeaders: string[];
}

export interface UrlInspectionMetadata {
  url: string;
  kind: 'live_site' | 'github_repo';
  statusCode?: number;
  responseTimeMs?: number;
  headers?: Record<string, string>;
  title?: string;
  fetchedAt: string;
  notes?: string[];
  liveDomTelemetry?: LiveDomTelemetry;
}

export interface PresetCriterion {
  id: string;
  label: string;
  category: string;
  description: string;
  enabled: boolean;
}

export interface CustomRule {
  id: string;
  text: string;
  source: 'manual' | 'file';
}

export type PersonaType = 'domain_expert' | 'everyday_user' | 'custom';

export interface UserPersona {
  id: string;
  name: string;
  roleTitle: string;
  type: PersonaType;
  background: string;
  evaluationFocus: string[];
  autoDetected?: boolean;
}

export type AuditSeverity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Info';

export type AuditorRole =
  | 'Application Security Engineer'
  | 'Principal Full-Stack Architect'
  | 'Database & Performance Lead'
  | 'QA & Compliance Lead';

export interface TechnicalIssue {
  id: string;
  title: string;
  severity: AuditSeverity;
  role: AuditorRole;
  filePath: string;
  lineRange?: string;
  riskExplanation: string;
  recommendation: string;
  currentCodeSnippet?: string;
  fixedCodeSnippet?: string;
}

export type CriteriaGradeStatus = 'PASS' | 'FAIL' | 'PARTIAL';

export interface CriteriaScorecardItem {
  id: string;
  criterionName: string;
  source: 'preset' | 'custom';
  grade: CriteriaGradeStatus;
  evidence: string;
  fileReferences: string[];
  remediation?: string;
}

export interface PersonaReview {
  id: string;
  personaName: string;
  roleTitle: string;
  starRating: number;
  verdictSummary: string;
  domainAccuracyAndTrust: string;
  uxFrictionPoints: string[];
  missingDomainFeatures: string[];
  whatWorksWell: string[];
  recommendations: string[];
}

export interface AuditCategoryScores {
  security: number;
  architecture: number;
  databaseAndPerf: number;
  complianceAndQa: number;
  domainUx: number;
}

export interface AuditReport {
  id: string;
  projectName: string;
  sourceType: InputMode;
  auditedAt: string;
  summary: string;
  detectedDomain: string;
  overallHealthScore: number;
  securityScore: number;
  userReadinessScore: number;
  categoryScores: AuditCategoryScores;
  technicalIssues: TechnicalIssue[];
  criteriaScorecard: CriteriaScorecardItem[];
  personaReviews: PersonaReview[];
  liveDomTelemetry?: LiveDomTelemetry;
  filesAuditedCount: number;
  filteredOutCount: number;
}

export interface AuditProgressStep {
  id: string;
  label: string;
  detail: string;
  status: 'pending' | 'active' | 'done' | 'error';
}

export interface TeamRulebook {
  id: string;
  ownerId?: string;
  name: string;
  description: string;
  enabledPresetIds: string[];
  customRules: CustomRule[];
  personas: UserPersona[];
  isBuiltIn?: boolean;
  updatedAt?: string;
}

export interface FollowUpMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  codeSnippet?: string;
  createdAt: string;
}
