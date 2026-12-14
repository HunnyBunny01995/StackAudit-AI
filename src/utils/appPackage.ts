import JSZip from 'jszip';
import type { AuditedFile } from '../types/audit';
import {
  detectLanguageFromPath,
  isLikelyBinaryContent,
  normalizeArchivePath,
  shouldExcludeFilePath,
} from './fileFilter';

/**
 * APK / IPA import.
 *
 * An .apk or .ipa is a ZIP archive. Everything here runs in the browser
 * tab: the app package itself is never uploaded. We pull out only text
 * evidence (decoded manifest / Info.plist, a plain-words summary, web
 * assets embedded in the app, and interesting strings from the compiled
 * code) and hand those to the existing audit pipeline as virtual files.
 *
 * Parsers are hand-written (binary AndroidManifest AXML, binary plist)
 * so no new dependency is needed.
 */

// Caps: keep extraction fast on huge packages and keep the audit payload
// well under the server's request limit. The audit budget clips further.
const MAX_TEXT_ENTRY_BYTES = 512 * 1024;
const MAX_BINARY_SCAN_BYTES = 64 * 1024 * 1024;
const MAX_STRINGS_FILE_CHARS = 200_000;
const MAX_EXTRACTED_FILES = 60;
const MAX_TOTAL_EXTRACTED_CHARS = 900_000;

const TEXT_EXTENSIONS = new Set([
  '.html', '.htm', '.js', '.mjs', '.cjs', '.css', '.json', '.txt', '.md',
  '.xml', '.plist', '.properties', '.cfg', '.ini', '.yaml', '.yml', '.svg',
]);

export interface AppPackageResult {
  kind: 'apk' | 'ipa';
  projectName: string;
  files: AuditedFile[];
  filteredOutCount: number;
  note: string;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeFile(path: string, content: string): AuditedFile {
  return {
    path,
    content,
    size: content.length,
    language: detectLanguageFromPath(path),
  };
}

function entryUncompressedSize(entry: JSZip.JSZipObject): number | null {
  const data = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
  return typeof data?.uncompressedSize === 'number' ? data.uncompressedSize : null;
}

/* ------------------------------------------------------------------ */
/* Binary AndroidManifest.xml (AXML) parser                            */
/* ------------------------------------------------------------------ */

export interface AxmlElement {
  name: string;
  attributes: Record<string, string>;
  children: AxmlElement[];
}

export interface AndroidManifestInfo {
  packageName: string;
  versionName: string;
  versionCode: string;
  minSdk: string;
  targetSdk: string;
  permissions: string[];
  debuggable: boolean;
  allowBackup: boolean | null;
  usesCleartextTraffic: boolean | null;
  exportedComponents: string[];
  componentCount: number;
  xml: string;
}

const NO_INDEX = 0xffffffff;

function readStringPool(view: DataView, bytes: Uint8Array, chunkOffset: number): string[] {
  const headerSize = view.getUint16(chunkOffset + 2, true);
  const stringCount = view.getUint32(chunkOffset + 8, true);
  const flags = view.getUint32(chunkOffset + 16, true);
  const stringsStart = view.getUint32(chunkOffset + 20, true);
  const isUtf8 = (flags & 0x100) !== 0;
  const offsetsStart = chunkOffset + headerSize;
  const strings: string[] = [];

  for (let i = 0; i < stringCount; i += 1) {
    const rel = view.getUint32(offsetsStart + i * 4, true);
    let pos = chunkOffset + stringsStart + rel;
    if (pos >= bytes.length) {
      strings.push('');
      continue;
    }
    if (isUtf8) {
      // Two length fields (UTF-16 length, then UTF-8 length), each 1-2 bytes.
      for (let field = 0; field < 2; field += 1) {
        const first = bytes[pos];
        pos += first & 0x80 ? 2 : 1;
      }
      const end = bytes.indexOf(0, pos);
      const slice = bytes.subarray(pos, end === -1 ? bytes.length : end);
      strings.push(new TextDecoder('utf-8').decode(slice));
    } else {
      let length = view.getUint16(pos, true);
      pos += 2;
      if (length & 0x8000) {
        length = ((length & 0x7fff) << 16) | view.getUint16(pos, true);
        pos += 2;
      }
      let text = '';
      for (let c = 0; c < length; c += 1) {
        text += String.fromCharCode(view.getUint16(pos + c * 2, true));
      }
      strings.push(text);
    }
  }
  return strings;
}

function typedValueToString(
  view: DataView,
  offset: number,
  pool: string[],
  rawValueIndex: number
): string {
  if (rawValueIndex !== NO_INDEX && pool[rawValueIndex] !== undefined) {
    return pool[rawValueIndex];
  }
  const dataType = view.getUint8(offset + 3);
  const data = view.getUint32(offset + 4, true);
  switch (dataType) {
    case 0x03: // string
      return pool[data] ?? '';
    case 0x10: // int (decimal)
      return String(data | 0);
    case 0x11: // int (hex)
      return `0x${data.toString(16)}`;
    case 0x12: // boolean
      return data !== 0 ? 'true' : 'false';
    case 0x01: // reference
      return `@${data.toString(16).padStart(8, '0')}`;
    case 0x02: // attribute reference
      return `?${data.toString(16).padStart(8, '0')}`;
    case 0x04: {
      const buf = new DataView(new ArrayBuffer(4));
      buf.setUint32(0, data, true);
      return String(buf.getFloat32(0, true));
    }
    case 0x1c:
    case 0x1d:
    case 0x1e:
    case 0x1f: // colors
      return `#${data.toString(16).padStart(8, '0')}`;
    default:
      return String(data);
  }
}

/** Parse binary AXML into an element tree. Throws on non-AXML input. */
export function parseAxml(bytes: Uint8Array): AxmlElement {
  if (bytes.length < 8) throw new Error('file is too small to be a manifest');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // A plain-text manifest (some tooling produces one) is handled by caller.
  if (view.getUint16(0, true) !== 0x0003) {
    throw new Error('not a binary Android manifest');
  }

  let pool: string[] = [];
  const namespaces = new Map<string, string>(); // uri -> prefix
  const stack: AxmlElement[] = [];
  let root: AxmlElement | null = null;

  let offset = view.getUint16(2, true); // header size of file header
  while (offset + 8 <= bytes.length) {
    const chunkType = view.getUint16(offset, true);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkSize < 8 || offset + chunkSize > bytes.length + 8) break;

    if (chunkType === 0x0001) {
      pool = readStringPool(view, bytes, offset);
    } else if (chunkType === 0x0100) {
      // start namespace: prefix index, uri index after line/comment
      const prefix = pool[view.getUint32(offset + 16, true)] ?? '';
      const uri = pool[view.getUint32(offset + 20, true)] ?? '';
      if (uri) namespaces.set(uri, prefix);
    } else if (chunkType === 0x0102) {
      // start element
      const name = pool[view.getUint32(offset + 20, true)] ?? 'unknown';
      const attributeStart = view.getUint16(offset + 24, true);
      const attributeSize = view.getUint16(offset + 26, true);
      const attributeCount = view.getUint16(offset + 28, true);
      const attributes: Record<string, string> = {};
      const attrBase = offset + 16 + attributeStart;
      for (let i = 0; i < attributeCount; i += 1) {
        const attrOffset = attrBase + i * attributeSize;
        if (attrOffset + 20 > bytes.length) break;
        const nsIndex = view.getUint32(attrOffset, true);
        const attrName = pool[view.getUint32(attrOffset + 4, true)] ?? `attr${i}`;
        const rawValue = view.getUint32(attrOffset + 8, true);
        const value = typedValueToString(view, attrOffset + 12, pool, rawValue);
        let qualified = attrName;
        if (nsIndex !== NO_INDEX) {
          const uri = pool[nsIndex] ?? '';
          const prefix =
            namespaces.get(uri) ||
            (uri.includes('schemas.android.com') ? 'android' : '');
          if (prefix) qualified = `${prefix}:${attrName}`;
        }
        attributes[qualified] = value;
      }
      const element: AxmlElement = { name, attributes, children: [] };
      if (stack.length > 0) {
        stack[stack.length - 1].children.push(element);
      } else if (!root) {
        root = element;
      }
      stack.push(element);
    } else if (chunkType === 0x0103) {
      stack.pop();
    }
    offset += chunkSize;
  }

