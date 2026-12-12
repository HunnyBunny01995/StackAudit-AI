import type { AuditReport, TechnicalIssue } from '../types/audit';
import { sortIssuesBySeverity } from './reportFilters';

interface PatchHunk {
  issue: TechnicalIssue;
  /** 1-based line in the original file where the old snippet starts
   *  (for insertions: the line the new code goes before). */
  startLine: number;
  beforeLines: string[];
  afterLines: string[];
}

function snippetLines(snippet: string | undefined): string[] {
  if (!snippet) return [];
  const normalized = snippet.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (normalized.trim() === '') return [];
  return normalized.split('\n');
}

function parseStartLine(lineRange: string | undefined): number {
  const match = lineRange?.match(/\d+/);
  const parsed = match ? Number(match[0]) : NaN;
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

/** Repo-relative path safe to put in a patch, or null if the issue has no
 *  real file (e.g. "General") or the path escapes the repo. */
function patchablePath(filePath: string | undefined): string | null {
  if (!filePath) return null;
  const clean = filePath.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/^\/+/, '');
  if (!clean || clean === 'General') return null;
  if (clean.split('/').some((segment) => segment === '..' || segment === '')) return null;
  return clean;
}

type DiffLine = { type: ' ' | '-' | '+'; line: string };

/**
 * Line-level diff of a before/after snippet pair. Lines present in both
 * become context lines, which is what lets plain `git apply` accept the
 * hunk; a replace-everything hunk has no context and needs
 * `git apply --unidiff-zero` (noted in the bundle header).
 */
function diffSnippetLines(before: string[], after: string[]): DiffLine[] {
  if (before.length === 0) return after.map((line) => ({ type: '+' as const, line }));
  if (after.length === 0) return before.map((line) => ({ type: '-' as const, line }));
  // Snippets are small; for pathological sizes fall back to replace-all.
  if (before.length * after.length > 250_000) {
    return [
      ...before.map((line) => ({ type: '-' as const, line })),
      ...after.map((line) => ({ type: '+' as const, line })),
    ];
  }
  const rows = before.length + 1;
  const cols = after.length + 1;
  const lcs = new Uint32Array(rows * cols);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lcs[i * cols + j] =
        before[i] === after[j]
          ? lcs[(i + 1) * cols + j + 1] + 1
          : Math.max(lcs[(i + 1) * cols + j], lcs[i * cols + j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      out.push({ type: ' ', line: before[i] });
      i += 1;
      j += 1;
    } else if (lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1]) {
      out.push({ type: '-', line: before[i] });
      i += 1;
    } else {
      out.push({ type: '+', line: after[j] });
      j += 1;
    }
  }
  while (i < before.length) out.push({ type: '-', line: before[i++] });
  while (j < after.length) out.push({ type: '+', line: after[j++] });
  return out;
}

