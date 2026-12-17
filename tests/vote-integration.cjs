const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bantay-votes-'));
const ledger = path.join(directory, 'ledger.json');
const port = 3198;
const base = `http://127.0.0.1:${port}`;
let server;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function start() {
  server = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server.ts', '--port', String(port)], {
    env: { ...process.env, NODE_ENV: 'production', SENTIMENT_LEDGER_PATH: ledger, VOTER_GATE_SECRET: 'isolated-test-signing-secret-at-least-32-bytes' }, stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch {} await delay(100); }
  throw new Error('Test server did not start');
}
async function stop() { if (!server || server.exitCode !== null) return; const exited = new Promise(resolve => server.once('exit', resolve)); server.kill(); await exited; }
async function grant(politicianId, voteType, device, cookie) {
  const headers = { 'content-type': 'application/json', 'x-voter-device': device, ...(cookie ? { cookie } : {}) };
  const challengeResponse = await fetch(base + '/api/sentiment/challenge', { method: 'POST', headers, body: JSON.stringify({ politicianId, voteType }) });
  assert.equal(challengeResponse.status, 200);
  cookie ||= challengeResponse.headers.get('set-cookie').split(';')[0];
  const challenge = await challengeResponse.json();
  const match = challenge.question.match(/(\d+) \+ (\d+)/);
  const response = await fetch(base + '/api/sentiment/verify-gate', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ challengeId: challenge.challengeId, answer: String(+match[1] + +match[2]), pledgeAccepted: true }) });
  assert.equal(response.status, 200);
  return { headers: { ...headers, cookie, 'x-voter-gate-token': (await response.json()).gateToken }, cookie };
}
async function vote(politicianId, voteType, auth) {
  return fetch(base + '/api/sentiment/vote', { method: 'POST', headers: auth.headers, body: JSON.stringify({ politicianId, voteType }) });
}
async function run() {
  await start();
  const politicianId = (await (await fetch(base + '/api/politicians?limit=1')).json()).politicians[0].id;
  const stream = await fetch(base + '/api/sentiment/stream');
  const reader = stream.body.getReader(); await reader.read();
  let first;
  for (const [i, choice] of ['corrupt', 'not_corrupt', 'undecided'].entries()) {
    const auth = await grant(politicianId, choice, `test-device-0000000000${i}`); if (!i) first = auth;
    const response = await vote(politicianId, choice, auth); assert.equal(response.status, 200);
    const result = await response.json(); assert.equal(result.sentiment.totalResponses, i + 1);
    const event = new TextDecoder().decode((await reader.read()).value);
    assert.match(event, /event: sentiment:updated/); assert(event.includes(`"totalGlobalVotes":${i + 1}`));
  }
  const duplicateAuth = await grant(politicianId, 'not_corrupt', 'test-device-00000000000', first.cookie);
  assert.equal((await vote(politicianId, 'not_corrupt', duplicateAuth)).status, 409);
  await reader.cancel();
  await stop(); await start();
  const snapshot = await (await fetch(base + '/api/sentiment/snapshot')).json();
  const counts = snapshot.sentiments[politicianId];
  assert.equal(snapshot.totalGlobalVotes, 3);
  assert.deepEqual([counts.corruptVotes, counts.notCorruptVotes, counts.undecidedVotes], [1, 1, 1]);
  assert.deepEqual([counts.concernedPercent, counts.supportivePercent, counts.undecidedPercent], [33, 33, 33]);
  const session = await (await fetch(base + '/api/sentiment/session', { headers: { cookie: first.cookie } })).json();
  assert.equal(session.voterVotes[politicianId].voteType, 'corrupt');
  await stop();
  const saved = JSON.parse(fs.readFileSync(ledger, 'utf8')); saved.totalGlobalVotes = 0; fs.writeFileSync(ledger, JSON.stringify(saved));
  await start();
  assert.equal((await fetch(base + '/api/sentiment/snapshot')).status, 503);
  assert.equal(JSON.parse(fs.readFileSync(ledger, 'utf8')).receipts.length, 3);
  console.log('Vote choices, live events, duplicate protection, restart and invalid-ledger handling passed.');
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await stop(); try { fs.unlinkSync(ledger); } catch {} try { fs.rmdirSync(directory); } catch {} });
