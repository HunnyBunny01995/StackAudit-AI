import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  buildApkSummary,
  buildIpaSummary,
  dangerousPermissions,
  extractAppPackage,
  extractInterestingStrings,
  parseAxml,
  parseBplist,
  parseXmlPlist,
  summarizeAndroidManifest,
  summarizeInfoPlist,
} from './appPackage';

/* ------------------------------------------------------------------ */
/* Minimal binary AXML builder for tests                               */
/* ------------------------------------------------------------------ */

interface TestAttr {
  name: string;
  value: string | number | boolean;
  android?: boolean;
}
interface TestElement {
  name: string;
  attrs?: TestAttr[];
  children?: TestElement[];
}

const ANDROID_NS = 'http://schemas.android.com/apk/res/android';

function buildAxml(root: TestElement): Uint8Array {
  const strings: string[] = [];
  const indexOf = (text: string): number => {
    let idx = strings.indexOf(text);
    if (idx === -1) {
      idx = strings.length;
      strings.push(text);
    }
    return idx;
  };
  indexOf('android');
  indexOf(ANDROID_NS);
  const collect = (element: TestElement) => {
    indexOf(element.name);
    for (const attr of element.attrs ?? []) {
      indexOf(attr.name);
      if (typeof attr.value === 'string') indexOf(attr.value);
    }
    element.children?.forEach(collect);
  };
  collect(root);

  const chunks: Buffer[] = [];

  // String pool (UTF-16).
  const poolData: Buffer[] = [];
  const offsets: number[] = [];
  let poolDataLength = 0;
  for (const text of strings) {
    offsets.push(poolDataLength);
    const buf = Buffer.alloc(2 + text.length * 2 + 2);
    buf.writeUInt16LE(text.length, 0);
    for (let i = 0; i < text.length; i += 1) {
      buf.writeUInt16LE(text.charCodeAt(i), 2 + i * 2);
    }
    poolData.push(buf);
    poolDataLength += buf.length;
  }
  const poolHeaderSize = 28;
  const stringsStart = poolHeaderSize + strings.length * 4;
  const poolSize = stringsStart + poolDataLength;
  const paddedPoolSize = poolSize + ((4 - (poolSize % 4)) % 4);
  const pool = Buffer.alloc(paddedPoolSize);
  pool.writeUInt16LE(0x0001, 0);
  pool.writeUInt16LE(poolHeaderSize, 2);
  pool.writeUInt32LE(paddedPoolSize, 4);
  pool.writeUInt32LE(strings.length, 8);
  pool.writeUInt32LE(0, 12); // style count
  pool.writeUInt32LE(0, 16); // flags: UTF-16
  pool.writeUInt32LE(stringsStart, 20);
  pool.writeUInt32LE(0, 24); // styles start
  offsets.forEach((offset, i) => pool.writeUInt32LE(offset, poolHeaderSize + i * 4));
  let cursor = stringsStart;
  for (const buf of poolData) {
    buf.copy(pool, cursor);
    cursor += buf.length;
  }
  chunks.push(pool);

  const namespaceChunk = (type: number): Buffer => {
    const buf = Buffer.alloc(24);
    buf.writeUInt16LE(type, 0);
    buf.writeUInt16LE(16, 2);
    buf.writeUInt32LE(24, 4);
    buf.writeUInt32LE(0, 8); // line
    buf.writeInt32LE(-1, 12); // comment
    buf.writeUInt32LE(indexOf('android'), 16);
    buf.writeUInt32LE(indexOf(ANDROID_NS), 20);
    return buf;
  };
  chunks.push(namespaceChunk(0x0100));

  const writeElement = (element: TestElement) => {
    const attrs = element.attrs ?? [];
    const size = 36 + attrs.length * 20;
    const buf = Buffer.alloc(size);
    buf.writeUInt16LE(0x0102, 0);
    buf.writeUInt16LE(16, 2);
    buf.writeUInt32LE(size, 4);
    buf.writeUInt32LE(0, 8);
    buf.writeInt32LE(-1, 12);
    buf.writeInt32LE(-1, 16); // element namespace
    buf.writeUInt32LE(indexOf(element.name), 20);
    buf.writeUInt16LE(20, 24); // attribute start
    buf.writeUInt16LE(20, 26); // attribute size
    buf.writeUInt16LE(attrs.length, 28);
    attrs.forEach((attr, i) => {
      const base = 36 + i * 20;
      buf.writeInt32LE(attr.android ? indexOf(ANDROID_NS) : -1, base);
      buf.writeUInt32LE(indexOf(attr.name), base + 4);
      if (typeof attr.value === 'string') {
        buf.writeUInt32LE(indexOf(attr.value), base + 8);
        buf.writeUInt16LE(8, base + 12);
        buf.writeUInt8(0x03, base + 15);
        buf.writeUInt32LE(indexOf(attr.value), base + 16);
      } else if (typeof attr.value === 'boolean') {
        buf.writeInt32LE(-1, base + 8);
        buf.writeUInt16LE(8, base + 12);
        buf.writeUInt8(0x12, base + 15);
        buf.writeUInt32LE(attr.value ? 0xffffffff : 0, base + 16);
      } else {
        buf.writeInt32LE(-1, base + 8);
        buf.writeUInt16LE(8, base + 12);
        buf.writeUInt8(0x10, base + 15);
        buf.writeInt32LE(attr.value, base + 16);
      }
    });
    chunks.push(buf);
    element.children?.forEach(writeElement);
    const end = Buffer.alloc(24);
    end.writeUInt16LE(0x0103, 0);
    end.writeUInt16LE(16, 2);
    end.writeUInt32LE(24, 4);
    end.writeUInt32LE(0, 8);
    end.writeInt32LE(-1, 12);
    end.writeInt32LE(-1, 16);
    end.writeUInt32LE(indexOf(element.name), 20);
    chunks.push(end);
  };
  writeElement(root);
  chunks.push(namespaceChunk(0x0101));

  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0003, 0);
  header.writeUInt16LE(8, 2);
  header.writeUInt32LE(8 + body.length, 4);
  return new Uint8Array(Buffer.concat([header, body]));
}

