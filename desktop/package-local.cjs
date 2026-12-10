const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const target = path.join(root, 'output/local-package');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

if (fs.existsSync(target)) {
  fs.renameSync(target, path.join(root, 'output', `local-package-backup-${Date.now()}`));
}
fs.mkdirSync(target, { recursive: true });

const files = [
  'appearance.cjs', 'appearance.css', 'appearance.html', 'automation.cjs', 'bridge.cjs',
  'fixture-popup.html', 'fixture.html', 'index.html', 'main.cjs', 'preferences.cjs',
  'preferences.css', 'preload.cjs', 'renderer.cjs', 'storage-setup.cjs',
  'storage-setup.html', 'storage.cjs', 'studios.cjs', 'style.css',
  'assets/automato.png', 'assets/capcut.ico', 'assets/clipscript.png',
  'assets/flow.png', 'assets/higgsfield.ico', 'assets/shopee.png', 'assets/symphony.ico',
  'assets/symphony.svg', 'assets/tiktok.ico', 'assets/tiktok-shop.png',
  'assets/tiktok-studio.png'
];

for (const name of files) {
  const destination = path.join(target, 'desktop', name);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(__dirname, name), destination);
}

// Copy built React + TypeScript shell if present.
const uiDist = path.join(__dirname, 'ui-dist');
if (fs.existsSync(uiDist)) {
  fs.cpSync(uiDist, path.join(target, 'desktop', 'ui-dist'), { recursive: true });
}

fs.writeFileSync(
  path.join(target, 'package.json'),
  JSON.stringify(
    {
      name: 'automato',
      version: pkg.version,
      description: pkg.description,
      main: 'desktop/main.cjs',
      author: 'AuTomato',
      license: 'MIT',
      private: true
    },
    null,
    2
  )
);

const lockPath = path.join(root, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.name = 'automato';
  lock.version = pkg.version;
  if (lock.packages && lock.packages['']) {
    lock.packages[''].name = 'automato';
    lock.packages[''].version = pkg.version;
  }
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
}
