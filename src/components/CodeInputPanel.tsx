import React, { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode,
  Folder,
  FolderOpen,
  Globe,
  Loader2,
  Plus,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { extractAppPackage } from '../utils/appPackage';
import { apiFetch } from '../lib/apiClient';
import type {
  AuditedFile,
  FileTreeNode,
  InputMode,
  UrlInspectionMetadata,
} from '../types/audit';
import {
  buildFileTree,
  detectLanguageFromPath,
  isLikelyBinaryContent,
  normalizeArchivePath,
  shouldExcludeFilePath,
  stripSingleRootDirectory,
} from '../utils/fileFilter';
import { SAMPLE_COIN_VAULT_FILES } from '../data/sampleProjects';
import { LiveTelemetryCard } from './LiveTelemetryCard';

interface CodeInputPanelProps {
  inputMode: InputMode;
  onInputModeChange: (mode: InputMode) => void;
  projectName: string;
  onProjectNameChange: (name: string) => void;
  files: AuditedFile[];
  filteredOutCount: number;
  urlMetadata?: UrlInspectionMetadata;
  onFilesLoaded: (params: {
    projectName: string;
    sourceType: InputMode;
    files: AuditedFile[];
    filteredOutCount: number;
    urlMetadata?: UrlInspectionMetadata;
  }) => void;
  onLoadSampleProject: () => void;
}

export function CodeInputPanel({
  inputMode,
  onInputModeChange,
  projectName,
  onProjectNameChange,
  files,
  filteredOutCount,
  urlMetadata,
  onFilesLoaded,
  onLoadSampleProject,
}: CodeInputPanelProps) {
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(
    files[0]?.path ?? null
  );
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    src: true,
    'src/components': true,
    'src/db': true,
    __live_inspection__: true,
  });
  const [isDragging, setIsDragging] = useState(false);
  const [isUnpacking, setIsUnpacking] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);

  // URL / Repo state
  const [urlInput, setUrlInput] = useState('');
  const [isFetchingUrl, setIsFetchingUrl] = useState(false);

  // Multi-file paste state
  const [pastePath, setPastePath] = useState('src/routes/orders.ts');
  const [pasteContent, setPasteContent] = useState('');

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const appInputRef = useRef<HTMLInputElement | null>(null);
  const [appNote, setAppNote] = useState<string | null>(null);

  const fileTree = useMemo(() => buildFileTree(files), [files]);

  const activeFile = useMemo(() => {
    if (files.length === 0) return null;
    return files.find((f) => f.path === selectedFilePath) ?? files[0];
  }, [files, selectedFilePath]);

  const toggleFolder = (folderPath: string) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderPath]: !(prev[folderPath] ?? true),
    }));
  };

  async function processZipFile(file: File) {
    setInputError(null);
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setInputError('Please select a valid .zip archive.');
      return;
    }

    setIsUnpacking(true);
    try {
      const zip = await JSZip.loadAsync(file);
      const rawPaths: string[] = [];
      let excludedCount = 0;

      zip.forEach((relativePath, entry) => {
        if (entry.dir) return;
        const normalized = normalizeArchivePath(relativePath);
        if (shouldExcludeFilePath(normalized)) {
          excludedCount += 1;
        } else {
          rawPaths.push(normalized);
        }
      });

      const stripRoot = stripSingleRootDirectory(rawPaths);
      const extracted: AuditedFile[] = [];

      for (const rawPath of rawPaths) {
        const entry = zip.file(rawPath) ?? zip.file(`/${rawPath}`);
        if (!entry) continue;
        const content = await entry.async('string');
        if (isLikelyBinaryContent(content)) {
          excludedCount += 1;
          continue;
        }
        const cleanPath = stripRoot ? rawPath.split('/').slice(1).join('/') : rawPath;
        extracted.push({
          path: cleanPath,
          content,
          size: content.length,
          language: detectLanguageFromPath(cleanPath),
        });
      }

      if (extracted.length === 0) {
        setInputError(
          'No auditable source files were found inside this ZIP archive after filtering dependencies and binaries.'
        );
        return;
      }

      const derivedName = file.name.replace(/\.zip$/i, '');
      onFilesLoaded({
        projectName: derivedName,
        sourceType: 'zip',
        files: extracted,
        filteredOutCount: excludedCount,
      });
      setSelectedFilePath(extracted[0].path);
    } catch (err) {
      setInputError(
        err instanceof Error ? `Failed to unpack ZIP: ${err.message}` : 'Failed to unpack ZIP archive.'
      );
    } finally {
      setIsUnpacking(false);
    }
  }

  async function processAppFile(file: File) {
    setInputError(null);
    setAppNote(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.apk') && !lower.endsWith('.ipa')) {
      setInputError('Pick an Android .apk file or an iPhone .ipa file.');
      return;
    }

    setIsUnpacking(true);
    try {
      // The app package is opened right here in the browser tab. Only the
      // extracted text (permissions, settings, embedded web code) becomes
      // audit input — the .apk/.ipa itself is never uploaded.
      const result = await extractAppPackage(file.name, await file.arrayBuffer());
      onFilesLoaded({
        projectName: result.projectName,
        sourceType: 'app',
        files: result.files,
        filteredOutCount: result.filteredOutCount,
      });
      setSelectedFilePath(result.files[0]?.path ?? null);
      setAppNote(result.note);
    } catch (err) {
      setInputError(
        err instanceof Error
          ? err.message
          : 'This app package could not be opened. It may be damaged.'
      );
    } finally {
      setIsUnpacking(false);
    }
  }

  async function handleFetchUrl(e: React.FormEvent) {
    e.preventDefault();
    setInputError(null);

    const trimmed = urlInput.trim();
    if (!trimmed) {
      setInputError('Enter a live web app URL or public GitHub repository URL.');
      return;
    }

    setIsFetchingUrl(true);
    try {
      const res = await apiFetch('/api/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to inspect target URL.');
      }

      const loadedFiles = (data.files ?? []) as AuditedFile[];
      onFilesLoaded({
        projectName: data.projectName || trimmed,
        sourceType: 'url',
        files: loadedFiles,
        filteredOutCount: Number(data.filteredOutCount) || 0,
        urlMetadata: data.metadata as UrlInspectionMetadata,
      });
      if (loadedFiles[0]) {
        setSelectedFilePath(loadedFiles[0].path);
      }
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Unable to fetch URL.');
    } finally {
      setIsFetchingUrl(false);
    }
  }

  function handleAddPastedFile(e: React.FormEvent) {
    e.preventDefault();
    setInputError(null);
    const cleanPath = normalizeArchivePath(pastePath.trim());
    if (!cleanPath) {
      setInputError('Enter a file path (e.g. server.ts or schema.sql).');
      return;
    }
    if (!pasteContent.trim()) {
      setInputError('Paste code or configuration contents before adding the file.');
      return;
    }

    const newFile: AuditedFile = {
      path: cleanPath,
      content: pasteContent,
      size: pasteContent.length,
      language: detectLanguageFromPath(cleanPath),
    };

    const existingIdx = files.findIndex((f) => f.path === cleanPath);
    const nextFiles =
      existingIdx >= 0
        ? files.map((f, idx) => (idx === existingIdx ? newFile : f))
        : [...files, newFile];

    onFilesLoaded({
      projectName: projectName || 'Pasted Codebase',
      sourceType: 'paste',
      files: nextFiles,
      filteredOutCount,
      urlMetadata: undefined,
    });
    setSelectedFilePath(cleanPath);
    setPasteContent('');
  }

  function handleRemoveFile(targetPath: string) {
    const next = files.filter((f) => f.path !== targetPath);
    onFilesLoaded({
      projectName,
      sourceType: inputMode,
      files: next,
      filteredOutCount,
      urlMetadata: next.length === 0 ? undefined : urlMetadata,
    });
    if (selectedFilePath === targetPath) {
      setSelectedFilePath(next[0]?.path ?? null);
    }
  }

  function renderTreeNodes(nodes: FileTreeNode[], depth = 0): React.ReactNode {
    return nodes.map((node) => {
      if (node.type === 'folder') {
        const isOpen = expandedFolders[node.path] ?? depth < 2;
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              aria-expanded={isOpen}
              style={{ paddingLeft: `${depth * 14 + 8}px` }}
              className="flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-xs font-medium text-slate-300 hover:bg-slate-800/70 focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              {isOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              )}
              {isOpen ? (
                <FolderOpen className="h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
              ) : (
                <Folder className="h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{node.name}</span>
            </button>
            {isOpen && node.children && <div>{renderTreeNodes(node.children, depth + 1)}</div>}
          </div>
        );
      }

      const isSelected = activeFile?.path === node.path;
      return (
        <div key={node.path} className="group flex items-center gap-1 pr-1">
          <button
            type="button"
            onClick={() => setSelectedFilePath(node.path)}
            style={{ paddingLeft: `${depth * 14 + 24}px` }}
            className={`flex flex-1 min-w-0 items-center justify-between gap-2 rounded-md py-1.5 pr-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 ${
              isSelected
                ? 'bg-blue-600/20 text-blue-200 font-medium'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <FileCode className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              <span className="truncate font-mono">{node.name}</span>
            </span>
            <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
              {node.size && node.size >= 1024
                ? `${(node.size / 1024).toFixed(1)}KB`
                : `${node.size ?? 0}B`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => handleRemoveFile(node.path)}
            aria-label={`Remove ${node.name} from audit`}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-red-400 transition-opacity"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      );
    });
  }

  return (
    <section
      aria-labelledby="code-input-heading"
      className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6"
    >
      {/* Header & Project Name */}
      <div className="flex flex-col gap-4 border-b border-slate-800/90 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="code-input-heading" className="text-lg font-semibold text-slate-50">
            01. Target Application & Source Scope
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Submit a codebase archive, inspect a live URL or public GitHub repository, paste key files, or import an Android (.apk) or iPhone (.ipa) app.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              onLoadSampleProject();
              setSelectedFilePath(SAMPLE_COIN_VAULT_FILES[0].path);
              setInputError(null);
            }}
            className="rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            Load Sample App (CoinVault)
          </button>
        </div>
      </div>

      {/* Mode Switcher + Project Name */}
      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_280px] lg:items-center">
        <div
          role="tablist"
          aria-label="Codebase submission method"
          className="inline-flex w-full sm:w-fit lg:justify-self-start items-center gap-1 rounded-lg border border-slate-800 bg-[#0B0F17] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'zip'}
            onClick={() => onInputModeChange('zip')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              inputMode === 'zip'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ZIP Archive</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'url'}
            onClick={() => onInputModeChange('url')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              inputMode === 'url'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>URL / GitHub Repo</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'paste'}
            onClick={() => onInputModeChange('paste')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              inputMode === 'paste'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Multi-File Paste</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'app'}
            onClick={() => onInputModeChange('app')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              inputMode === 'app'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>APK / IPA App</span>
          </button>
        </div>

        <div>
          <label htmlFor="audit-project-name" className="sr-only">
            Application Name
          </label>
          <input
            id="audit-project-name"
            type="text"
            value={projectName}
            onChange={(e) => onProjectNameChange(e.target.value)}
            placeholder="Application name (e.g. NumisVault)"
            className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Active Input Mechanism */}
      <div className="mt-5">
        {inputMode === 'zip' && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) void processZipFile(dropped);
            }}
            className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors ${
              isDragging
                ? 'border-blue-500 bg-blue-500/10'
                : 'border-slate-700 bg-[#0B0F17]/70 hover:border-slate-600'
            }`}
          >
            <input
              ref={zipInputRef}
              id="zip-file-upload"
              type="file"
              accept=".zip"
              className="sr-only"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) void processZipFile(chosen);
                e.target.value = '';
              }}
            />
            {isUnpacking ? (
              <div className="flex items-center gap-2.5 text-sm text-blue-300">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span>Unpacking archive and filtering dependencies...</span>
              </div>
            ) : (
              <>
                <Upload className="h-7 w-7 text-slate-400" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-slate-200">
                  Drag and drop your project <code className="text-blue-400">.zip</code> archive here
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Automatically excludes <code>node_modules</code>, <code>.git</code>, build artifacts, lockfiles, and binary assets.
                </p>
                <button
                  type="button"
                  onClick={() => zipInputRef.current?.click()}
                  className="mt-4 rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 transition-colors focus-visible:outline-2 focus-visible:outline-blue-500"
                >
                  Choose ZIP File
                </button>
              </>
            )}
          </div>
        )}

        {inputMode === 'url' && (
          <form onSubmit={handleFetchUrl} className="rounded-xl border border-slate-800 bg-[#0B0F17]/80 p-4">
            <label htmlFor="target-url-input" className="block text-xs font-medium text-slate-300">
              Live Web App URL or Public GitHub Repository URL
            </label>
            <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
              <input
                id="target-url-input"
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://github.com/owner/repo or https://your-app.com"
                className="flex-1 rounded-lg border border-slate-800 bg-[#111827] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isFetchingUrl}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {isFetchingUrl && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>{isFetchingUrl ? 'Inspecting...' : 'Fetch & Inspect'}</span>
              </button>
            </div>
            {urlMetadata && (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                  <span className="text-slate-200 font-medium">
                    {urlMetadata.kind === 'github_repo' ? 'GitHub Repository' : 'Live HTTP Inspection'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-300">{urlMetadata.url}</span>
                  {urlMetadata.notes?.map((note) => (
                    <React.Fragment key={note}>
                      <span aria-hidden="true">·</span>
                      <span>{note}</span>
                    </React.Fragment>
                  ))}
                </div>
                {urlMetadata.liveDomTelemetry && (
                  <LiveTelemetryCard telemetry={urlMetadata.liveDomTelemetry} />
                )}
              </>
            )}
          </form>
        )}

        {inputMode === 'paste' && (
          <form onSubmit={handleAddPastedFile} className="rounded-xl border border-slate-800 bg-[#0B0F17]/80 p-4 space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="paste-file-path" className="block text-xs font-medium text-slate-300">
                  Virtual File Path
                </label>
                <input
                  id="paste-file-path"
                  type="text"
                  value={pastePath}
                  onChange={(e) => setPastePath(e.target.value)}
                  placeholder="e.g. src/db/schema.sql or server.ts"
                  className="mt-1.5 w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add File to Scope</span>
              </button>
            </div>
            <div>
              <label htmlFor="paste-file-content" className="block text-xs font-medium text-slate-300">
                Source Code / Config / Schema Contents
              </label>
              <textarea
                id="paste-file-content"
                rows={5}
                value={pasteContent}
                onChange={(e) => setPasteContent(e.target.value)}
                placeholder="Paste route handlers, database schema, package.json, or React component code..."
                className="mt-1.5 w-full rounded-lg border border-slate-800 bg-[#111827] p-3 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </form>
        )}

        {inputMode === 'app' && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) void processAppFile(dropped);
            }}
            className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors ${
              isDragging
                ? 'border-blue-500 bg-blue-500/10'
                : 'border-slate-700 bg-[#0B0F17]/70 hover:border-slate-600'
            }`}
          >
            <input
              ref={appInputRef}
              id="app-file-upload"
              type="file"
              accept=".apk,.ipa"
              className="sr-only"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) void processAppFile(chosen);
                e.target.value = '';
              }}
            />
            {isUnpacking ? (
              <div className="flex items-center gap-2.5 text-sm text-blue-300">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span>Opening the app package and pulling out what can be audited...</span>
              </div>
            ) : (
              <>
                <Smartphone className="h-7 w-7 text-slate-400" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-slate-200">
                  Drag and drop an Android <code className="text-blue-400">.apk</code> or iPhone{' '}
                  <code className="text-blue-400">.ipa</code> app here
                </p>
                <p className="mt-1 max-w-xl text-xs text-slate-400">
                  Checks what the app asks your phone for, how it is set up, what web
                  addresses and possible hardcoded keys are inside it, and any web code
                  it carries. The app file itself stays on your device — only the
                  pulled-out text is audited.
                </p>
                <button
                  type="button"
                  onClick={() => appInputRef.current?.click()}
                  className="mt-4 rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 transition-colors focus-visible:outline-2 focus-visible:outline-blue-500"
                >
                  Choose APK / IPA File
                </button>
              </>
            )}
            {appNote && (
              <p role="status" className="mt-4 max-w-xl text-xs text-emerald-300">
                {appNote}
              </p>
            )}
          </div>
        )}
      </div>

      {inputError && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300"
        >
          {inputError}
        </div>
      )}

      {/* Interactive File Tree + Code Preview */}
      <div className="mt-5 rounded-xl border border-slate-800 bg-[#0B0F17] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-200">Audited File Explorer</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{files.length} source files included</span>
            {filteredOutCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-slate-500">
                  {filteredOutCount} ignored or binary excluded
                </span>
              </>
            )}
          </div>
          {files.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onFilesLoaded({
                  projectName: '',
                  sourceType: inputMode,
                  files: [],
                  filteredOutCount: 0,
                });
                setSelectedFilePath(null);
              }}
              className="text-xs text-slate-400 hover:text-red-400 transition-colors"
            >
              Clear Files
            </button>
          )}
        </div>

        {files.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm text-slate-400">
              No files loaded yet. Drop a ZIP archive, inspect a URL/repo, paste files, import an APK/IPA app, or load the sample CoinVault app.
            </p>
          </div>
        ) : (
          <div className="grid lg:grid-cols-[290px_1fr] divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
            {/* Interactive File Tree */}
            <div className="max-h-72 overflow-y-auto p-2" aria-label="File tree">
              {renderTreeNodes(fileTree)}
            </div>

            {/* Code Preview */}
            <div className="flex flex-col min-w-0 bg-[#0D131F]">
              {activeFile && (
                <>
                  <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-2 text-xs">
                    <span className="font-mono text-slate-200 truncate">{activeFile.path}</span>
                    <span className="text-slate-500 tabular-nums shrink-0 ml-3">
                      {activeFile.language} · {activeFile.content.split('\n').length} lines
                    </span>
                  </div>
                  <pre className="max-h-64 overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-300">
                    <code>{activeFile.content.slice(0, 12000)}</code>
                  </pre>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