function testManifest(): Uint8Array {
  return buildAxml({
    name: 'manifest',
    attrs: [
      { name: 'package', value: 'com.example.testapp' },
      { name: 'versionCode', value: 7, android: true },
      { name: 'versionName', value: '1.2', android: true },
    ],
    children: [
      {
        name: 'uses-sdk',
        attrs: [
          { name: 'minSdkVersion', value: 24, android: true },
          { name: 'targetSdkVersion', value: 34, android: true },
        ],
      },
      {
        name: 'uses-permission',
        attrs: [{ name: 'name', value: 'android.permission.CAMERA', android: true }],
      },
      {
        name: 'uses-permission',
        attrs: [{ name: 'name', value: 'android.permission.INTERNET', android: true }],
      },
      {
        name: 'application',
        attrs: [
          { name: 'debuggable', value: true, android: true },
          { name: 'usesCleartextTraffic', value: true, android: true },
          { name: 'allowBackup', value: false, android: true },
        ],
        children: [
          {
            name: 'activity',
            attrs: [
              { name: 'name', value: '.MainActivity', android: true },
              { name: 'exported', value: true, android: true },
            ],
          },
          {
            name: 'service',
            attrs: [
              { name: 'name', value: '.SyncService', android: true },
              { name: 'exported', value: false, android: true },
            ],
          },
        ],
      },
    ],
  });
}

test('AXML parser decodes package, permissions, and application flags', () => {
  const info = summarizeAndroidManifest(parseAxml(testManifest()));
  assert.equal(info.packageName, 'com.example.testapp');
  assert.equal(info.versionName, '1.2');
  assert.equal(info.versionCode, '7');
  assert.equal(info.minSdk, '24');
  assert.equal(info.targetSdk, '34');
  assert.deepEqual(info.permissions, [
    'android.permission.CAMERA',
    'android.permission.INTERNET',
  ]);
  assert.equal(info.debuggable, true);
  assert.equal(info.usesCleartextTraffic, true);
  assert.equal(info.allowBackup, false);
  assert.deepEqual(info.exportedComponents, ['.MainActivity']);
  assert.equal(info.componentCount, 2);
  assert.match(info.xml, /<manifest package="com\.example\.testapp"/);
  assert.match(info.xml, /android:debuggable="true"/);
});

