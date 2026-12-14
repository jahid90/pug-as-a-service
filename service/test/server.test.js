const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../src/server');

function sendRequest(port, { method, path, headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({ statusCode: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

describe('pug-as-a-service server', () => {
  let server;
  let port;

  before(() => new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve();
    });
  }));

  after(() => (server ? new Promise((res, rej) => server.close((e) => (e ? rej(e) : res()))) : undefined));

  it('GET /ping returns 200 OK', async () => {
    const res = await sendRequest(port, { method: 'GET', path: '/ping' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, 'OK');
  });

  it('POST / renders Pug template from JSON body', async () => {
    const payload = JSON.stringify({
      template: 'h1= title\np Hello #{name}',
      data: { title: 'Greetings', name: 'Pug' },
    });
    const res = await sendRequest(port, {
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      body: payload,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, '<h1>Greetings</h1><p>Hello Pug</p>');
  });

  it('POST / renders Pug template from application/x-www-form-urlencoded body', async () => {
    const payload = new URLSearchParams({ template: 'div Hello Form' }).toString();
    const res = await sendRequest(port, {
      method: 'POST',
      path: '/',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(payload),
      },
      body: payload,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, '<div>Hello Form</div>');
  });

  it('POST / returns 500 for invalid or non-string template', async () => {
    const payload = JSON.stringify({ template: 'h1(unclosed', data: {} });
    const res = await sendRequest(port, {
      method: 'POST',
      path: '/',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      body: payload,
    });
    assert.equal(res.statusCode, 500);
  });
});