  if (!root) throw new Error('no elements found in manifest');
  return root;
}

function renderAxml(element: AxmlElement, depth: number, lines: string[]): void {
  const indent = '  '.repeat(depth);
  const attrs = Object.entries(element.attributes)
    .map(([key, value]) => ` ${key}="${escapeXml(value)}"`)
    .join('');
  if (element.children.length === 0) {
    lines.push(`${indent}<${element.name}${attrs} />`);
    return;
  }
  lines.push(`${indent}<${element.name}${attrs}>`);
  for (const child of element.children) renderAxml(child, depth + 1, lines);
  lines.push(`${indent}</${element.name}>`);
}

function attr(element: AxmlElement | undefined, name: string): string {
  if (!element) return '';
  return element.attributes[`android:${name}`] ?? element.attributes[name] ?? '';
}

export function summarizeAndroidManifest(root: AxmlElement): AndroidManifestInfo {
  const lines: string[] = ['<?xml version="1.0" encoding="utf-8"?>'];
  renderAxml(root, 0, lines);

  const permissions: string[] = [];
  const exportedComponents: string[] = [];
  let componentCount = 0;
  let minSdk = '';
  let targetSdk = '';
  let application: AxmlElement | undefined;

  const componentTags = new Set(['activity', 'activity-alias', 'service', 'receiver', 'provider']);
  const walk = (element: AxmlElement) => {
    if (element.name === 'uses-permission' || element.name === 'uses-permission-sdk-23') {
      const name = attr(element, 'name');
      if (name) permissions.push(name);
    } else if (element.name === 'uses-sdk') {
      minSdk = attr(element, 'minSdkVersion');
      targetSdk = attr(element, 'targetSdkVersion');
    } else if (element.name === 'application') {
      application = element;
    }
    if (componentTags.has(element.name)) {
      componentCount += 1;
      if (attr(element, 'exported') === 'true') {
        exportedComponents.push(attr(element, 'name') || element.name);
      }
    }
    element.children.forEach(walk);
  };
  walk(root);

  const boolOrNull = (value: string): boolean | null =>
    value === 'true' ? true : value === 'false' ? false : null;

  return {
    packageName: root.attributes.package ?? '',
    versionName: attr(root, 'versionName'),
    versionCode: attr(root, 'versionCode'),
    minSdk,
    targetSdk,
    permissions,
    debuggable: attr(application, 'debuggable') === 'true',
    allowBackup: boolOrNull(attr(application, 'allowBackup')),
    usesCleartextTraffic: boolOrNull(attr(application, 'usesCleartextTraffic')),
    exportedComponents,
    componentCount,
    xml: lines.join('\n'),
  };
}

