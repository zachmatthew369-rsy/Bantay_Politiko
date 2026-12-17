import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { governmentProjects } from '../src/data/transparency';

type Evidence = { id: string; name: string; size: number; type: string };
type Report = { id: string; projectId: string; status: string; description: string; createdAt: string; evidence: Evidence[]; verification?: { reviewer: string; note: string; verifiedAt: string } };
type ProjectMedia = { id: string; projectId: string; name: string; type: string; size: number; createdAt: string };
const statuses = new Set(['incomplete', 'not_started', 'pending', 'abandoned', 'completed']);
const maxFile = 5 * 1024 * 1024;
const directory = () => path.resolve(process.env.PROJECT_REPORTS_DIR || 'scraper/cache/project-reports');
const indexPath = () => path.join(directory(), 'reports.json');
const router = Router();
const attempts = new Map<string, { count: number; until: number }>();
router.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Open the tracker to continue.' });
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.until < now) attempts.delete(key);
  const key = `${req.ip}:${req.path.endsWith('/verify') ? 'verify' : 'report'}`;
  const entry = attempts.get(key) || { count: 0, until: now + 10 * 60_000 };
  entry.count++;
  attempts.set(key, entry);
  if (entry.count > 10) return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
  next();
});

function readReports(): Report[] {
  if (!fs.existsSync(indexPath())) return [];
  const data = JSON.parse(fs.readFileSync(indexPath(), 'utf8'));
  if (!Array.isArray(data)) throw new Error('Invalid project reports index');
  return data;
}
function saveReports(reports: Report[]) {
  fs.mkdirSync(directory(), { recursive: true });
  const temp = path.join(directory(), `${crypto.randomUUID()}.tmp`);
  try { fs.writeFileSync(temp, JSON.stringify(reports), { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, indexPath()); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function readMedia(): ProjectMedia[] {
  const file = path.join(directory(), 'media.json');
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data)) throw new Error('Invalid media index');
  return data;
}
function saveMedia(media: ProjectMedia[]) {
  fs.mkdirSync(directory(), { recursive: true });
  const temp = path.join(directory(), `${crypto.randomUUID()}.tmp`);
  try { fs.writeFileSync(temp, JSON.stringify(media), { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, path.join(directory(), 'media.json')); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function fileType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (data.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  if (data.toString('ascii', 4, 8) === 'ftyp') return 'video/mp4';
  if (data.subarray(0, 4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))) return 'video/webm';
  return null;
}
router.get('/media', (req, res) => {
  if (typeof req.query.projectId !== 'string' || !governmentProjects.some(p => p.id === req.query.projectId)) return res.status(400).json({ error: 'Select a valid project.' });
  try { res.set('Cache-Control', 'no-store').json({ media: readMedia().filter(item => item.projectId === req.query.projectId) }); }
  catch { res.status(503).json({ error: 'Project media is temporarily unavailable.' }); }
});
router.post('/media', (req, res) => {
  const { projectId, name, data } = req.body || {};
  if (!governmentProjects.some(p => p.id === projectId) || typeof name !== 'string' || typeof data !== 'string' || data.length > Math.ceil(maxFile / 3) * 4 + 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return res.status(400).json({ error: 'Select a project and a valid image or video.' });
  const contents = Buffer.from(data, 'base64');
  const type = fileType(contents);
  if (!type || !['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm'].includes(type) || !contents.length || contents.length > maxFile) return res.status(400).json({ error: 'Use a JPEG, PNG, WebP, MP4 or WebM file up to 5 MB.' });
  const item: ProjectMedia = { id: crypto.randomUUID(), projectId, name: name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 120) || 'Project media', type, size: contents.length, createdAt: new Date().toISOString() };
  const dest = path.join(directory(), item.id);
  let written = false;
  try {
    const media = readMedia();
    fs.mkdirSync(directory(), { recursive: true });
    fs.writeFileSync(dest, contents, { flag: 'wx', mode: 0o600 }); written = true;
    saveMedia([item, ...media]);
    res.status(201).json({ media: item });
  } catch { if (written) { try { fs.unlinkSync(dest); } catch {} } res.status(503).json({ error: 'Could not save the media. Please try again.' }); }
});
router.get('/media/:id', (req, res) => {
  try {
    const item = readMedia().find(entry => entry.id === req.params.id);
    if (!item) return res.sendStatus(404);
    res.set({ 'Content-Type': item.type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'public, max-age=3600' });
    res.sendFile(path.join(directory(), item.id));
  } catch { res.sendStatus(503); }
});
router.get('/', (_req, res) => {
  try { res.set('Cache-Control', 'no-store').json({ reports: readReports(), verificationAvailable: Boolean(process.env.OFFICIAL_VERIFICATION_KEY && process.env.OFFICIAL_VERIFICATION_KEY.length >= 32) }); }
  catch { res.status(503).json({ error: 'Reports are temporarily unavailable.' }); }
});
router.post('/', (req, res) => {
  const { projectId, status, description, evidence } = req.body || {};
  if (!governmentProjects.some(p => p.id === projectId) || !statuses.has(status) || typeof description !== 'string' || description.trim().length < 20 || description.trim().length > 2000 || !Array.isArray(evidence) || evidence.length > 3) return res.status(400).json({ error: 'Select a project and status, write 20–2,000 characters, and attach up to three files.' });
  const files: { meta: Evidence; data: Buffer }[] = [];
  for (const item of evidence) {
    if (typeof item.name !== 'string' || typeof item.data !== 'string' || item.data.length > Math.ceil(maxFile / 3) * 4 + 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(item.data)) return res.status(400).json({ error: 'Invalid evidence file.' });
    const data = Buffer.from(item.data, 'base64');
    const type = fileType(data);
    if (!type || data.length > maxFile || data.length === 0) return res.status(400).json({ error: 'Evidence must be a PNG, JPEG, WebP, PDF, MP4 or WebM file of at most 5 MB.' });
    files.push({ meta: { id: crypto.randomUUID(), name: item.name.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 120) || 'evidence', size: data.length, type }, data });
  }
  const written: string[] = [];
  try {
    const reports = readReports();
    fs.mkdirSync(directory(), { recursive: true });
    for (const file of files) { const dest = path.join(directory(), file.meta.id); fs.writeFileSync(dest, file.data, { flag: 'wx', mode: 0o600 }); written.push(dest); }
    const report: Report = { id: crypto.randomUUID(), projectId, status, description: description.trim(), createdAt: new Date().toISOString(), evidence: files.map(f => f.meta) };
    saveReports([report, ...reports]);
    res.status(201).json({ report });
  } catch { for (const file of written) { try { fs.unlinkSync(file); } catch {} } res.status(503).json({ error: 'Could not save the report. Please try again.' }); }
});
router.get('/evidence/:id', (req, res) => {
  try {
    const file = readReports().flatMap(r => r.evidence).find(f => f.id === req.params.id);
    if (!file) return res.sendStatus(404);
    const encodedName = encodeURIComponent(file.name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="evidence-${file.id}"; filename*=UTF-8''${encodedName}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    res.sendFile(path.join(directory(), file.id));
  } catch { res.sendStatus(503); }
});
router.post('/:id/verify', (req, res) => {
  const key = process.env.OFFICIAL_VERIFICATION_KEY || '';
  if (key.length < 32) return res.status(503).json({ error: 'Official verification is not configured.' });
  const supplied = typeof req.body?.key === 'string' ? req.body.key : '';
  const actualHash = crypto.createHash('sha256').update(supplied).digest();
  const expectedHash = crypto.createHash('sha256').update(key).digest();
  if (!crypto.timingSafeEqual(actualHash, expectedHash)) return res.status(403).json({ error: 'Invalid verification key.' });
  const { reviewer, note } = req.body || {};
  if (typeof reviewer !== 'string' || reviewer.trim().length < 2 || reviewer.trim().length > 100 || typeof note !== 'string' || note.trim().length < 10 || note.trim().length > 1000) return res.status(400).json({ error: 'Enter your name or office and a verification note of 10–1,000 characters.' });
  try {
    const reports = readReports();
    const report = reports.find(r => r.id === req.params.id);
    if (!report) return res.sendStatus(404);
    if (report.verification) return res.status(409).json({ error: 'This report has already been verified.' });
    report.verification = { reviewer: reviewer.trim(), note: note.trim(), verifiedAt: new Date().toISOString() };
    saveReports(reports);
    res.json({ report });
  } catch { res.status(503).json({ error: 'Could not save verification.' }); }
});
export default router;
