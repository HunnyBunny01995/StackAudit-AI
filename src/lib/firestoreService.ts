import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import type { AuditReport, TeamRulebook } from '../types/audit';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || `id-${Date.now()}`;
}

export async function listSavedAudits(uid: string): Promise<AuditReport[]> {
  const path = 'audits';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(25));
    const snapshot = await getDocs(q);
    const items: AuditReport[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      items.push({
        id: docSnap.id,
        projectName: String(data.projectName ?? 'Untitled Project'),
        sourceType: data.sourceType === 'zip' || data.sourceType === 'url' ? data.sourceType : 'paste',
        auditedAt: String(data.auditedAt ?? new Date().toISOString()),
        summary: String(data.summary ?? ''),
        detectedDomain: String(data.detectedDomain ?? 'Web Application'),
        overallHealthScore: Number(data.overallHealthScore) || 0,
        securityScore: Number(data.securityScore) || 0,
        userReadinessScore: Number(data.userReadinessScore) || 0,
        categoryScores: data.categoryScores ?? {
          security: 0,
          architecture: 0,
          databaseAndPerf: 0,
          complianceAndQa: 0,
          domainUx: 0,
        },
        technicalIssues: Array.isArray(data.technicalIssues) ? data.technicalIssues : [],
        criteriaScorecard: Array.isArray(data.criteriaScorecard) ? data.criteriaScorecard : [],
        personaReviews: Array.isArray(data.personaReviews) ? data.personaReviews : [],
        liveDomTelemetry: data.liveDomTelemetry ?? undefined,
        filesAuditedCount: Number(data.filesAuditedCount) || 0,
        filteredOutCount: Number(data.filteredOutCount) || 0,
      });
    });

    items.sort((a, b) => b.auditedAt.localeCompare(a.auditedAt));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAuditReport(uid: string, report: AuditReport): Promise<AuditReport> {
  const safeId = sanitizeId(report.id || `audit-${Date.now()}`);
  const path = `audits/${safeId}`;

  const clampInt = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

  const payload: Record<string, unknown> = {
    ownerId: uid,
    projectName: report.projectName.slice(0, 160) || 'Submitted Project',
    sourceType: report.sourceType,
    detectedDomain: report.detectedDomain.slice(0, 200) || 'Web Application',
    summary: report.summary.slice(0, 5000) || 'Audit completed.',
    overallHealthScore: clampInt(report.overallHealthScore),
    securityScore: clampInt(report.securityScore),
    userReadinessScore: clampInt(report.userReadinessScore),
    categoryScores: {
      security: clampInt(report.categoryScores.security),
      architecture: clampInt(report.categoryScores.architecture),
      databaseAndPerf: clampInt(report.categoryScores.databaseAndPerf),
      complianceAndQa: clampInt(report.categoryScores.complianceAndQa),
      domainUx: clampInt(report.categoryScores.domainUx),
    },
    technicalIssues: report.technicalIssues.slice(0, 60),
    criteriaScorecard: report.criteriaScorecard.slice(0, 60),
    personaReviews: report.personaReviews.slice(0, 10),
    filesAuditedCount: Math.max(0, Math.min(500, Math.round(report.filesAuditedCount))),
    filteredOutCount: Math.max(0, Math.min(500000, Math.round(report.filteredOutCount))),
    auditedAt: report.auditedAt.slice(0, 64),
    createdAt: serverTimestamp(),
  };

  if (report.liveDomTelemetry) {
    payload.liveDomTelemetry = report.liveDomTelemetry;
  }

  try {
    await setDoc(doc(db, 'audits', safeId), payload);
    return { ...report, id: safeId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSavedAudit(auditId: string): Promise<void> {
  const safeId = sanitizeId(auditId);
  const path = `audits/${safeId}`;
  try {
    await deleteDoc(doc(db, 'audits', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listTeamRulebooks(uid: string): Promise<TeamRulebook[]> {
  const path = 'rulebooks';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(25));
    const snapshot = await getDocs(q);
    const items: TeamRulebook[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      items.push({
        id: docSnap.id,
        ownerId: String(data.ownerId ?? uid),
        name: String(data.name ?? 'Saved Rulebook'),
        description: String(data.description ?? ''),
        enabledPresetIds: Array.isArray(data.enabledPresetIds) ? data.enabledPresetIds : [],
        customRules: Array.isArray(data.customRules) ? data.customRules : [],
        personas: Array.isArray(data.personas) ? data.personas : [],
      });
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveTeamRulebook(
  uid: string,
  rulebook: Omit<TeamRulebook, 'id'> & { id?: string }
): Promise<TeamRulebook> {
  const safeId = sanitizeId(rulebook.id || `rulebook-${Date.now()}`);
  const path = `rulebooks/${safeId}`;

  try {
    // Updating an existing rulebook must keep its original createdAt:
    // the Firestore rules only allow an update when createdAt is
    // unchanged and updatedAt is the request time. A fresh createdAt
    // would make every re-save fail (and minting a new id each time is
    // what created duplicates).
    let createdAt: unknown = serverTimestamp();
    if (rulebook.id) {
      try {
        const existing = await getDoc(doc(db, 'rulebooks', safeId));
        if (existing.exists()) {
          createdAt = existing.data().createdAt ?? createdAt;
        }
      } catch {
        // Not readable (e.g. deleted since it was loaded): fall through
        // and create it fresh under the same id.
      }
    }

    const payload = {
      ownerId: uid,
      name: rulebook.name.trim().slice(0, 120) || 'Team Rulebook',
      description: rulebook.description.trim().slice(0, 500),
      enabledPresetIds: rulebook.enabledPresetIds.slice(0, 20),
      customRules: rulebook.customRules.slice(0, 50),
      personas: rulebook.personas.slice(0, 10),
      createdAt,
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'rulebooks', safeId), payload);
    return {
      ...rulebook,
      id: safeId,
      ownerId: uid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteTeamRulebook(rulebookId: string): Promise<void> {
  const safeId = sanitizeId(rulebookId);
  const path = `rulebooks/${safeId}`;
  try {
    await deleteDoc(doc(db, 'rulebooks', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