/** Plain-words labels for permissions that deserve a second look. */
export const DANGEROUS_PERMISSIONS: Record<string, string> = {
  'android.permission.READ_SMS': 'read your text messages',
  'android.permission.SEND_SMS': 'send text messages',
  'android.permission.RECEIVE_SMS': 'receive text messages',
  'android.permission.READ_CONTACTS': 'read your contacts',
  'android.permission.WRITE_CONTACTS': 'change your contacts',
  'android.permission.ACCESS_FINE_LOCATION': 'use your precise location',
  'android.permission.ACCESS_COARSE_LOCATION': 'use your approximate location',
  'android.permission.ACCESS_BACKGROUND_LOCATION': 'track your location in the background',
  'android.permission.CAMERA': 'use the camera',
  'android.permission.RECORD_AUDIO': 'use the microphone',
  'android.permission.READ_EXTERNAL_STORAGE': 'read files in shared storage',
  'android.permission.WRITE_EXTERNAL_STORAGE': 'write files in shared storage',
  'android.permission.READ_MEDIA_IMAGES': 'read your photos',
  'android.permission.READ_MEDIA_VIDEO': 'read your videos',
  'android.permission.READ_MEDIA_AUDIO': 'read your audio files',
  'android.permission.MANAGE_EXTERNAL_STORAGE': 'manage all files on the device',
  'android.permission.READ_PHONE_STATE': 'read phone state and identifiers',
  'android.permission.CALL_PHONE': 'make phone calls',
  'android.permission.READ_CALL_LOG': 'read your call history',
  'android.permission.BIND_ACCESSIBILITY_SERVICE': 'act as an accessibility service (can see and tap the screen)',
  'android.permission.SYSTEM_ALERT_WINDOW': 'draw on top of other apps',
  'android.permission.REQUEST_INSTALL_PACKAGES': 'install other apps',
  'android.permission.QUERY_ALL_PACKAGES': 'see every app installed on the device',
  'android.permission.BODY_SENSORS': 'read body/health sensors',
  'android.permission.ACTIVITY_RECOGNITION': 'recognize physical activity',
  'android.permission.POST_NOTIFICATIONS': 'send notifications',
  'android.permission.BLUETOOTH_CONNECT': 'connect to nearby Bluetooth devices',
  'android.permission.NEARBY_WIFI_DEVICES': 'scan for nearby Wi-Fi devices',
};

export function dangerousPermissions(permissions: string[]): { permission: string; plainWords: string }[] {
  return permissions
    .filter((p) => p in DANGEROUS_PERMISSIONS)
    .map((p) => ({ permission: p, plainWords: DANGEROUS_PERMISSIONS[p] }));
}

/* ------------------------------------------------------------------ */
/* Binary plist (bplist00) + XML plist parsers                         */
/* ------------------------------------------------------------------ */

export type PlistValue =
  | string
  | number
  | boolean
  | null
  | PlistValue[]
  | { [key: string]: PlistValue };

export function parseBplist(bytes: Uint8Array): PlistValue {
  const header = new TextDecoder('ascii').decode(bytes.subarray(0, 8));
  if (header !== 'bplist00' || bytes.length < 40) {
    throw new Error('not a binary plist');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trailer = bytes.length - 32;
  const offsetIntSize = bytes[trailer + 6];
  const refSize = bytes[trailer + 7];
  const numObjects = Number(view.getBigUint64(trailer + 8, false));
  const topObject = Number(view.getBigUint64(trailer + 16, false));
  const offsetTableOffset = Number(view.getBigUint64(trailer + 24, false));

  const readSizedInt = (pos: number, size: number): number => {
    let value = 0;
    for (let i = 0; i < size; i += 1) value = value * 256 + bytes[pos + i];
    return value;
  };
  const objectOffset = (index: number): number =>
    readSizedInt(offsetTableOffset + index * offsetIntSize, offsetIntSize);

  const parseObject = (index: number, depth: number): PlistValue => {
    if (depth > 64 || index >= numObjects) return null;
    const pos = objectOffset(index);
    const marker = bytes[pos];
    const type = marker >> 4;
    let size = marker & 0x0f;
    let cursor = pos + 1;
    if (size === 0x0f) {
      // Size is stored as a following int object.
      const intMarker = bytes[cursor];
      const intBytes = 1 << (intMarker & 0x0f);
      size = readSizedInt(cursor + 1, intBytes);
      cursor += 1 + intBytes;
    }
    switch (type) {
      case 0x0:
        if (size === 8) return false;
        if (size === 9) return true;
        return null;
      case 0x1: {
        const byteCount = 1 << size;
        // Values beyond 2^53 lose precision; fine for audit evidence.
        return readSizedInt(cursor, Math.min(byteCount, 8));
      }
      case 0x2: {
        const byteCount = 1 << size;
        return byteCount === 4
          ? view.getFloat32(cursor, false)
          : view.getFloat64(cursor, false);
      }
      case 0x3: {
        const seconds = view.getFloat64(cursor, false);
        return new Date(Date.UTC(2001, 0, 1) + seconds * 1000).toISOString();
      }
      case 0x4:
        return `<data ${size} bytes>`;
      case 0x5:
        return new TextDecoder('ascii').decode(bytes.subarray(cursor, cursor + size));
      case 0x6: {
        let text = '';
        for (let i = 0; i < size; i += 1) {
          text += String.fromCharCode(view.getUint16(cursor + i * 2, false));
        }
        return text;
      }
      case 0x7:
        return new TextDecoder('utf-8').decode(bytes.subarray(cursor, cursor + size));
      case 0x8:
        return readSizedInt(cursor, size + 1);
      case 0xa:
      case 0xc: {
        const items: PlistValue[] = [];
        for (let i = 0; i < size; i += 1) {
          const ref = readSizedInt(cursor + i * refSize, refSize);
          items.push(parseObject(ref, depth + 1));
        }
        return items;
      }
      case 0xd: {
        const dict: Record<string, PlistValue> = {};
        for (let i = 0; i < size; i += 1) {
          const keyRef = readSizedInt(cursor + i * refSize, refSize);
          const valueRef = readSizedInt(cursor + (size + i) * refSize, refSize);
          const key = parseObject(keyRef, depth + 1);
          dict[String(key)] = parseObject(valueRef, depth + 1);
        }
        return dict;
      }
      default:
        return null;
    }
  };

  return parseObject(topObject, 0);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

/** Minimal XML plist parser (dict/array/key/string/number/bool/data/date). */
export function parseXmlPlist(xml: string): PlistValue {
  const tokens = xml.match(/<[^>]+>|[^<]+/g) ?? [];
  let pos = 0;

  const nextTag = (): string => {
    while (pos < tokens.length) {
      const token = tokens[pos].trim();
      pos += 1;
      if (token.startsWith('<')) return token;
    }
    return '';
  };
  const readTextUntilClose = (): string => {
    let text = '';
    while (pos < tokens.length && !tokens[pos].trim().startsWith('</')) {
      text += tokens[pos];
      pos += 1;
    }
    pos += 1; // consume closing tag
    return decodeXmlEntities(text.trim());
  };

  const parseValue = (tag: string): PlistValue => {
    if (tag.startsWith('<dict')) {
      if (tag.endsWith('/>')) return {};
      const dict: Record<string, PlistValue> = {};
      for (;;) {
        const keyTag = nextTag();
        if (keyTag.startsWith('</dict') || keyTag === '') return dict;
        if (!keyTag.startsWith('<key')) continue;
        const key = readTextUntilClose();
        dict[key] = parseValue(nextTag());
      }
    }
    if (tag.startsWith('<array')) {
      if (tag.endsWith('/>')) return [];
      const items: PlistValue[] = [];
      for (;;) {
        const itemTag = nextTag();
        if (itemTag.startsWith('</array') || itemTag === '') return items;
        items.push(parseValue(itemTag));
      }
    }
    if (tag.startsWith('<string')) return tag.endsWith('/>') ? '' : readTextUntilClose();
    if (tag.startsWith('<integer')) return Number(readTextUntilClose()) || 0;
    if (tag.startsWith('<real')) return Number(readTextUntilClose()) || 0;
    if (tag.startsWith('<true')) return true;
    if (tag.startsWith('<false')) return false;
    if (tag.startsWith('<date')) return readTextUntilClose();
    if (tag.startsWith('<data')) {
      const base64 = readTextUntilClose().replace(/\s/g, '');
      return `<data ${Math.floor((base64.length * 3) / 4)} bytes>`;
    }
    if (tag.startsWith('<key')) return readTextUntilClose();
    return null;
  };

  // Skip to the first value tag inside <plist>.
  for (;;) {
    const tag = nextTag();
    if (tag === '') return null;
    if (tag.startsWith('<?') || tag.startsWith('<!') || tag.startsWith('<plist')) continue;
    return parseValue(tag);
  }
}

export function parsePlist(bytes: Uint8Array): PlistValue {
  const head = new TextDecoder('ascii').decode(bytes.subarray(0, 8));
  if (head === 'bplist00') return parseBplist(bytes);
  return parseXmlPlist(new TextDecoder('utf-8').decode(bytes));
}

export function plistToText(value: PlistValue, indent = ''): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return value
      .map((item) => `${indent}- ${plistToText(item, `${indent}  `).trimStart()}`)
      .join('\n');
  }
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => {
        if (item !== null && typeof item === 'object') {
          return `${indent}${key}:\n${plistToText(item, `${indent}  `)}`;
        }
        return `${indent}${key}: ${plistToText(item)}`;
      })
      .join('\n');
  }
  return String(value);
}

