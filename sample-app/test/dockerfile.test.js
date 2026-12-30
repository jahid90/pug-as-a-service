const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appDir = path.join(__dirname, '..');
const dockerfile = fs.readFileSync(path.join(appDir, 'Dockerfile'), 'utf8');
const dockerignore = fs.readFileSync(path.join(appDir, '.dockerignore'), 'utf8');
const ciWorkflow = fs.readFileSync(path.join(appDir, '..', '.github', 'workflows', 'ci.yml'), 'utf8');

describe('sample-app Dockerfile', () => {
  it('uses multi-stage fully-qualified Node LTS alpine image matching CI', () => {
    const ciMatch = ciWorkflow.match(/^\s*node-version:\s*['"]?(\d+)['"]?/m);
    assert.ok(ciMatch, 'Expected node-version in .github/workflows/ci.yml');
    const ciMajor = ciMatch[1];

    const fromLines = dockerfile
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^FROM\s+/i.test(line));

    assert.ok(fromLines.length >= 2, `Expected multi-stage build (>=2 FROM), found ${fromLines.length}`);
    for (const line of fromLines) {
      assert.match(
        line,
        new RegExp(`^FROM\\s+docker\\.io/library/node:${ciMajor}-alpine(\\s+AS\\s+\\S+)?$`, 'i'),
        `Unexpected FROM directive: ${line}`,
      );
    }
  });

  it('installs production dependencies with frozen lockfile and runs as non-root node user', () => {
    assert.match(dockerfile, /yarn install --frozen-lockfile --production/);

    const lines = dockerfile.split(/\r?\n/).map((line) => line.trim());
    const lastFromIndex = lines.reduce(
      (last, line, idx) => (/^FROM\s+/i.test(line) ? idx : last),
      -1,
    );
    assert.ok(lastFromIndex >= 0, 'Expected a FROM directive');
    const finalStage = lines.slice(lastFromIndex + 1).join('\n');

    assert.match(finalStage, /^ENV NODE_ENV=production$/m);
    assert.match(finalStage, /^EXPOSE 3000$/m);
    assert.match(finalStage, /^CMD \["node", "src\/server\.js"\]$/m);

    const userLines = lines
      .slice(lastFromIndex + 1)
      .filter((line) => /^USER\s+/i.test(line));

    assert.ok(userLines.length >= 1, 'Expected a USER directive in the final stage');
    assert.equal(userLines[userLines.length - 1], 'USER node');
    for (const line of userLines) {
      assert.doesNotMatch(line, /^USER\s+(root|0)(\s|:|$)/i, `Unexpected privileged USER directive: ${line}`);
    }
  });

  it('has .dockerignore excluding node_modules and test directories', () => {
    const entries = dockerignore
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));

    assert.ok(entries.includes('node_modules/'), 'Expected node_modules/ in .dockerignore');
    assert.ok(entries.includes('test/'), 'Expected test/ in .dockerignore');
  });
});
