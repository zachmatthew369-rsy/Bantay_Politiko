import assert from 'node:assert/strict';
import fs from 'node:fs';
import { INITIAL_COUNTS_BY_ROLE, INITIAL_PHILIPPINE_POLITICIANS } from '../src/data/generatedPoliticians';

const snapshot = JSON.parse(fs.readFileSync('scraper/cache/politicians_live.json', 'utf8'));
assert.deepEqual(INITIAL_PHILIPPINE_POLITICIANS, snapshot.politicians, 'The bundled directory must match the server snapshot.');
assert.equal(new Set(snapshot.politicians.map((person: { id: string }) => person.id)).size, snapshot.politicians.length, 'Politician IDs must be unique.');
const counts: Record<string, number> = {};
for (const person of snapshot.politicians) counts[person.roleCategory] = (counts[person.roleCategory] ?? 0) + 1;
assert.deepEqual(INITIAL_COUNTS_BY_ROLE, counts, 'Role counts must match actual records.');
assert.equal(snapshot.totalCount, snapshot.politicians.length, 'Total count must match actual records.');
console.log(`Bundled and server snapshots match: ${snapshot.politicians.length} records.`);