test('APK summary flags dangerous permissions, debuggable, and cleartext', () => {
  const info = summarizeAndroidManifest(parseAxml(testManifest()));
  const dangerous = dangerousPermissions(info.permissions);
  assert.equal(dangerous.length, 1);
  assert.equal(dangerous[0].plainWords, 'use the camera');

  const summary = buildApkSummary(info, {
    dexFiles: ['classes.dex'],
    nativeLibraries: ['lib/arm64-v8a/libfoo.so'],
    signingFiles: ['META-INF/CERT.RSA'],
    totalEntries: 42,
  });
  assert.match(summary, /WARNING: debuggable is ON/);
  assert.match(summary, /unencrypted \(cleartext HTTP\) traffic is allowed/);
  assert.match(summary, /android\.permission\.CAMERA — can use the camera/);
  assert.match(summary, /lib\/arm64-v8a\/libfoo\.so/);
});

/* ------------------------------------------------------------------ */
/* Plist parsers                                                       */
/* ------------------------------------------------------------------ */

// Generated with python3 plistlib (FMT_BINARY): bundle id, versions,
// camera + location usage descriptions, ATS arbitrary loads, URL schemes.
const BPLIST_FIXTURE_BASE64 =
  'YnBsaXN0MDDbAQIDBAUGBwgJCgsMDQ4PFRYXGhscHV8QEkNGQnVuZGxlRXhlY3V0YWJsZV8QEkNGQnVuZGxlSWRlbnRpZmllcl8QGkNGQnVuZGxlU2hvcnRWZXJzaW9uU3RyaW5nXxAQQ0ZCdW5kbGVVUkxUeXBlc18QD0NGQnVuZGxlVmVyc2lvbl8QEE1pbmltdW1PU1ZlcnNpb25fEBZOU0FwcFRyYW5zcG9ydFNlY3VyaXR5XxAYTlNDYW1lcmFVc2FnZURlc2NyaXB0aW9uXxAjTlNMb2NhdGlvbldoZW5JblVzZVVzYWdlRGVzY3JpcHRpb25ZU29tZUNvdW50WFNvbWVGbGFnV1Rlc3RBcHBfEBNjb20uZXhhbXBsZS50ZXN0YXBwVTEuMi4zoRDRERJfEBJDRkJ1bmRsZVVSTFNjaGVtZXOiExRXdGVzdGFwcFx0ZXN0YXBwLWF1dGhSNDJUMTUuMNEYGV8QFk5TQWxsb3dzQXJiaXRyYXJ5TG9hZHMJXxAgV2UgdXNlIHRoZSBjYW1lcmEgdG8gc2NhbiBjb2Rlcy5fEBZXZSBzaG93IG5lYXJieSBwbGFjZXMuEAcIAAgAHwA0AEkAZgB5AIsAngC3ANIA+AECAQsBEwEpAS8BMQE0AUkBTAFUAWEBZAFpAWwBhQGGAakBwgHEAAAAAAAAAgEAAAAAAAAAHgAAAAAAAAAAAAAAAAAAAcU=';

test('bplist parser decodes Info.plist values', () => {
  const bytes = new Uint8Array(Buffer.from(BPLIST_FIXTURE_BASE64, 'base64'));
  const info = summarizeInfoPlist(parseBplist(bytes));
  assert.equal(info.bundleId, 'com.example.testapp');
  assert.equal(info.version, '1.2.3');
  assert.equal(info.build, '42');
  assert.equal(info.minimumOs, '15.0');
  assert.equal(info.executableName, 'TestApp');
  assert.equal(info.allowsArbitraryLoads, true);
  assert.deepEqual(info.urlSchemes, ['testapp', 'testapp-auth']);
  assert.equal(info.usageDescriptions.length, 2);
  assert.match(info.usageDescriptions[0].text, /camera to scan codes/);
});

