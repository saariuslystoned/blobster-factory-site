import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { once } from 'node:events';

const PAGE = `<!doctype html><a href="/pipeline">Pipeline</a><a href="/submit">Submit</a><a href="/templates/blobster-smith">Smith</a><div data-content-source="emdash"></div>`;
const TEMPLATE = `<!doctype html><section data-good-for-dossier></section><button data-copy-starter="hello"></button>`;

function listen(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing port');
    return {
      url: `http://127.0.0.1:${address.port}`,
      close: () =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    };
  });
}

function runVerifier(origin: string): Promise<number> {
  const child = spawn(process.execPath, ['bin/verify-site.mjs', origin], { stdio: 'ignore' });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

test('verifier rejects a redirecting route and an HTML tarball response', async () => {
  const site = await listen((req, res) => {
    const path = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (path === '/pipeline') {
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }
    if (path === '/t/blobster-smith.tgz') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>missing archive</title>');
      return;
    }
    if (path === '/templates/blobster-smith') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(TEMPLATE);
      return;
    }
    if (path === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nSitemap: http://127.0.0.1/sitemap.xml\n');
      return;
    }
    if (path === '/_emdash/api/plugins/blobster-submissions/admin') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{"error":"unauthorized"}');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  try {
    assert.notEqual(await runVerifier(site.url), 0);
  } finally {
    await site.close();
  }
});

test('verifier accepts direct 200 pages and a gzip tarball', async () => {
  const site = await listen((req, res) => {
    const path = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (path === '/t/blobster-smith.tgz') {
      res.writeHead(200, { 'content-type': 'application/gzip' });
      res.end(Buffer.from([0x1f, 0x8b, 0x08, 0x00]));
      return;
    }
    if (path === '/templates/blobster-smith') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(TEMPLATE);
      return;
    }
    if (path === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nSitemap: http://127.0.0.1/sitemap.xml\n');
      return;
    }
    if (path === '/_emdash/api/plugins/blobster-submissions/admin') {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end('{"error":"forbidden"}');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  try {
    assert.equal(await runVerifier(site.url), 0);
  } finally {
    await site.close();
  }
});
