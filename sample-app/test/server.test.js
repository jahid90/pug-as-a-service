const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const app = require('../src/server');

function getRequest(port, reqPath) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port, path: reqPath }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

describe('sample-app server', () => {
  let appServer;
  let appPort;
  let stubServer;
  let stubPort;
  let originalPugServiceUrl;
  let capturedRequests = [];
  let stubResponse = { statusCode: 200, body: '<html><body>ok</body></html>' };

  before(async () => {
    originalPugServiceUrl = process.env.PUG_SERVICE_URL;
    stubServer = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        capturedRequests.push({ method: req.method, url: req.url, body: rawBody ? JSON.parse(rawBody) : null });
        res.statusCode = stubResponse.statusCode;
        res.setHeader('Content-Type', 'text/html');
        res.end(stubResponse.body);
      });
    });

    await new Promise((resolve) => {
      stubServer.listen(0, '127.0.0.1', () => { stubPort = stubServer.address().port; resolve(); });
    });
    await new Promise((resolve) => {
      appServer = app.listen(0, '127.0.0.1', () => { appPort = appServer.address().port; resolve(); });
    });
  });

  afterEach(() => {
    capturedRequests = [];
    stubResponse = { statusCode: 200, body: '<html><body>ok</body></html>' };
    if (originalPugServiceUrl === undefined) delete process.env.PUG_SERVICE_URL;
    else process.env.PUG_SERVICE_URL = originalPugServiceUrl;
  });

  after(async () => {
    for (const srv of [appServer, stubServer]) {
      if (srv) await new Promise((res, rej) => srv.close((e) => (e ? rej(e) : res())));
    }
  });

  it('GET /hello forwards hello.pug and data to pug-service and returns rendered HTML', async () => {
    process.env.PUG_SERVICE_URL = `http://127.0.0.1:${stubPort}/`;
    const renderedHtml = '<html><body><h1>The PUG!</h1><div>Welcome to Pug-as-a-Service</div></body></html>';
    stubResponse = { statusCode: 200, body: renderedHtml };

    const res = await getRequest(appPort, '/hello');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, renderedHtml);

    assert.equal(capturedRequests.length, 1);
    const expectedTemplate = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'hello.pug'), 'utf8');
    assert.equal(capturedRequests[0].method, 'POST');
    assert.equal(capturedRequests[0].body.template, expectedTemplate);
    assert.deepEqual(capturedRequests[0].body.data, { welcomeMessage: 'Welcome to Pug-as-a-Service', hail: 'SaaS' });
  });

  it('GET /hello returns 500 when upstream pug-service fails', async () => {
    process.env.PUG_SERVICE_URL = `http://127.0.0.1:${stubPort}/`;
    stubResponse = { statusCode: 500, body: 'Internal Server Error' };

    const res = await getRequest(appPort, '/hello');
    assert.equal(res.statusCode, 500);
    assert.equal(capturedRequests.length, 1);
  });
});
