// Builds the Microsoft Store package:
//   node scripts/build-store.mjs          the real one, using store.json
//   node scripts/build-store.mjs --test   a trial one with a stand-in publisher, to install and test
// store.json is not part of the project. It holds what Partner Center shows under Product identity:
//   { "identityName": "...", "publisher": "CN=...", "publisherDisplayName": "..." }
// The package is not signed here: Microsoft signs it when it enters the Store.
import fs from 'node:fs';
import { createRequire } from 'node:module';

const { build, Platform, Arch } = createRequire(import.meta.url)('electron-builder');
const test = process.argv.includes('--test');
const file = new URL('../store.json', import.meta.url);
if (!test && !fs.existsSync(file)) { console.error('store.json is missing. See the top of scripts/build-store.mjs.'); process.exit(1); }
const identity = test ? { identityName: 'MorphTest.MorphKit', publisher: 'CN=MorphKit Test', publisherDisplayName: 'MorphKit Test' } : JSON.parse(fs.readFileSync(file, 'utf8'));
for (const key of ['identityName', 'publisher', 'publisherDisplayName']) if (!identity[key]) { console.error(`store.json has no ${key}.`); process.exit(1); }

const made = await build({
  targets: Platform.WINDOWS.createTarget('appx', Arch.x64),
  publish: 'never',
  config: {
    toolsets: { winCodeSign: '1.1.0' },
    appx: {
      identityName: identity.identityName, publisher: identity.publisher, publisherDisplayName: identity.publisherDisplayName,
      applicationId: 'MorphKit', displayName: 'MorphKit', backgroundColor: 'transparent', languages: ['en-US'],
      minVersion: '10.0.17763.0', maxVersionTested: '10.0.26100.0',
      artifactName: `MorphKit-\${version}-Store${test ? '-Test' : ''}.\${ext}`,
    },
  },
});
console.log(made.join('\n'));