/* ------------------------------------------------------------------ */
/* Interesting-string extraction from compiled code                    */
/* ------------------------------------------------------------------ */

const SECRET_PATTERNS: RegExp[] = [
  /AKIA[0-9A-Z]{16}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /sk-[A-Za-z0-9_-]{20,}/,
  /ghp_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{30,}/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /(api[_-]?key|secret|passwd|password|access[_-]?token|auth[_-]?token)\s*[:=]\s*\S{6,}/i,
];

const HOSTNAME_PATTERN =
  /^(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|app|dev|me|info|biz|xyz|top|site|online|cloud|ai|gg|tv|us|uk|de|fr|jp|cn|in|br|au|ca|gov|edu)(?:[/:?#]\S*)?$/i;

export function isInterestingString(text: string): boolean {
  if (/^https?:\/\/\S+/i.test(text)) return true;
  if (SECRET_PATTERNS.some((pattern) => pattern.test(text))) return true;
  // Hostnames: at most 3 labels, so reverse-domain class names like
  // com.example.app.MainActivity (4+ labels, no path) are left out.
  const hostPart = text.split(/[/:?#]/)[0];
  if (hostPart.split('.').length <= 3 && HOSTNAME_PATTERN.test(text)) return true;
  return false;
}

/**
 * Pull URLs, hostnames, and secret-shaped strings out of compiled code
 * (dex / Mach-O). Everything else is noise and is dropped. Output is
 * capped so a huge binary cannot flood the audit.
 */
export function extractInterestingStrings(
  bytes: Uint8Array,
  maxChars = MAX_STRINGS_FILE_CHARS
): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  let totalChars = 0;
  let runStart = -1;

  const flush = (end: number) => {
    if (runStart === -1) return;
    const length = end - runStart;
    if (length >= 6 && length <= 512) {
      const text = new TextDecoder('ascii')
        .decode(bytes.subarray(runStart, end))
        .trim();
      if (text && !seen.has(text) && isInterestingString(text)) {
        seen.add(text);
        kept.push(text);
        totalChars += text.length + 1;
      }
    }
    runStart = -1;
  };

  for (let i = 0; i < bytes.length && totalChars < maxChars; i += 1) {
    const byte = bytes[i];
    if (byte >= 0x20 && byte <= 0x7e) {
      if (runStart === -1) runStart = i;
    } else {
      flush(i);
    }
  }
  flush(bytes.length);
  return kept;
}

/* ------------------------------------------------------------------ */
/* Plain-words summaries                                               */
/* ------------------------------------------------------------------ */

export interface ApkInventory {
  dexFiles: string[];
  nativeLibraries: string[];
  signingFiles: string[];
  totalEntries: number;
}

export function buildApkSummary(info: AndroidManifestInfo, inventory: ApkInventory): string {
  const dangerous = dangerousPermissions(info.permissions);
  const lines: string[] = [
    '# Android app package summary',
    '',
    'This summary was pulled out of the .apk file on the device. The app',
    'package itself was not uploaded. Compiled code cannot be read like',
    'source code, so this is a security and privacy audit of the package:',
    'what it asks the phone for, how it is configured, what web addresses',
    'and possible hardcoded keys are inside it, and any web code it carries.',
    '',
    `- Package name: ${info.packageName || '(not found)'}`,
    `- Version: ${info.versionName || '?'} (build ${info.versionCode || '?'})`,
    `- Oldest Android supported (min SDK): ${info.minSdk || '?'}`,
    `- Built for Android (target SDK): ${info.targetSdk || '?'}`,
    `- Screens/services declared: ${info.componentCount}`,
    `- Parts other apps can open directly (exported): ${info.exportedComponents.length}`,
  ];
  if (info.exportedComponents.length > 0) {
    lines.push(...info.exportedComponents.slice(0, 30).map((name) => `  - ${name}`));
  }
  lines.push(
    '',
    '## Settings that matter for safety',
    '',
    info.debuggable
      ? '- WARNING: debuggable is ON. Anyone with the phone plugged in can inspect the running app. This should never ship in a release build.'
      : '- Debuggable: off (good for a release build).',
    info.usesCleartextTraffic === true
      ? '- WARNING: unencrypted (cleartext HTTP) traffic is allowed. Data can be read or changed on the network path.'
      : info.usesCleartextTraffic === false
        ? '- Unencrypted traffic: blocked (good).'
        : '- Unencrypted traffic: not set in the manifest (Android default applies for its target SDK).',
    info.allowBackup === true
      ? '- App data backup is allowed: app data can be copied off the device with backup tools.'
      : info.allowBackup === false
        ? '- App data backup: blocked.'
        : '- App data backup: not set in the manifest.',
    '',
    `## Permissions (${info.permissions.length} total, ${dangerous.length} sensitive)`,
    ''
  );
  if (dangerous.length > 0) {
    lines.push('Sensitive permissions — each one should have a clear reason:');
    lines.push(...dangerous.map((d) => `- ${d.permission} — can ${d.plainWords}`));
    lines.push('');
  }
  const rest = info.permissions.filter((p) => !(p in DANGEROUS_PERMISSIONS));
  if (rest.length > 0) {
    lines.push('Other permissions:');
    lines.push(...rest.map((p) => `- ${p}`));
    lines.push('');
  }
  if (info.permissions.length === 0) lines.push('No permissions declared.', '');

  lines.push(
    '## What is inside the package',
    '',
    `- Total entries in the package: ${inventory.totalEntries}`,
    `- Compiled code files (dex): ${inventory.dexFiles.length}${inventory.dexFiles.length ? ` (${inventory.dexFiles.join(', ')})` : ''}`,
    `- Native libraries (.so): ${inventory.nativeLibraries.length}`,
    ...inventory.nativeLibraries.slice(0, 30).map((name) => `  - ${name}`),
    `- Signing files: ${inventory.signingFiles.length ? inventory.signingFiles.join(', ') : 'none found'}`,
    '',
    'Web addresses and possible hardcoded keys found in the compiled code',
    'are in apk/dex-strings.txt. Any web code the app carries is included',
    'as its own files. The decoded manifest is apk/AndroidManifest.xml.'
  );
  return lines.join('\n');
}

export const IOS_USAGE_DESCRIPTIONS: Record<string, string> = {
  NSCameraUsageDescription: 'camera',
  NSMicrophoneUsageDescription: 'microphone',
  NSLocationWhenInUseUsageDescription: 'location while the app is open',
  NSLocationAlwaysAndWhenInUseUsageDescription: 'location all the time',
  NSLocationAlwaysUsageDescription: 'location all the time (old style)',
  NSPhotoLibraryUsageDescription: 'photo library',
  NSPhotoLibraryAddUsageDescription: 'adding to the photo library',
  NSContactsUsageDescription: 'contacts',
  NSCalendarsUsageDescription: 'calendar',
  NSRemindersUsageDescription: 'reminders',
  NSHealthShareUsageDescription: 'health data (read)',
  NSHealthUpdateUsageDescription: 'health data (write)',
  NSMotionUsageDescription: 'motion/activity sensors',
  NSBluetoothAlwaysUsageDescription: 'Bluetooth',
  NSBluetoothPeripheralUsageDescription: 'Bluetooth',
  NSSpeechRecognitionUsageDescription: 'speech recognition',
  NSFaceIDUsageDescription: 'Face ID',
  NSLocalNetworkUsageDescription: 'devices on the local network',
  NSUserTrackingUsageDescription: 'tracking across other apps and websites',
  NSAppleMusicUsageDescription: 'Apple Music library',
  NSHomeKitUsageDescription: 'HomeKit accessories',
  NSSiriUsageDescription: 'Siri',
};

export interface IpaInfo {
  bundleId: string;
  version: string;
  build: string;
  minimumOs: string;
  executableName: string;
  usageDescriptions: { key: string; plainWords: string; text: string }[];
  allowsArbitraryLoads: boolean;
  atsExceptions: string[];
  urlSchemes: string[];
}

export function summarizeInfoPlist(plist: PlistValue): IpaInfo {
  const dict = (plist && typeof plist === 'object' && !Array.isArray(plist)
    ? plist
    : {}) as Record<string, PlistValue>;
  const str = (key: string): string =>
    typeof dict[key] === 'string' ? (dict[key] as string) : '';

  const usageDescriptions = Object.entries(IOS_USAGE_DESCRIPTIONS)
    .filter(([key]) => typeof dict[key] === 'string')
    .map(([key, plainWords]) => ({ key, plainWords, text: dict[key] as string }));

  const ats = (dict.NSAppTransportSecurity ?? {}) as Record<string, PlistValue>;
  const atsExceptions: string[] = [];
  const exceptionDomains = ats.NSExceptionDomains;
  if (exceptionDomains && typeof exceptionDomains === 'object' && !Array.isArray(exceptionDomains)) {
    atsExceptions.push(...Object.keys(exceptionDomains));
  }

  const urlSchemes: string[] = [];
  const urlTypes = dict.CFBundleURLTypes;
  if (Array.isArray(urlTypes)) {
    for (const entry of urlTypes) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const schemes = (entry as Record<string, PlistValue>).CFBundleURLSchemes;
        if (Array.isArray(schemes)) {
          urlSchemes.push(...schemes.filter((s): s is string => typeof s === 'string'));
        }
      }
    }
  }

  return {
    bundleId: str('CFBundleIdentifier'),
    version: str('CFBundleShortVersionString'),
    build: str('CFBundleVersion'),
    minimumOs: str('MinimumOSVersion'),
    executableName: str('CFBundleExecutable'),
    usageDescriptions,
    allowsArbitraryLoads: ats.NSAllowsArbitraryLoads === true,
    atsExceptions,
    urlSchemes,
  };
}

export interface IpaInventory {
  frameworks: string[];
  plugins: string[];
  totalEntries: number;
  provisioning: {
    debuggable: boolean | null;
    applicationIdentifier: string;
    keychainGroups: string[];
    expirationDate: string;
  } | null;
}

export function buildIpaSummary(info: IpaInfo, inventory: IpaInventory): string {
  const lines: string[] = [
    '# iPhone app package summary',
    '',
    'This summary was pulled out of the .ipa file on the device. The app',
    'package itself was not uploaded. Compiled code cannot be read like',
    'source code, so this is a security and privacy audit of the package:',
    'what it asks the phone for, how it is configured, what web addresses',
    'and possible hardcoded keys are inside it, and any web code it carries.',
    '',
    `- Bundle ID: ${info.bundleId || '(not found)'}`,
    `- Version: ${info.version || '?'} (build ${info.build || '?'})`,
    `- Oldest iOS supported: ${info.minimumOs || '?'}`,
    `- Main executable: ${info.executableName || '(not found)'}`,
    '',
    '## Settings that matter for safety',
    '',
    info.allowsArbitraryLoads
      ? '- WARNING: App Transport Security is switched off (NSAllowsArbitraryLoads). The app may send data over unencrypted connections.'
      : '- App Transport Security: on (encrypted connections required by default).',
  ];
  if (info.atsExceptions.length > 0) {
    lines.push(
      `- Transport-security exceptions for these domains: ${info.atsExceptions.join(', ')}`
    );
  }
  if (info.urlSchemes.length > 0) {
    lines.push(
      `- URL schemes other apps can use to open this app: ${info.urlSchemes.join(', ')}`
    );
  }
  if (inventory.provisioning) {
    const prov = inventory.provisioning;
    lines.push(
      prov.debuggable === true
        ? '- WARNING: the provisioning profile allows debugging (get-task-allow). This looks like a development build, not an App Store build.'
        : '- Provisioning profile: debugging not allowed (release-style build).',
      `- Provisioning application identifier: ${prov.applicationIdentifier || '(not found)'}`,
      `- Provisioning expires: ${prov.expirationDate || '(not found)'}`
    );
    if (prov.keychainGroups.length > 0) {
      lines.push(`- Shared keychain groups: ${prov.keychainGroups.join(', ')}`);
    }
  } else {
    lines.push('- No provisioning profile found (normal for App Store downloads).');
  }

  lines.push(
    '',
    `## Sensitive permissions it declares (${info.usageDescriptions.length})`,
    ''
  );
  if (info.usageDescriptions.length > 0) {
    lines.push('Each one shows the user a prompt with this explanation:');
    lines.push(
      ...info.usageDescriptions.map(
        (u) => `- ${u.plainWords} (${u.key}): "${u.text}"`
      )
    );
  } else {
    lines.push('None declared in Info.plist.');
  }

  lines.push(
    '',
    '## What is inside the package',
    '',
    `- Total entries in the package: ${inventory.totalEntries}`,
    `- Bundled frameworks: ${inventory.frameworks.length ? inventory.frameworks.join(', ') : 'none'}`,
    `- App extensions (PlugIns): ${inventory.plugins.length ? inventory.plugins.join(', ') : 'none'}`,
    '',
    'Web addresses and possible hardcoded keys found in the compiled code',
    'are in ipa/binary-strings.txt. Any web code the app carries is',
    'included as its own files. The decoded settings are ipa/Info.plist.txt.'
  );
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Package extraction                                                  */
/* ------------------------------------------------------------------ */

interface CollectedText {
  files: AuditedFile[];
  skipped: number;
  totalChars: number;
}

function isTextEntryPath(path: string): boolean {
  const dot = path.lastIndexOf('.');
  if (dot === -1) return false;
  return TEXT_EXTENSIONS.has(path.slice(dot).toLowerCase());
}

/**
 * Collect web/text assets under a prefix (APK assets/ + res/raw, or the
 * .app bundle), applying the same secret-file exclusion and size rules
 * as ZIP import.
 */
async function collectTextAssets(
  zip: JSZip,
  entries: { path: string; entry: JSZip.JSZipObject }[],
  virtualPrefix: string,
  collected: CollectedText
): Promise<void> {
  for (const { path, entry } of entries) {
    if (collected.files.length >= MAX_EXTRACTED_FILES) {
      collected.skipped += 1;
      continue;
    }
    if (!isTextEntryPath(path) || shouldExcludeFilePath(path)) {
      collected.skipped += 1;
      continue;
    }
    const size = entryUncompressedSize(entry);
    if (size !== null && size > MAX_TEXT_ENTRY_BYTES) {
      collected.skipped += 1;
      continue;
    }
    const content = await entry.async('string');
    if (content.length > MAX_TEXT_ENTRY_BYTES || isLikelyBinaryContent(content)) {
      collected.skipped += 1;
      continue;
    }
    if (collected.totalChars + content.length > MAX_TOTAL_EXTRACTED_CHARS) {
      collected.skipped += 1;
      continue;
    }
    collected.files.push(makeFile(`${virtualPrefix}/${path}`, content));
    collected.totalChars += content.length;
  }
}

async function extractApk(
  zip: JSZip,
  fileName: string,
  allPaths: string[]
): Promise<AppPackageResult> {
  const manifestEntry = zip.file('AndroidManifest.xml');
  if (!manifestEntry) {
    throw new Error(
      'This file does not look like an Android app — there is no AndroidManifest.xml inside it. Pick a real .apk file and try again.'
    );
  }
  const manifestBytes = await manifestEntry.async('uint8array');
  let info: AndroidManifestInfo;
  try {
    info = summarizeAndroidManifest(parseAxml(manifestBytes));
  } catch {
    // A few tools ship a plain-text manifest; accept that too.
    const text = new TextDecoder('utf-8').decode(manifestBytes);
    if (!text.includes('<manifest')) {
      throw new Error(
        'The AndroidManifest.xml inside this file could not be read, so the app cannot be audited. The file may be damaged or not a real .apk.'
      );
    }
    info = {
      packageName: /package="([^"]*)"/.exec(text)?.[1] ?? '',
      versionName: /versionName="([^"]*)"/.exec(text)?.[1] ?? '',
      versionCode: /versionCode="([^"]*)"/.exec(text)?.[1] ?? '',
      minSdk: /minSdkVersion="([^"]*)"/.exec(text)?.[1] ?? '',
      targetSdk: /targetSdkVersion="([^"]*)"/.exec(text)?.[1] ?? '',
      permissions: [...text.matchAll(/uses-permission[^>]*name="([^"]*)"/g)].map((m) => m[1]),
      debuggable: /debuggable="true"/.test(text),
      allowBackup: null,
      usesCleartextTraffic: /usesCleartextTraffic="true"/.test(text) ? true : null,
      exportedComponents: [],
      componentCount: 0,
      xml: text,
    };
  }

  const inventory: ApkInventory = {
    dexFiles: allPaths.filter((p) => /^classes\d*\.dex$/.test(p)),
    nativeLibraries: allPaths.filter((p) => p.startsWith('lib/') && p.endsWith('.so')),
    signingFiles: allPaths.filter((p) =>
      /^META-INF\/[^/]+\.(RSA|DSA|EC|SF)$/i.test(p) || p === 'META-INF/MANIFEST.MF'
    ),
    totalEntries: allPaths.length,
  };

  const collected: CollectedText = { files: [], skipped: 0, totalChars: 0 };
  collected.files.push(makeFile('apk/app-summary.md', buildApkSummary(info, inventory)));
  collected.files.push(makeFile('apk/AndroidManifest.xml', info.xml));
  collected.totalChars = collected.files.reduce((sum, f) => sum + f.content.length, 0);

  // Interesting strings from every dex file, combined and capped.
  const stringSet = new Set<string>();
  let stringsChars = 0;
  for (const dexPath of inventory.dexFiles) {
    const entry = zip.file(dexPath);
    if (!entry) continue;
    const size = entryUncompressedSize(entry);
    if (size !== null && size > MAX_BINARY_SCAN_BYTES) continue;
    const bytes = await entry.async('uint8array');
    for (const text of extractInterestingStrings(bytes)) {
      if (stringSet.has(text)) continue;
      if (stringsChars + text.length + 1 > MAX_STRINGS_FILE_CHARS) break;
      stringSet.add(text);
      stringsChars += text.length + 1;
    }
  }
  if (stringSet.size > 0) {
    collected.files.push(
      makeFile(
        'apk/dex-strings.txt',
        [
          '# Web addresses, hostnames, and possible hardcoded keys pulled',
          '# out of the compiled code (classes*.dex). Everything else in',
          '# the compiled code was left out. A real key or password in',
          '# this list means it ships inside every copy of the app.',
          '',
          ...stringSet,
        ].join('\n')
      )
    );
  }

  const assetEntries = allPaths
    .filter((p) => p.startsWith('assets/') || p.startsWith('res/raw/'))
    .map((path) => ({ path, entry: zip.file(path)! }))
    .filter((item) => item.entry);
  await collectTextAssets(zip, assetEntries, 'apk', collected);

  const projectName = info.packageName || fileName.replace(/\.apk$/i, '');
  return {
    kind: 'apk',
    projectName,
    files: collected.files,
    filteredOutCount: collected.skipped,
    note: `Pulled ${collected.files.length} files out of the Android app package — permissions, settings, and embedded code are ready to audit. The app file itself stays on your device.`,
  };
}