test('XML plist parser handles dict/array/string/bool', () => {
  const plist = parseXmlPlist(`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>com.example.xmlapp</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsArbitraryLoads</key>
    <false/>
    <key>NSExceptionDomains</key>
    <dict>
      <key>legacy.example.com</key>
      <dict><key>NSExceptionAllowsInsecureHTTPLoads</key><true/></dict>
    </dict>
  </dict>
</dict>
</plist>`);
  const info = summarizeInfoPlist(plist);
  assert.equal(info.bundleId, 'com.example.xmlapp');
  assert.equal(info.allowsArbitraryLoads, false);
  assert.deepEqual(info.atsExceptions, ['legacy.example.com']);
});

test('IPA summary flags ATS-off and lists usage descriptions', () => {
  const bytes = new Uint8Array(Buffer.from(BPLIST_FIXTURE_BASE64, 'base64'));
  const info = summarizeInfoPlist(parseBplist(bytes));
  const summary = buildIpaSummary(info, {
    frameworks: ['Alamofire.framework'],
    plugins: ['ShareExtension.appex'],
    totalEntries: 99,
    provisioning: {
      debuggable: true,
      applicationIdentifier: 'TEAMID.com.example.testapp',
      keychainGroups: ['TEAMID.com.example.shared'],
      expirationDate: '2027-01-01T00:00:00Z',
    },
  });
  assert.match(summary, /WARNING: App Transport Security is switched off/);
  assert.match(summary, /WARNING: the provisioning profile allows debugging/);
  assert.match(summary, /camera \(NSCameraUsageDescription\)/);
  assert.match(summary, /Alamofire\.framework/);
});

/* ------------------------------------------------------------------ */
/* String extraction + package-level errors                            */
/* ------------------------------------------------------------------ */

test('string extraction keeps URLs and secret-shaped strings, drops noise', () => {
  const fakeKey = `AIza${'A'.repeat(35)}`;
  const noise = Buffer.from([0, 1, 2, 3, 255, 254, 0, 0]);
  const bytes = new Uint8Array(
    Buffer.concat([
      noise,
      Buffer.from('https://api.example.com/v1/login'),
      noise,
      Buffer.from(fakeKey),
      noise,
      Buffer.from('com.example.app.MainActivity'),
      noise,
      Buffer.from('just some ordinary words here'),
      noise,
      Buffer.from('api_key = hunter2hunter2'),
      noise,
    ])
  );
  const strings = extractInterestingStrings(bytes);
  assert.ok(strings.includes('https://api.example.com/v1/login'));
  assert.ok(strings.includes(fakeKey));
  assert.ok(strings.some((s) => s.includes('api_key')));
  assert.ok(!strings.some((s) => s.includes('MainActivity')));
  assert.ok(!strings.some((s) => s.includes('ordinary words')));
});

test('string extraction respects the size cap', () => {
  const many = Array.from({ length: 200 }, (_, i) => `https://host${i}.example.com/path`);
  const bytes = new Uint8Array(Buffer.from(many.join('\0')));
  const strings = extractInterestingStrings(bytes, 500);
  const total = strings.reduce((sum, s) => sum + s.length + 1, 0);
  assert.ok(strings.length > 0);
  assert.ok(total <= 500 + 64, `cap respected (got ${total})`);
});

test('extractAppPackage rejects non-packages with plain-words errors', async () => {
  await assert.rejects(
    () => extractAppPackage('notes.txt', new Uint8Array([1, 2, 3])),
    /Pick an Android \.apk file or an iPhone \.ipa file/
  );
  await assert.rejects(
    () => extractAppPackage('fake.apk', new Uint8Array(Buffer.from('not a zip at all'))),
    /could not be opened as an app package/
  );
  const zip = new JSZip();
  zip.file('hello.txt', 'hello');
  const zipBytes = await zip.generateAsync({ type: 'uint8array' });
  await assert.rejects(
    () => extractAppPackage('fake.apk', zipBytes),
    /does not look like an Android app/
  );
  await assert.rejects(
    () => extractAppPackage('fake.ipa', zipBytes),
    /does not look like an iPhone app/
  );
});

