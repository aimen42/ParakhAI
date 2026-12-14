import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults, reviewEndpoint} from '../lib/settings.js';
import {readFile} from 'node:fs/promises';

test('The extension has one fixed HTTPS review endpoint and no credentials', () => {
  const url = new URL(reviewEndpoint);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.pathname, '/api/analyze');
  assert.equal(url.username + url.password + url.search + url.hash, '');
  assert.deepEqual(Object.keys(defaults).sort(), ['autoSend','localOnly']);
});

test('MV3 loads only on supported hosts with no optional permissions', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url)));
  const hosts = ['https://chatgpt.com/*', 'https://claude.ai/*', 'https://gemini.google.com/*'];
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['storage', 'sidePanel', 'activeTab']);
  assert.deepEqual(manifest.host_permissions, hosts);
  assert.deepEqual(manifest.content_scripts.flatMap(script => script.matches), hosts);
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.equal(manifest.optional_permissions, undefined);
  assert.equal(defaults.autoSend, false);
});
