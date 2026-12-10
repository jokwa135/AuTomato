const fs = require('node:fs');
const path = require('node:path');
const base = require('./builder.cjs');
const mac = process.argv.includes('--mac');

const rustTarget = process.env.CARGO_TARGET_DIR || path.resolve(__dirname, '../rust-cli/target');
const rustExe = path.join(rustTarget, 'release', process.platform === 'win32' ? 'automato.exe' : 'automato');
const localRustBin = path.resolve(__dirname, '../rust-cli/bin', process.platform === 'win32' ? 'automato.exe' : 'automato');
const rustBinSource = fs.existsSync(localRustBin) ? localRustBin : rustExe;

const extraResources = [
  ...(fs.existsSync(rustBinSource)
    ? [{ from: path.dirname(rustBinSource), to: 'bin', filter: [path.basename(rustBinSource)] }]
    : []),
  { from: path.resolve(__dirname, '../LICENSE'), to: 'LICENSE' },
  { from: path.resolve(__dirname, '../THIRD_PARTY_NOTICES.md'), to: 'THIRD_PARTY_NOTICES.md' },
  { from: path.resolve(__dirname, '../licenses'), to: 'licenses', filter: ['Electron.txt', 'NSIS.txt', 'electron-builder.txt'] }
];

module.exports = {
  ...base,
  directories: { ...base.directories, output: path.resolve(__dirname, '../dist/installers/build') },
  electronDist: mac ? undefined : base.electronDist,
  extraResources,
  win: { target: 'dir', icon: path.resolve(__dirname, 'assets/installer-icons/icon.ico'), signAndEditExecutable: false },
  mac: {
    target: 'zip',
    identity: null,
    hardenedRuntime: false,
    notarize: false,
    category: 'public.app-category.video',
    icon: path.resolve(__dirname, 'assets/installer-icons/icon.icns'),
    artifactName: 'AuTomato-${version}-mac-${arch}.zip'
  }
};