async function extractIpa(
  zip: JSZip,
  fileName: string,
  allPaths: string[]
): Promise<AppPackageResult> {
  const appPrefix = allPaths
    .map((p) => /^Payload\/([^/]+\.app)\//.exec(p)?.[1])
    .find((name): name is string => Boolean(name));
  if (!appPrefix) {
    throw new Error(
      'This file does not look like an iPhone app — there is no Payload/<App>.app folder inside it. Pick a real .ipa file and try again.'
    );
  }
  const base = `Payload/${appPrefix}/`;
  const infoEntry = zip.file(`${base}Info.plist`);
  if (!infoEntry) {
    throw new Error(
      'The Info.plist inside this app could not be found, so the app cannot be audited. The file may be damaged or not a real .ipa.'
    );
  }
  let plist: PlistValue;
  try {
    plist = parsePlist(await infoEntry.async('uint8array'));
  } catch {
    throw new Error(
      'The Info.plist inside this app could not be read, so the app cannot be audited. The file may be damaged or not a real .ipa.'
    );
  }
  const info = summarizeInfoPlist(plist);

  // Provisioning profile: CMS-signed, with an XML plist embedded inside.
  let provisioning: IpaInventory['provisioning'] = null;
  const provisionEntry = zip.file(`${base}embedded.mobileprovision`);
  if (provisionEntry) {
    try {
      const raw = new TextDecoder('latin1').decode(
        await provisionEntry.async('uint8array')
      );
      const start = raw.indexOf('<?xml');
      const end = raw.indexOf('</plist>');
      if (start !== -1 && end !== -1) {
        const profile = parseXmlPlist(raw.slice(start, end + '</plist>'.length));
        const dict = (profile && typeof profile === 'object' && !Array.isArray(profile)
          ? profile
          : {}) as Record<string, PlistValue>;
        const entitlements = (dict.Entitlements ?? {}) as Record<string, PlistValue>;
        const keychain = entitlements['keychain-access-groups'];
        provisioning = {
          debuggable:
            typeof entitlements['get-task-allow'] === 'boolean'
              ? (entitlements['get-task-allow'] as boolean)
              : null,
          applicationIdentifier:
            typeof entitlements['application-identifier'] === 'string'
              ? (entitlements['application-identifier'] as string)
              : '',
          keychainGroups: Array.isArray(keychain)
            ? keychain.filter((g): g is string => typeof g === 'string')
            : [],
          expirationDate:
            typeof dict.ExpirationDate === 'string' ? dict.ExpirationDate : '',
        };
      }
    } catch {
      provisioning = null; // Unparseable profile: skip it, audit the rest.
    }
  }

  const frameworkNames = new Set<string>();
  const pluginNames = new Set<string>();
  for (const path of allPaths) {
    const framework = new RegExp(`^${base}Frameworks/([^/]+\\.framework)/`).exec(path);
    if (framework) frameworkNames.add(framework[1]);
    const plugin = new RegExp(`^${base}PlugIns/([^/]+\\.appex)/`).exec(path);
    if (plugin) pluginNames.add(plugin[1]);
  }

  const inventory: IpaInventory = {
    frameworks: [...frameworkNames].sort(),
    plugins: [...pluginNames].sort(),
    totalEntries: allPaths.length,
    provisioning,
  };

  const collected: CollectedText = { files: [], skipped: 0, totalChars: 0 };
  collected.files.push(makeFile('ipa/app-summary.md', buildIpaSummary(info, inventory)));
  collected.files.push(makeFile('ipa/Info.plist.txt', plistToText(plist)));
  collected.totalChars = collected.files.reduce((sum, f) => sum + f.content.length, 0);

  // Interesting strings from the main executable only.
  if (info.executableName) {
    const execEntry = zip.file(`${base}${info.executableName}`);
    const size = execEntry ? entryUncompressedSize(execEntry) : null;
    if (execEntry && (size === null || size <= MAX_BINARY_SCAN_BYTES)) {
      const strings = extractInterestingStrings(await execEntry.async('uint8array'));
      if (strings.length > 0) {
        collected.files.push(
          makeFile(
            'ipa/binary-strings.txt',
            [
              '# Web addresses, hostnames, and possible hardcoded keys pulled',
              '# out of the compiled app executable. Everything else in the',
              '# compiled code was left out. A real key or password in this',
              '# list means it ships inside every copy of the app.',
              '',
              ...strings,
            ].join('\n')
          )
        );
      }
    }
  }

  // Web assets inside the .app (skip frameworks/extensions and the
  // executable itself; those are inventory, not source).
  const assetEntries = allPaths
    .filter(
      (p) =>
        p.startsWith(base) &&
        !p.startsWith(`${base}Frameworks/`) &&
        !p.startsWith(`${base}PlugIns/`) &&
        p !== `${base}Info.plist` &&
        p !== `${base}embedded.mobileprovision`
    )
    .map((path) => ({
      path: path.slice('Payload/'.length),
      entry: zip.file(path)!,
    }))
    .filter((item) => item.entry);
  await collectTextAssets(zip, assetEntries, 'ipa', collected);

  const projectName =
    info.bundleId || appPrefix.replace(/\.app$/i, '') || fileName.replace(/\.ipa$/i, '');
  return {
    kind: 'ipa',
    projectName,
    files: collected.files,
    filteredOutCount: collected.skipped,
    note: `Pulled ${collected.files.length} files out of the iPhone app package — permissions, settings, and embedded code are ready to audit. The app file itself stays on your device.`,
  };
}

/**
 * Extract audit-ready text files from an .apk or .ipa. Runs entirely
 * locally; throws plain-words errors for files that are not real app
 * packages.
 */
export async function extractAppPackage(
  fileName: string,
  data: ArrayBuffer | Uint8Array
): Promise<AppPackageResult> {
  const lower = fileName.toLowerCase();
  const isApk = lower.endsWith('.apk');
  const isIpa = lower.endsWith('.ipa');
  if (!isApk && !isIpa) {
    throw new Error('Pick an Android .apk file or an iPhone .ipa file.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error(
      `This file could not be opened as an app package. It may be damaged, or it may not really be a ${isApk ? '.apk' : '.ipa'} file.`
    );
  }

  const allPaths: string[] = [];
  zip.forEach((relativePath, entry) => {
    if (!entry.dir) allPaths.push(normalizeArchivePath(relativePath));
  });

  return isApk
    ? extractApk(zip, fileName, allPaths)
    : extractIpa(zip, fileName, allPaths);
}