test('extractAppPackage pulls summary, manifest, strings, and web assets from an APK', async () => {
  const zip = new JSZip();
  zip.file('AndroidManifest.xml', testManifest());
  zip.file(
    'classes.dex',
    Buffer.concat([
      Buffer.from([0, 1, 2, 0]),
      Buffer.from('https://api.example.com/v1'),
      Buffer.from([0, 0]),
    ])
  );
  zip.file('assets/index.html', '<html><body>hi</body></html>');
  zip.file('assets/.env', 'SECRET=should-not-be-included');
  zip.file('lib/arm64-v8a/libfoo.so', Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
  zip.file('META-INF/CERT.RSA', Buffer.from([1, 2, 3]));
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  const result = await extractAppPackage('testapp.apk', bytes);
  assert.equal(result.kind, 'apk');
  assert.equal(result.projectName, 'com.example.testapp');
  const paths = result.files.map((f) => f.path);
  assert.ok(paths.includes('apk/app-summary.md'));
  assert.ok(paths.includes('apk/AndroidManifest.xml'));
  assert.ok(paths.includes('apk/dex-strings.txt'));
  assert.ok(paths.includes('apk/assets/index.html'));
  assert.ok(!paths.some((p) => p.includes('.env')), 'secret files stay excluded');
  const strings = result.files.find((f) => f.path === 'apk/dex-strings.txt');
  assert.match(strings?.content ?? '', /https:\/\/api\.example\.com\/v1/);
  assert.match(result.note, /stays on your device/);
});

test('extractAppPackage pulls summary, plist, strings, and assets from an IPA', async () => {
  const zip = new JSZip();
  const base = 'Payload/TestApp.app/';
  zip.file(`${base}Info.plist`, Buffer.from(BPLIST_FIXTURE_BASE64, 'base64'));
  zip.file(
    `${base}TestApp`,
    Buffer.concat([
      Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0]),
      Buffer.from('https://api.example.com/ios'),
      Buffer.from([0, 0]),
    ])
  );
  zip.file(`${base}www/app.js`, 'console.log("hi");');
  zip.file(`${base}Frameworks/Alamofire.framework/Alamofire`, Buffer.from([1, 2, 3]));
  zip.file(
    `${base}embedded.mobileprovision`,
    Buffer.concat([
      Buffer.from([0x30, 0x82, 0x01, 0x00]),
      Buffer.from(
        '<?xml version="1.0"?><plist version="1.0"><dict>' +
          '<key>Entitlements</key><dict>' +
          '<key>get-task-allow</key><true/>' +
          '<key>application-identifier</key><string>TEAMID.com.example.testapp</string>' +
          '</dict>' +
          '<key>ExpirationDate</key><date>2027-01-01T00:00:00Z</date>' +
          '</dict></plist>'
      ),
      Buffer.from([0x00, 0xff]),
    ])
  );
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  const result = await extractAppPackage('testapp.ipa', bytes);
  assert.equal(result.kind, 'ipa');
  assert.equal(result.projectName, 'com.example.testapp');
  const paths = result.files.map((f) => f.path);
  assert.ok(paths.includes('ipa/app-summary.md'));
  assert.ok(paths.includes('ipa/Info.plist.txt'));
  assert.ok(paths.includes('ipa/binary-strings.txt'));
  assert.ok(paths.includes('ipa/TestApp.app/www/app.js'));
  const summary = result.files.find((f) => f.path === 'ipa/app-summary.md');
  assert.match(summary?.content ?? '', /provisioning profile allows debugging/);
  assert.match(summary?.content ?? '', /Alamofire\.framework/);
});
