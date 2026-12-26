// Runs the real storage service against the real Apps Script code. Run npm ci in auth first, then node storage/test.mjs.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const require = createRequire(root + 'auth/package.json');
const {Miniflare, Response: Reply} = require('miniflare');
const {context, records, storageCalls} = require('../verify-sessions.cjs');
let asked = 0;
const mf = new Miniflare({modules: true, scriptPath: 'storage/worker.js', compatibilityDate: '2026-01-01',
  bindings: {SESSION_API: 'https://script.google.com/macros/s/test/exec'},
  durableObjects: {STORES: {className: 'Store', useSQLite: true}},
  outboundService: async request => { asked++; return Reply.json(context.doPost({postData: {contents: await request.text()}})); }});
const key = () => records.get('storage.key');
const send = (body, headers = {}, options = {}) => mf.dispatchFetch('https://storage.charlesmaus.com/', {method: 'POST',
  headers: {Authorization: 'Bearer ' + key(), ...headers}, body: typeof body === 'string' ? body : JSON.stringify(body), ...options});
const values = async body => { const reply = await send(body); assert.equal(reply.status, 200); return (await reply.json()).values; };
try {
  // Only the backend's own key works, and only from a server.
  assert.equal((await send({get: ['a.b']}, {Authorization: ''})).status, 403);
  assert.equal(asked, 0);
  assert.equal((await send({get: ['a.b']}, {Authorization: 'Bearer ' + '0'.repeat(64)})).status, 403);
  assert.equal(asked, 1);
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.deepEqual(await values({get: ['a.b']}), {});
  assert.equal(asked, 2);
  assert.equal((await send({}, {Origin: 'https://login.charlesmaus.com'})).status, 403);
  assert.equal((await send({}, {}, {method: 'GET', body: undefined})).status, 403);
  // Everything the backend's own tests did gets the same answers here.
  assert.ok(storageCalls.length > 15);
  for (const {payload, values: expected} of storageCalls) assert.deepEqual(await values(payload), expected);
  assert.equal(asked, 2);
  // Several changes happen together or not at all, and a read sees the write just before it.
  await values({set: {'app.one.a': '1', 'app.one.b': 'é', 'app.two.a': '3', 'other.a': '4'}});
  assert.deepEqual(await values({list: ['app.one.', 'app.two.']}), {'app.one.a': '1', 'app.one.b': 'é', 'app.two.a': '3'});
  assert.deepEqual(await values({removePrefix: ['app.one.'], set: {'app.one.c': '5'}, list: ['app.']}), {'app.one.c': '5', 'app.two.a': '3'});
  for (const bad of [{set: {'app.x': '9', 'bad key': '1'}}, {set: {'app.x': '9', 'app.y': 1}}, {set: {'app.x': '9'}, removePrefix: ['app']}, {set: {'app.x': 'x'.repeat(1000001)}}, {list: ['']}, 'junk'])
    assert.equal((await send(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.deepEqual(await values({get: ['app.x', 'other.a']}), {'other.a': '4'});
  // A key made with emailDigest_, as Google pads it.
  assert.deepEqual(await values({set: {'digest.a_-b=.1': '1'}, list: ['digest.a_-b=.']}), {'digest.a_-b=.1': '1'});
  assert.equal((await values({set: {'app.long': 'x'.repeat(1000000)}, get: ['app.long']}))['app.long'].length, 1000000);
  // Pictures in announcements are open to browsers. Nothing else is.
  const picture = 'aaaaaaaa-0000-4000-8000-000000000001', path = 'https://storage.charlesmaus.com/picture/';
  const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(1700000, 7)]).toString('base64');
  await values({set: {['announcements.picture.' + picture + '.0']: gif.slice(0, 1000000), ['announcements.picture.' + picture + '.1']: gif.slice(1000000, 2000000), ['announcements.picture.' + picture + '.2']: gif.slice(2000000)}});
  const shown = await mf.dispatchFetch(path + picture, {headers: {Origin: 'https://cal.charlesmaus.com'}});
  assert.equal(shown.headers.get('Content-Type'), 'image/gif');
  assert.equal(shown.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(Buffer.from(await shown.arrayBuffer()).toString('base64'), gif);
  await values({set: {['announcements.picture.' + picture + '.0']: btoa('<script>alert(1)</script>')}, removePrefix: ['announcements.picture.' + picture + '.']});
  for (const missing of [picture, 'aaaaaaaa-0000-4000-8000-000000000002', 'other.a', '../other.a', picture + '.0'])
    assert.ok([403, 404].includes((await mf.dispatchFetch(path + missing)).status), missing);
  // A new key takes over once the backend confirms it, and the old one stops working.
  const old = key();
  records.set('storage.key', 'ab'.repeat(32));
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.deepEqual(await values({get: ['other.a']}), {'other.a': '4'});
  assert.equal((await send({}, {Authorization: 'Bearer ' + old})).status, 403);
  console.log('Passed: the storage service trusts only the backend, saves all or nothing, and matches the backend tests.');
} finally { await mf.dispose(); }
