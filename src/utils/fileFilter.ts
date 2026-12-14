import type { AuditedFile, FileTreeNode } from '../types/audit';

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.output',
  'coverage',
  '.cache',
  '.turbo',
  '.vercel',
  '.svelte-kit',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  'out',
  '.idea',
  '.vscode',
]);

const IGNORED_FILENAMES = new Set([
  '.ds_store',
  'thumbs.db',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
  'composer.lock',
  'cargo.lock',
  'poetry.lock',
]);

const SECRET_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.kdbx']);

const SECRET_FILENAMES = new Set([
  'id_rsa',
  'id_rsa.pub',
  'id_ed25519',
  'id_ed25519.pub',
  'id_ecdsa',
  'id_ecdsa.pub',
  'id_dsa',
  'id_dsa.pub',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.svg',
  '.bmp',
  '.tiff',
  '.avif',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp3',
  '.wav',
  '.ogg',
  '.mp4',
  '.webm',
  '.mov',
  '.avi',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.rar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.dat',
  '.db',
  '.sqlite',
  '.sqlite3',
  '.wasm',
  '.pyc',
  '.class',
  '.jar',
  '.map',
]);

export const MAX_FILE_CHAR_LENGTH = 24_000;
export const MAX_AUDIT_CONTEXT_CHARS = 160_000;
export const MAX_AUDITED_FILES = 60;

export function normalizeArchivePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

export function shouldExcludeFilePath(rawPath: string): boolean {
  const normalized = normalizeArchivePath(rawPath);
  if (!normalized || normalized.endsWith('/')) {
    return true;
  }

  const segments = normalized.split('/');
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (IGNORED_DIRECTORIES.has(segments[i].toLowerCase())) {
      return true;
    }
  }

  const fileName = segments[segments.length - 1].toLowerCase();

  // Secret / credential files must never be sent to the auditor, shown in a
  // report, saved to Firestore, or exported. `.env.example` is a template
  // with placeholder values, so it is the one `.env*` file that stays in.
  if (
    fileName === '.env' ||
    (/^\.env\.[^.]+$/.test(fileName) && fileName !== '.env.example') ||
    fileName.includes('credentials') ||
    SECRET_FILENAMES.has(fileName) ||
    segments.some((seg) => seg.toLowerCase() === '.ssh')
  ) {
    return true;
  }

  if (IGNORED_FILENAMES.has(fileName)) {
    return true;
  }

  if (fileName.endsWith('.min.js') || fileName.endsWith('.min.css')) {
    return true;
  }

  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = fileName.slice(dotIdx);
    if (SECRET_EXTENSIONS.has(ext)) {
      return true;
    }
    if (BINARY_EXTENSIONS.has(ext)) {
      return true;
    }
  }

  return false;
}

export function isLikelyBinaryContent(content: string): boolean {
  if (!content) return false;
  const sample = content.slice(0, 1024);
  let nonPrintable = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const code = sample.charCodeAt(i);
    if (code === 0) return true;
    if (code < 9 || (code > 13 && code < 32)) {
      nonPrintable += 1;
    }
  }
  return nonPrintable / sample.length > 0.12;
}

export function detectLanguageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.md') || lower.endsWith('.mdx')) return 'markdown';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.rs')) return 'rust';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.prisma')) return 'prisma';
  if (lower.endsWith('.rules')) return 'firestore';
  if (lower.endsWith('.env') || lower.includes('.env.')) return 'dotenv';
  if (lower.endsWith('dockerfile')) return 'dockerfile';
  return 'text';
}

export function stripSingleRootDirectory(paths: string[]): boolean {
  if (paths.length === 0) return false;
  const firstSegments = paths.map((p) => normalizeArchivePath(p).split('/')[0]);
  const candidate = firstSegments[0];
  if (!candidate) return false;
  return (
    paths.every((p) => normalizeArchivePath(p).includes('/')) &&
    firstSegments.every((seg) => seg === candidate)
  );
}

export function buildFileTree(files: AuditedFile[]): FileTreeNode[] {
  const root: FileTreeNode[] = [];

  for (const file of files) {
    const parts = normalizeArchivePath(file.path).split('/').filter(Boolean);
    let currentLevel = root;
    let currentPath = '';

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isFile = i === parts.length - 1;

      if (isFile) {
        currentLevel.push({
          name: part,
          path: file.path,
          type: 'file',
          size: file.size,
          language: file.language,
        });
      } else {
        let folder = currentLevel.find((node) => node.type === 'folder' && node.name === part);
        if (!folder) {
          folder = {
            name: part,
            path: currentPath,
            type: 'folder',
            children: [],
          };
          currentLevel.push(folder);
        }
        currentLevel = folder.children!;
      }
    }
  }

  const sortNodes = (nodes: FileTreeNode[]): FileTreeNode[] => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'folder' ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.children) {
        sortNodes(node.children);
      }
    }
    return nodes;
  };

  return sortNodes(root);
}

function filePriorityScore(filePath: string): number {
  const lower = filePath.toLowerCase();
  // App-package evidence (APK/IPA import) is the heart of that audit.
  if (
    lower.endsWith('app-summary.md') ||
    lower.endsWith('androidmanifest.xml') ||
    lower.endsWith('info.plist.txt') ||
    lower.endsWith('dex-strings.txt') ||
    lower.endsWith('binary-strings.txt')
  ) {
    return 98;
  }
  if (lower === 'package.json' || lower.endsWith('/package.json')) return 100;
  if (lower.includes('schema') || lower.endsWith('.sql') || lower.endsWith('.prisma') || lower.endsWith('.rules')) return 95;
  if (lower.includes('auth') || lower.includes('security') || lower.includes('middleware')) return 90;
  if (lower.includes('server') || lower.includes('/api/') || lower.includes('route')) return 85;
  if (lower.includes('app.') || lower.includes('index.') || lower.includes('main.')) return 80;
  if (lower.endsWith('.env.example') || lower.includes('config')) return 75;
  if (lower.endsWith('.tsx') || lower.endsWith('.ts') || lower.endsWith('.py') || lower.endsWith('.go')) return 70;
  if (lower.endsWith('.md')) return 40;
  return 55;
}

export function selectFilesForAuditBudget(
  files: AuditedFile[],
  maxTotalChars = MAX_AUDIT_CONTEXT_CHARS,
  maxFiles = MAX_AUDITED_FILES
): { selected: AuditedFile[]; omittedCount: number } {
  const sorted = [...files].sort((a, b) => {
    const scoreDiff = filePriorityScore(b.path) - filePriorityScore(a.path);
    if (scoreDiff !== 0) return scoreDiff;
    return a.path.localeCompare(b.path);
  });

  const selected: AuditedFile[] = [];
  let runningChars = 0;

  for (const file of sorted) {
    if (selected.length >= maxFiles) break;
    const clippedContent =
      file.content.length > MAX_FILE_CHAR_LENGTH
        ? `${file.content.slice(0, MAX_FILE_CHAR_LENGTH)}\n/* ... truncated at ${MAX_FILE_CHAR_LENGTH} chars ... */`
        : file.content;

    if (runningChars + clippedContent.length > maxTotalChars && selected.length > 0) {
      continue;
    }

    selected.push({
      ...file,
      content: clippedContent,
    });
    runningChars += clippedContent.length;
  }

  return {
    selected,
    omittedCount: Math.max(0, files.length - selected.length),
  };
}
