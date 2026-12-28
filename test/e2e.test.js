const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT_DIR = path.join(__dirname, '..');
const SERVICE_DIR = path.join(ROOT_DIR, 'service');
const SAMPLE_APP_DIR = path.join(ROOT_DIR, 'sample-app');
const HELLO_TEMPLATE = fs.readFileSync(
  path.join(SAMPLE_APP_DIR, 'src', 'views', 'hello.pug'),
  'utf8',
);

function spawnServer(scriptPath, cwd, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [scriptPath], {
      cwd,
      env: { ...process.env, PORT: '0', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      proc.stdout.off('data', onStdout);
      proc.stderr.off('data', onStderr);
      proc.off('exit', onExit);
      proc.off('error', onError);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill('SIGKILL');
      }
      reject(err);
    };

    const stop = () => new Promise((done) => {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        done();
        return;
      }
      const killTimer = setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) {
          proc.kill('SIGKILL');
        }
      }, 5000);
      killTimer.unref();
      proc.once('exit', () => {
        clearTimeout(killTimer);
        done();
      });
      proc.kill('SIGTERM');
    });

    const onStdout = (chunk) => {
      stdout += chunk.toString('utf8');
      const match = /port:\s*(\d+)/i.exec(stdout);
      if (match && !settled) {
        settled = true;
        cleanup();
        resolve({ proc, port: Number(match[1]), stop });
      }
    };

    const onStderr = (chunk) => {
      stderr += chunk.toString('utf8');
    };

    const onExit = (code, signal) => {
      fail(new Error(`Server ${scriptPath} exited early (code=${code}, signal=${signal}): ${stderr || stdout}`));
    };

    const onError = (err) => {
      fail(err);
    };

    const timer = setTimeout(() => {
      fail(new Error(`Timed out waiting for ${scriptPath} to listen. stdout=${stdout} stderr=${stderr}`));
    }, 10000);
    timer.unref();

    proc.stdout.on('data', onStdout);
    proc.stderr.on('data', onStderr);
    proc.once('exit', onExit);
    proc.once('error', onError);
  });
}

function sendRequest(port, { method = 'GET', path: reqPath, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const reqHeaders = { Connection: 'close', ...headers };
    if (body !== null && reqHeaders['Content-Length'] === undefined) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers: reqHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function listenLoopback(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close: () => new Promise((done, fail) => server.close((err) => (err ? fail(err) : done()))),
      });
    });
  });
}

describe('E2E: real pug-service and sample-app', () => {
  let pugService;
  let sampleApp;

  before(async () => {
    pugService = await spawnServer(path.join(SERVICE_DIR, 'src', 'server.js'), SERVICE_DIR);
    sampleApp = await spawnServer(path.join(SAMPLE_APP_DIR, 'src', 'server.js'), SAMPLE_APP_DIR, {
      PUG_SERVICE_URL: `http://127.0.0.1:${pugService.port}/`,
    });
  });

  after(async () => {
    if (sampleApp) await sampleApp.stop();
    if (pugService) await pugService.stop();
  });

  it('GET /ping on pug-service returns 200 OK', async () => {
    const res = await sendRequest(pugService.port, { path: '/ping' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, 'OK');
  });

  it('POST / on pug-service renders JSON payload and escapes HTML', async () => {
    const payload = JSON.stringify({
      template: 'h1= title\np Hello #{name}',
      data: { title: 'A < B', name: 'Pug & Friends' },
    });
    const res = await sendRequest(pugService.port, {
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, '<h1>A &lt; B</h1><p>Hello Pug &amp; Friends</p>');
  });

  it('POST / on pug-service renders application/x-www-form-urlencoded payload', async () => {
    const payload = new URLSearchParams({ template: 'section\n  span Form OK' }).toString();
    const res = await sendRequest(pugService.port, {
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: payload,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, '<section><span>Form OK</span></section>');
  });

  it('GET /hello on sample-app renders hello.pug via real pug-service', async () => {
    const res = await sendRequest(sampleApp.port, { path: '/hello' });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /<title>Pug Service<\/title>/);
    assert.match(res.body, /<h1>The PUG!<\/h1>/);
    assert.match(res.body, /<div>Welcome to Pug-as-a-Service<\/div>/);
    assert.match(res.body, /<div>All hail SaaS!<\/div>/);
  });

  it('handles errors and 404s on pug-service and sample-app, then recovers', async () => {
    const badTemplate = await sendRequest(pugService.port, {
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template: 'h1(unclosed', data: {} }),
    });
    assert.equal(badTemplate.statusCode, 500);

    const emptyBody = await sendRequest(pugService.port, {
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(emptyBody.statusCode, 500);

    assert.equal((await sendRequest(pugService.port, { path: '/missing' })).statusCode, 404);
    assert.equal((await sendRequest(sampleApp.port, { path: '/missing' })).statusCode, 404);
    assert.equal((await sendRequest(pugService.port, { path: '/ping' })).statusCode, 200);
    assert.equal((await sendRequest(sampleApp.port, { path: '/hello' })).statusCode, 200);
  });
});

describe('E2E: sample-app upstream failure paths', () => {
  it('returns 500 when upstream returns HTTP 500 and forwards hello.pug payload', async () => {
    const captured = [];
    const fake = await listenLoopback((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        captured.push({
          method: req.method,
          url: req.url,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
        res.statusCode = 500;
        res.end('upstream error');
      });
    });
    const app = await spawnServer(path.join(SAMPLE_APP_DIR, 'src', 'server.js'), SAMPLE_APP_DIR, {
      PUG_SERVICE_URL: `http://127.0.0.1:${fake.port}/`,
    });
    try {
      const res = await sendRequest(app.port, { path: '/hello' });
      assert.equal(res.statusCode, 500);
      assert.equal(captured.length, 1);
      assert.equal(captured[0].method, 'POST');
      assert.equal(captured[0].url, '/');
      assert.equal(captured[0].body.template, HELLO_TEMPLATE);
      assert.deepEqual(captured[0].body.data, {
        welcomeMessage: 'Welcome to Pug-as-a-Service',
        hail: 'SaaS',
      });
    } finally {
      await app.stop();
      await fake.close();
    }
  });

  it('returns 500 when upstream drops the connection or is unreachable', async () => {
    const dropper = await listenLoopback((req) => {
      req.socket.destroy();
    });
    const appDrop = await spawnServer(path.join(SAMPLE_APP_DIR, 'src', 'server.js'), SAMPLE_APP_DIR, {
      PUG_SERVICE_URL: `http://127.0.0.1:${dropper.port}/`,
    });
    try {
      assert.equal((await sendRequest(appDrop.port, { path: '/hello' })).statusCode, 500);
    } finally {
      await appDrop.stop();
      await dropper.close();
    }

    const dead = await listenLoopback((_req, res) => res.end());
    const deadPort = dead.port;
    await dead.close();

    const appDead = await spawnServer(path.join(SAMPLE_APP_DIR, 'src', 'server.js'), SAMPLE_APP_DIR, {
      PUG_SERVICE_URL: `http://127.0.0.1:${deadPort}/`,
    });
    try {
      assert.equal((await sendRequest(appDead.port, { path: '/hello' })).statusCode, 500);
    } finally {
      await appDead.stop();
    }
  });
});
