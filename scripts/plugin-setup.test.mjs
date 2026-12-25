// Runs plugin-setup.sh against throwaway plugin roots with a stub `npm`, so
// nothing here touches the network or a real plugin installation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./plugin-setup.sh', import.meta.url));

// `npm ci` creates node_modules with a stub tsc; every call is logged.
const NPM = `#!/bin/sh
echo "$*" >> "$NPM_LOG"
[ -z "\${NPM_FAIL:-}" ] || { mkdir -p node_modules/partial; echo "stub npm failure" >&2; exit 1; }
[ "$1" = prune ] && exit 0
sleep "\${NPM_SLEEP:-0}"
mkdir -p node_modules/.bin node_modules/dep
printf '#!/bin/sh\\nmkdir -p dist && cp src/cli.ts dist/cli.js\\n' > node_modules/.bin/tsc
chmod +x node_modules/.bin/tsc
`;

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'plugin-setup-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'plugin root');
  const bin = join(base, 'bin');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(root, 'package.json'), '{"version":"1"}\n');
  writeFileSync(join(root, 'package-lock.json'), '{}\n');
  writeFileSync(join(root, 'tsconfig.json'), '{}\n');
  writeFileSync(join(root, 'src/cli.ts'), 'one');
  writeFileSync(join(bin, 'npm'), NPM);
  chmodSync(join(bin, 'npm'), 0o755);
  const log = join(base, 'npm.log');
  const env = (extra = {}) => ({
    ...process.env, PATH: `${bin}:${process.env.PATH}`, NPM_LOG: log, ...extra,
  });
  return {
    root,
    path: (p) => join(root, p),
    run: (extra) =>
      spawnSync('sh', [SCRIPT, root], { env: env(extra), encoding: 'utf8' }),
    start: (extra) => {
      const child = spawn('sh', [SCRIPT, root], { env: env(extra), stdio: 'ignore' });
      return { child, done: new Promise((r) => child.on('exit', r)) };
    },
    installs: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('ci')).length
        : 0,
    leftovers: () => readdirSync(root).filter((f) => f.startsWith('.plugin-setup')),
  };
}

function assertReady(f, cli = 'one') {
  assert.equal(readFileSync(f.path('dist/cli.js'), 'utf8'), cli);
  assert.ok(existsSync(f.path('node_modules/dep')));
  assert.deepEqual(f.leftovers(), []);
}

test('plugin-setup: first run sets up silently, second run does nothing', (t) => {
  const f = fixture(t);
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout + r.stderr, '');
  assertReady(f);
  assert.equal(f.run().status, 0);
  assert.equal(f.installs(), 1);
});

test('plugin-setup: sessions starting together install once', async (t) => {
  const f = fixture(t);
  const runs = Array.from({ length: 5 }, () => f.start({ NPM_SLEEP: '0.5' }));
  assert.deepEqual(await Promise.all(runs.map((r) => r.done)), [0, 0, 0, 0, 0]);
  assertReady(f);
  assert.equal(f.installs(), 1);
});

test('plugin-setup: a failed install is reported and retried', (t) => {
  const f = fixture(t);
  const r = f.run({ NPM_FAIL: '1' });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /plugin setup failed: npm ci[\s\S]*stub npm failure/);
  assert.ok(!existsSync(f.path('node_modules')));
  assert.deepEqual(f.leftovers(), []);
  assert.equal(f.run().status, 0);
  assertReady(f);
});

test('plugin-setup: the lock and staging of a killed run are taken over', async (t) => {
  const f = fixture(t);
  const { child, done } = f.start({ NPM_SLEEP: '1' });
  while (f.leftovers().length < 2) await new Promise((r) => setTimeout(r, 10));
  child.kill('SIGKILL');
  await done;
  assert.equal(f.leftovers().length, 2);
  const both = [f.start(), f.start()];
  assert.deepEqual(await Promise.all(both.map((r) => r.done)), [0, 0]);
  assertReady(f);
});

test('plugin-setup: a changed package.json rebuilds; failure keeps the old build', (t) => {
  const f = fixture(t);
  f.run();
  writeFileSync(f.path('package.json'), '{"version":"2"}\n');
  writeFileSync(f.path('src/cli.ts'), 'two');
  assert.equal(f.run({ NPM_FAIL: '1' }).status, 1);
  assertReady(f, 'one');
  assert.equal(f.run().status, 0);
  assertReady(f, 'two');
  assert.equal(f.run().status, 0);
  assert.equal(f.installs(), 3);
});

test('plugin-setup: a dangling node_modules symlink is replaced', (t) => {
  const f = fixture(t);
  symlinkSync(join(f.root, 'gone'), f.path('node_modules'));
  assert.equal(f.run().status, 0);
  assertReady(f);
});

test("plugin-setup: a developer's node_modules and dist are left alone", (t) => {
  const f = fixture(t);
  mkdirSync(f.path('node_modules/mine'), { recursive: true });
  assert.equal(f.run().status, 0);
  assert.ok(existsSync(f.path('node_modules/mine')), 'kept while building dist');
  rmSync(f.path('dist'), { recursive: true });
  mkdirSync(f.path('dist'));
  writeFileSync(f.path('dist/cli.js'), 'dev build');
  writeFileSync(f.path('package.json'), '{"version":"3"}\n');
  assert.equal(f.run().status, 0);
  assert.equal(readFileSync(f.path('dist/cli.js'), 'utf8'), 'dev build');
  assert.equal(f.installs(), 1);
});

test('plugin-setup: waiting for a live owner times out with a message', (t) => {
  const f = fixture(t);
  symlinkSync(String(process.pid), f.path('.plugin-setup.lock'));
  const r = f.run({ PLUGIN_SETUP_WAIT_SECONDS: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /timed out waiting for another session/);
  assert.deepEqual(f.leftovers(), ['.plugin-setup.lock']);
});