function diffPath(prefix: 'a' | 'b', path: string): string {
  const full = `${prefix}/${path}`;
  // git C-quotes paths containing spaces or special characters.
  return /[\s"\\]|[^\x20-\x7e]/.test(full) ? JSON.stringify(full) : full;
}

/**
 * Builds a real unified diff that `git apply` accepts.
 *
 * The audit data model has before/after snippets plus a line range, not
 * whole files, so each fix becomes one hunk anchored at its reported
 * start line with the old snippet as the removed lines. Hunks in a file
 * are sorted by line and overlapping/duplicate fixes are dropped (and
 * noted in the header) so hunks never fight each other. A fix with no
 * "before" snippet for a file with no other fixes becomes a proper
 * new-file patch; otherwise it is an insertion hunk. Issues without a
 * real file path cannot be patched and are listed in the header instead
 * of inventing a file named "General".
 */
export function generateUnifiedPatchBundle(report: AuditReport): string {
  const issuesWithFixes = sortIssuesBySeverity(report.technicalIssues).filter(
    (issue) => Boolean(issue.fixedCodeSnippet?.trim())
  );

  if (issuesWithFixes.length === 0) {
    return `# No automated code patches available for ${report.projectName}\n`;
  }

  const byFile = new Map<string, PatchHunk[]>();
  const unpatchable: TechnicalIssue[] = [];
  for (const issue of issuesWithFixes) {
    const path = patchablePath(issue.filePath);
    if (!path) {
      unpatchable.push(issue);
      continue;
    }
    const hunk: PatchHunk = {
      issue,
      startLine: parseStartLine(issue.lineRange),
      beforeLines: snippetLines(issue.currentCodeSnippet),
      afterLines: snippetLines(issue.fixedCodeSnippet),
    };
    const list = byFile.get(path) ?? [];
    list.push(hunk);
    byFile.set(path, list);
  }

  // Resolve each file's hunks first so the header can report honest counts.
  const filePatches: string[] = [];
  let includedFixes = 0;
  let skippedFixes = 0;

  for (const [filePath, hunks] of byFile.entries()) {
    const seen = new Set<string>();
    const unique = hunks.filter((hunk) => {
      const key = `${hunk.startLine}\n${hunk.beforeLines.join('\n')}\n--\n${hunk.afterLines.join('\n')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    skippedFixes += hunks.length - unique.length;

    // Ascending by line; insertions before replacements at the same line.
    unique.sort(
      (a, b) =>
        a.startLine - b.startLine || a.beforeLines.length - b.beforeLines.length
    );

    const accepted: PatchHunk[] = [];
    let coveredUntil = 1; // first original line not yet claimed by a hunk
    for (const hunk of unique) {
      if (hunk.startLine < coveredUntil) {
        skippedFixes += 1;
        continue;
      }
      accepted.push(hunk);
      coveredUntil = Math.max(coveredUntil, hunk.startLine + hunk.beforeLines.length);
    }
    if (accepted.length === 0) continue;

    const isNewFile =
      accepted.length === 1 &&
      accepted[0].beforeLines.length === 0 &&
      accepted[0].startLine === 1;

    const lines: string[] = [];
    lines.push(`diff --git ${diffPath('a', filePath)} ${diffPath('b', filePath)}`);
    if (isNewFile) {
      lines.push('new file mode 100644');
      lines.push('--- /dev/null');
    } else {
      lines.push(`--- ${diffPath('a', filePath)}`);
    }
    lines.push(`+++ ${diffPath('b', filePath)}`);

    let delta = 0; // net line shift from earlier hunks in this file
    let emittedHunks = 0;
    for (const hunk of accepted) {
      const diffLines = diffSnippetLines(hunk.beforeLines, hunk.afterLines);
      if (!diffLines.some((d) => d.type !== ' ')) {
        skippedFixes += 1; // before and after are identical: nothing to patch
        continue;
      }
      const oldCount = diffLines.filter((d) => d.type !== '+').length;
      const newCount = diffLines.filter((d) => d.type !== '-').length;
      const oldStart = hunk.beforeLines.length === 0 ? hunk.startLine - 1 : hunk.startLine;
      const newStart = hunk.startLine + delta;
      const label = `[${hunk.issue.severity}] ${hunk.issue.title.replace(/\s+/g, ' ')}`;
      lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@ ${label}`);
      for (const d of diffLines) lines.push(`${d.type}${d.line}`);
      delta += newCount - oldCount;
      emittedHunks += 1;
    }
    if (emittedHunks === 0) continue;
    includedFixes += emittedHunks;
    filePatches.push(lines.join('\n'));
  }

  const header: string[] = [
    '# StackAudit AI Unified Remediation Patch Bundle',
    `# Project: ${report.projectName}`,
    `# Audited: ${report.auditedAt}`,
    `# Fixes Included: ${includedFixes}`,
    '# Apply from the repo root: git apply --unidiff-zero <this-file>',
    '# (--unidiff-zero is needed because snippet fixes may carry no context lines)',
  ];
  if (skippedFixes > 0) {
    header.push(
      `# Fixes Skipped: ${skippedFixes} (duplicate or overlapping an earlier fix in the same file)`
    );
  }
  for (const issue of unpatchable) {
    header.push(
      `# Not patchable (no file path): [${issue.severity}] ${issue.title.replace(/\s+/g, ' ')}`
    );
  }
  header.push('');

  if (filePatches.length === 0) {
    return `${header.join('\n')}\n`;
  }
  return `${header.join('\n')}\n${filePatches.join('\n\n')}\n`;
}

export function generateCodingAssistantPrompt(report: AuditReport): string {
  const sortedIssues = sortIssuesBySeverity(report.technicalIssues);
  const failedCriteria = report.criteriaScorecard.filter((c) => c.grade !== 'PASS');

  const lines: string[] = [];
  lines.push(
    `Apply the following verified fixes to "${report.projectName}" (${report.detectedDomain}) from my StackAudit AI review:`
  );
  lines.push('');

  if (failedCriteria.length > 0) {
    lines.push('## Failed / Partial Criteria to Satisfy');
    for (const item of failedCriteria) {
      lines.push(
        `- [${item.grade}] ${item.criterionName}: ${item.remediation || item.evidence} (Files: ${
          item.fileReferences.join(', ') || 'General'
        })`
      );
    }
    lines.push('');
  }

  lines.push('## Prioritized Code Fixes');
  sortedIssues.forEach((issue, idx) => {
    lines.push(
      `${idx + 1}. [${issue.severity}] ${issue.title} in \`${issue.filePath}${
        issue.lineRange ? `:${issue.lineRange}` : ''
      }\``
    );
    lines.push(`   Fix: ${issue.recommendation}`);
    if (issue.fixedCodeSnippet) {
      lines.push('   ```');
      lines.push(issue.fixedCodeSnippet.trim());
      lines.push('   ```');
    }
  });

  if (report.personaReviews.length > 0) {
    lines.push('');
    lines.push('## Domain & UX Fixes');
    for (const review of report.personaReviews) {
      if (review.recommendations.length > 0) {
        lines.push(`- ${review.personaName} (${review.roleTitle}): ${review.recommendations.join('; ')}`);
      }
    }
  }

  return lines.join('\n');
}
