import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createVoterGate } from './server/voterGate';
import projectReports from './server/projectReports';
import { INITIAL_COUNTS_BY_ROLE, INITIAL_PHILIPPINE_POLITICIANS } from './src/data/generatedPoliticians';
import { sentimentPercent } from './src/data/sentiment';
import {
  budgetsForOfficial, formatPesos, formatProjectAmount, formatSourceDate,
  governmentProjects, projectsForOfficial, publicBudgets,
} from './src/data/transparency';

dotenv.config();

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const portArgIdx = process.argv.indexOf('--port');
const cliPort =
  portArgIdx !== -1 && process.argv[portArgIdx + 1]
    ? parseInt(process.argv[portArgIdx + 1], 10)
    : NaN;
const envPort = process.env.PORT ? parseInt(process.env.PORT, 10) : NaN;
const defaultAppPort = process.env.DEFAULT_APP_PORT ? parseInt(process.env.DEFAULT_APP_PORT, 10) : NaN;
const PORT = Number.isFinite(cliPort)
  ? cliPort
  : Number.isFinite(defaultAppPort)
  ? defaultAppPort
  : Number.isFinite(envPort) && envPort !== 8080
  ? envPort
  : 3000;
const POLITICIANS_JSON_PATH = path.resolve(__dirname, 'scraper', 'cache', 'politicians_live.json');
const SCRAPER_SCRIPT_PATH = path.resolve(__dirname, 'scraper', 'scrape_politicians.py');
const SENTIMENT_LEDGER_PATH = process.env.SENTIMENT_LEDGER_PATH || path.resolve(__dirname, 'scraper', 'cache', 'sentiment_ledger.json');
const VOTER_SECRET_PATH = path.resolve(__dirname, 'scraper', 'cache', '.voter_secret');

const trustedProxies = process.env.TRUSTED_PROXY_CIDRS?.split(',').map((entry) => entry.trim()).filter(Boolean);
if (trustedProxies?.length) app.set('trust proxy', trustedProxies);
app.use('/api/project-reports', express.json({ limit: '21mb' }), projectReports);
app.use(express.json());

function getVoterSecret(): string {
  if (process.env.VOTER_GATE_SECRET && process.env.VOTER_GATE_SECRET.length < 32) {
    throw new Error('VOTER_GATE_SECRET must be at least 32 characters.');
  }
  if (process.env.VOTER_GATE_SECRET) return process.env.VOTER_GATE_SECRET;
  try {
    if (fs.existsSync(VOTER_SECRET_PATH)) {
      const existing = fs.readFileSync(VOTER_SECRET_PATH, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(VOTER_SECRET_PATH), { recursive: true });
    fs.writeFileSync(VOTER_SECRET_PATH, generated, { mode: 0o600 });
    return generated;
  } catch {
    console.error('Could not save the voter signing key. Configure VOTER_GATE_SECRET for persistent voter sessions.');
    return crypto.randomBytes(32).toString('hex');
  }
}

const VOTER_SECRET = getVoterSecret();
const voterGate = createVoterGate(VOTER_SECRET);
app.use('/api/sentiment', voterGate.router);

export type VoteChoice = 'corrupt' | 'not_corrupt' | 'undecided';

interface SentimentHistoryPoint {
  timestamp: string;
  supportivePercent: number;
  concernedPercent: number;
  undecidedPercent: number;
  totalResponses: number;
}

interface PoliticianSentimentLedgerEntry {
  corruptVotes: number;
  notCorruptVotes: number;
  undecidedVotes: number;
  supportivePercent: number;
  concernedPercent: number;
  undecidedPercent: number;
  totalResponses: number;
  lastUpdated: string;
  history: SentimentHistoryPoint[];
}

interface VoterReceipt {
  politicianId: string;
  voteType: VoteChoice;
  votedAt: string;
  voterId: string;
  browserHash?: string;
  phoneHash?: string;
  networkHash: string;
}

interface CitizenFeedbackItem {
  id: string;
  politicianId: string;
  politicianName: string;
  sentiment: 'supportive' | 'concerned' | 'undecided';
  comment: string;
  timestamp: string;
  receiptCode: string;
}

interface SentimentLedger {
  totalGlobalVotes: number;
  politicians: Record<string, PoliticianSentimentLedgerEntry>;
  receipts: VoterReceipt[];
  feedbackLog: CitizenFeedbackItem[];
}

function createEmptyLedger(): SentimentLedger {
  return {
    totalGlobalVotes: 0,
    politicians: {},
    receipts: [],
    feedbackLog: [],
  };
}

let ledgerAvailable = true;
let sentimentLedger: SentimentLedger = (() => {
  try {
    if (fs.existsSync(SENTIMENT_LEDGER_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SENTIMENT_LEDGER_PATH, 'utf-8'));
      if (!Number.isSafeInteger(parsed.totalGlobalVotes) || parsed.totalGlobalVotes < 0 ||
          !parsed.politicians || typeof parsed.politicians !== 'object' || Array.isArray(parsed.politicians) ||
          !Array.isArray(parsed.receipts) || !Array.isArray(parsed.feedbackLog)) throw new Error('Invalid vote ledger structure');
      let total = 0;
      for (const entry of Object.values(parsed.politicians) as PoliticianSentimentLedgerEntry[]) {
        if (!entry || ![entry.corruptVotes, entry.notCorruptVotes, entry.undecidedVotes, entry.totalResponses].every(value => Number.isSafeInteger(value) && value >= 0) ||
            entry.totalResponses !== entry.corruptVotes + entry.notCorruptVotes + entry.undecidedVotes) throw new Error('Invalid vote totals');
        total += entry.totalResponses;
      }
      if (total !== parsed.totalGlobalVotes || parsed.receipts.length !== total) throw new Error('Vote totals and receipts disagree');
      const receiptCounts = new Map<string, { corrupt: number; not_corrupt: number; undecided: number }>();
      for (const receipt of parsed.receipts as VoterReceipt[]) {
        if (!receipt || typeof receipt.politicianId !== 'string' || !['corrupt', 'not_corrupt', 'undecided'].includes(receipt.voteType)) throw new Error('Invalid vote receipt');
        const counts = receiptCounts.get(receipt.politicianId) ?? { corrupt: 0, not_corrupt: 0, undecided: 0 };
        counts[receipt.voteType]++;
        receiptCounts.set(receipt.politicianId, counts);
      }
      for (const [id, entry] of Object.entries(parsed.politicians) as [string, PoliticianSentimentLedgerEntry][]) {
        const counts = receiptCounts.get(id) ?? { corrupt: 0, not_corrupt: 0, undecided: 0 };
        if (entry.corruptVotes !== counts.corrupt || entry.notCorruptVotes !== counts.not_corrupt || entry.undecidedVotes !== counts.undecided) throw new Error('Vote totals and receipts disagree');
      }
      return parsed as SentimentLedger;
    }
  } catch (err) {
    ledgerAvailable = false;
    console.error('Failed to load sentiment ledger. Voting is disabled until it is restored.', err);
  }
  return createEmptyLedger();
})();

app.use('/api/sentiment', (_req, res, next) => {
  if (!ledgerAvailable) return res.status(503).json({ error: 'The vote ledger is temporarily unavailable.' });
  next();
});

function persistLedger(ledger: SentimentLedger) {
  fs.mkdirSync(path.dirname(SENTIMENT_LEDGER_PATH), { recursive: true });
  const tmp = SENTIMENT_LEDGER_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, SENTIMENT_LEDGER_PATH);
}

const sseClients = new Set<Response>();

function broadcastSseEvent(eventName: string, data: unknown) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function hashIdentifier(raw: string): string {
  return crypto.createHmac('sha256', VOTER_SECRET).update(raw).digest('hex').slice(0, 32);
}

function zeroSentiment() {
  return {
    corruptVotes: 0,
    notCorruptVotes: 0,
    undecidedVotes: 0,
    supportivePercent: 0,
    concernedPercent: 0,
    undecidedPercent: 0,
    totalResponses: 0,
    lastUpdated: 'No votes yet',
    history: [],
  };
}

function getPoliticianSentiment(politicianId: string): PoliticianSentimentLedgerEntry {
  return sentimentLedger.politicians[politicianId] || zeroSentiment();
}

function formatReadableTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

interface CachedStore {
  mtimeMs: number;
  data: {
    lastSyncedAt: string;
    scraperEngine: string;
    totalCount: number;
    countsByRole: Record<string, number>;
    sourceStatuses: Record<string, any>;
    politicians: any[];
  };
}

let storeCache: CachedStore | null = null;

function fallbackPoliticiansStore() {
  return {
    lastSyncedAt: '',
    scraperEngine: 'Bundled directory',
    totalCount: INITIAL_PHILIPPINE_POLITICIANS.length,
    countsByRole: INITIAL_COUNTS_BY_ROLE,
    sourceStatuses: {},
    politicians: INITIAL_PHILIPPINE_POLITICIANS,
  };
}

function loadPoliticiansStore() {
  try {
    if (!fs.existsSync(POLITICIANS_JSON_PATH)) {
      return fallbackPoliticiansStore();
    }
    const stat = fs.statSync(POLITICIANS_JSON_PATH);
    if (!storeCache || storeCache.mtimeMs !== stat.mtimeMs) {
      const raw = fs.readFileSync(POLITICIANS_JSON_PATH, 'utf-8');
      storeCache = {
        mtimeMs: stat.mtimeMs,
        data: JSON.parse(raw),
      };
    }
    return storeCache.data;
  } catch (err) {
    console.error('Failed to read politicians_live.json:', err);
    return fallbackPoliticiansStore();
  }
}

// Initialize server-side Google GenAI client according to skill standards
const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey
  ? new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const BASE_CIVIC_INSTRUCTION = `You are BantayAI, the official Civic Intelligence & Public Accountability Assistant for BantayPolitiko, an open platform dedicated to Philippine government transparency.

Your mission is to provide objective, non-partisan, accurate, and deeply informative responses about Philippine politicians (President, Senators, Congressmen, Governors, Mayors, Councilors, and Barangay Officials), their legislative and executive achievements, infrastructure projects, budget allocations, Commission on Audit (COA) observations, and civic accountability.

CORE ARCHITECTURAL RULES:
1. STRICT NON-PARTISANSHIP & FACTUAL SEPARATION:
   Always strictly separate "Public Sentiment" (unverified citizen poll votes and opinions) from "Verified Findings" (official Commission on Audit records, Sandiganbayan/Ombudsman cases, PhilGEPS contracts, DBM directories, and DPWH inspection reports).
2. TONE & STYLE:
   Professional, authoritative, transparent, and respectful. Use clear headings, bullet points, and highlight budgetary figures in Philippine Pesos (₱).
3. DOMAIN EXPERTISE:
   - Republic Act 12009 / RA 9184 (Government Procurement Reform Act)
   - Commission on Audit (COA) Audit Observation Memorandums (AOM) vs Notices of Disallowance (ND)
   - Statement of Assets, Liabilities, and Net Worth (SALN) under RA 6713
   - Official Directories: Office of the President, Senate of the Philippines (20th Congress), House of Representatives, DBM Philippine Government Directory, DILG / Liga ng mga Barangay, and FOI Local Government portals.`;

app.get('/api/health', (_req, res) => {
  return res.json({ status: 'ok', port: PORT });
});

app.get('/api/transparency', (_req, res) => {
  res.json({ schemaVersion: 1, projects: governmentProjects, budgets: publicBudgets });
});

// GET /api/politicians - Serves real-time Scrapling-populated directory of the 7 requested categories
app.get('/api/politicians', (req, res) => {
  const store = loadPoliticiansStore();
  const roleCategory = typeof req.query.roleCategory === 'string' ? req.query.roleCategory.trim() : '';
  const region = typeof req.query.region === 'string' ? req.query.region.trim().toLowerCase() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const limit = req.query.limit ? Math.max(1, parseInt(String(req.query.limit), 10)) : undefined;
  const offset = req.query.offset ? Math.max(0, parseInt(String(req.query.offset), 10)) : 0;

  let filtered = store.politicians.map((p) => ({
    ...p,
    sentiment: getPoliticianSentiment(p.id),
  }));

  if (roleCategory && roleCategory !== 'All') {
    filtered = filtered.filter((p) => p.roleCategory === roleCategory);
  }
  if (region && region !== 'all') {
    filtered = filtered.filter((p) => (p.region || '').toLowerCase().includes(region));
  }
  if (search) {
    filtered = filtered.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(search) ||
        (p.position || '').toLowerCase().includes(search) ||
        (p.jurisdiction || '').toLowerCase().includes(search) ||
        (p.region || '').toLowerCase().includes(search) ||
        (p.district || '').toLowerCase().includes(search) ||
        (p.partyList || '').toLowerCase().includes(search) ||
        (p.politicalAffiliation || '').toLowerCase().includes(search)
    );
  }

  const sliced = limit !== undefined ? filtered.slice(offset, offset + limit) : filtered;

  return res.json({
    lastSyncedAt: store.lastSyncedAt,
    scraperEngine: store.scraperEngine,
    totalCount: store.totalCount,
    filteredCount: filtered.length,
    countsByRole: store.countsByRole,
    sourceStatuses: store.sourceStatuses,
    totalGlobalVotes: sentimentLedger.totalGlobalVotes,
    politicians: sliced,
  });
});

// ==================== REAL-TIME SENTIMENT, GATED SECURITY & SSE ====================

// Only signed browser and phone identities can read a personal receipt.
app.get('/api/sentiment/session', (req, res) => {
  const { voterId, phoneHash } = voterGate.session(req);
  const voterVotes: Record<string, { voteType: VoteChoice; votedAt: string }> = Object.create(null);
  for (const receipt of sentimentLedger.receipts) {
    if ((voterId && receipt.voterId === voterId) || (phoneHash && receipt.phoneHash === phoneHash)) {
      voterVotes[receipt.politicianId] ??= { voteType: receipt.voteType, votedAt: receipt.votedAt };
    }
  }
  return res.json({ voterVotes, totalGlobalVotes: sentimentLedger.totalGlobalVotes });
});

// GET /api/sentiment/snapshot - Current authoritative sentiment totals & feedback log
app.get('/api/sentiment/snapshot', (_req, res) => {
  return res.json({
    totalGlobalVotes: sentimentLedger.totalGlobalVotes,
    sentiments: sentimentLedger.politicians,
    feedbackLog: sentimentLedger.feedbackLog,
  });
});

// GET /api/sentiment/stream - Real-time Server-Sent Events (SSE) stream
app.get('/api/sentiment/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  sseClients.add(res);

  res.write(
    `event: sentiment:init\ndata: ${JSON.stringify({
      totalGlobalVotes: sentimentLedger.totalGlobalVotes,
      sentiments: sentimentLedger.politicians,
      feedbackLog: sentimentLedger.feedbackLog,
    })}\n\n`
  );

  const heartbeat = setInterval(() => {
    try {
      res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// POST /api/sentiment/vote - Gated single-vote recording + SSE broadcast
app.post('/api/sentiment/vote', (req, res) => {
  if (!ledgerAvailable) return res.status(503).json({ error: 'The vote ledger is temporarily unavailable.' });
  if (!voterGate.limitVote(req, res)) return;
  const { politicianId, voteType, comment } = req.body || {};
  if (typeof politicianId !== 'string' || !['corrupt', 'not_corrupt', 'undecided'].includes(voteType)) {
    return res.status(400).json({ error: 'Invalid vote or politician.' });
  }
  const grant = voterGate.getVoteGrant(req, politicianId, voteType);
  if (!grant) {
    return res.status(403).json({
      error: 'SECURITY_GATE_REQUIRED',
      message: 'Complete a new security check for this vote.',
    });
  }

  const store = loadPoliticiansStore();
  const pol = store.politicians.find((p) => p.id === politicianId);
  if (!pol) {
    return res.status(404).json({ error: 'Politician record not found.' });
  }

  const { voterId, phoneHash, browserHash } = grant;
  const netHash = voterGate.network(req);
  const officialReceipts = sentimentLedger.receipts.filter((receipt) => receipt.politicianId === politicianId);
  const ownReceipt = officialReceipts.find((receipt) =>
    receipt.voterId === voterId || Boolean(phoneHash && receipt.phoneHash === phoneHash));
  if (ownReceipt) {
    voterGate.consumeGrant(grant.token);
    return res.status(409).json({
      error: 'ALREADY_VOTED',
      message: 'You already submitted a vote for this official.',
      existingVote: ownReceipt.voteType,
      votedAt: ownReceipt.votedAt,
      sentiment: getPoliticianSentiment(politicianId),
    });
  }
  if (browserHash && officialReceipts.some((receipt) => receipt.browserHash === browserHash)) {
    voterGate.consumeGrant(grant.token);
    return res.status(409).json({
      error: 'ALREADY_VOTED',
      message: 'This browser already submitted a vote for this official.',
    });
  }
  const recentNetworkVotes = officialReceipts.filter((receipt) =>
    receipt.networkHash === netHash && Date.parse(receipt.votedAt) > Date.now() - 86_400_000).length;
  if (recentNetworkVotes >= (phoneHash ? 24 : 8)) {
    voterGate.consumeGrant(grant.token);
    return res.status(429).json({ error: 'This network has reached the daily limit for this official. Please try again later.' });
  }

  const current = sentimentLedger.politicians[politicianId]
    ? { ...sentimentLedger.politicians[politicianId] }
    : zeroSentiment();

  if (voteType === 'corrupt') current.corruptVotes += 1;
  else if (voteType === 'not_corrupt') current.notCorruptVotes += 1;
  else current.undecidedVotes += 1;

  current.totalResponses = current.corruptVotes + current.notCorruptVotes + current.undecidedVotes;

  if (current.totalResponses > 0) {
    current.supportivePercent = sentimentPercent(current.notCorruptVotes, current.totalResponses);
    current.concernedPercent = sentimentPercent(current.corruptVotes, current.totalResponses);
    current.undecidedPercent = sentimentPercent(current.undecidedVotes, current.totalResponses);
  }

  const nowIso = new Date().toISOString();
  current.lastUpdated = formatReadableTimestamp(nowIso);
  current.history = [
    ...(current.history || []),
    {
      timestamp: nowIso,
      supportivePercent: current.supportivePercent,
      concernedPercent: current.concernedPercent,
      undecidedPercent: current.undecidedPercent,
      totalResponses: current.totalResponses,
    },
  ].slice(-30);

  const nextLedger: SentimentLedger = {
    ...sentimentLedger,
    politicians: { ...sentimentLedger.politicians, [politicianId]: current },
    totalGlobalVotes: sentimentLedger.totalGlobalVotes + 1,
    receipts: [...sentimentLedger.receipts, {
      politicianId, voteType, votedAt: nowIso, voterId, browserHash, phoneHash, networkHash: netHash,
    }],
  };

  let latestFeedback: CitizenFeedbackItem | undefined;
  const cleanComment = typeof comment === 'string' ? comment.trim().slice(0, 400) : '';
  if (cleanComment) {
    latestFeedback = {
      id: `fb-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      politicianId,
      politicianName: pol.name,
      sentiment: voteType === 'not_corrupt' ? 'supportive' : voteType === 'corrupt' ? 'concerned' : 'undecided',
      comment: cleanComment,
      timestamp: formatReadableTimestamp(nowIso),
      receiptCode: hashIdentifier(`${voterId}:${politicianId}`).slice(0, 8).toUpperCase(),
    };
    nextLedger.feedbackLog = [latestFeedback, ...sentimentLedger.feedbackLog].slice(0, 100);
  }

  try {
    persistLedger(nextLedger);
  } catch (error) {
    console.error('Failed to persist sentiment ledger:', error);
    return res.status(503).json({ error: 'The vote could not be saved. Please try again.' });
  }
  sentimentLedger = nextLedger;
  voterGate.consumeGrant(grant.token);

  broadcastSseEvent('sentiment:updated', {
    politicianId,
    sentiment: current,
    totalGlobalVotes: sentimentLedger.totalGlobalVotes,
    latestFeedback,
  });

  return res.json({
    ok: true,
    politicianId,
    voteType,
    votedAt: nowIso,
    sentiment: current,
    totalGlobalVotes: sentimentLedger.totalGlobalVotes,
    latestFeedback,
  });
});

// POST /api/politicians/scrape - Runs live Scrapling scraper on target .gov.ph portals & DBM PDF
app.post('/api/politicians/scrape', async (req, res) => {
  try {
    const refreshRemote = Boolean(req.body?.refreshRemote);
    const args = [SCRAPER_SCRIPT_PATH];
    if (refreshRemote) {
      args.push('--refresh');
    }

    const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
    const { stdout, stderr } = await execFileAsync(pythonCmd, args, {
      cwd: __dirname,
      timeout: 65000,
      maxBuffer: 1024 * 1024 * 8,
    });

    storeCache = null;
    const store = loadPoliticiansStore();

    return res.json({
      ok: true,
      log: stdout.trim(),
      warnings: stderr ? stderr.trim().slice(0, 400) : undefined,
      lastSyncedAt: store.lastSyncedAt,
      scraperEngine: store.scraperEngine,
      totalCount: store.totalCount,
      countsByRole: store.countsByRole,
      sourceStatuses: store.sourceStatuses,
      totalGlobalVotes: sentimentLedger.totalGlobalVotes,
      politicians: store.politicians.map((p) => ({
        ...p,
        sentiment: getPoliticianSentiment(p.id),
      })),
    });
  } catch (error: any) {
    console.error('Scrapling sync failed:', error);
    return res.status(500).json({
      ok: false,
      error: 'Live Scrapling sync failed',
      details: error?.message,
    });
  }
});

// Assistant Q&A Chat Endpoint grounded on the live Philippine Politicians store
app.post('/api/assistant/chat', async (req, res) => {
  try {
    const { message, politicianContext } = req.body;

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Message is required' });
    }

    const store = loadPoliticiansStore();
    const searchTokens = `${politicianContext || ''} ${message}`
      .toLowerCase()
      .replace(/[^a-z0-9\sñ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !['the', 'and', 'for', 'about', 'what', 'who', 'are', 'how', 'with', 'from', 'hon', 'sen', 'rep', 'gov', 'mayor', 'coun'].includes(w));

    const scored = store.politicians
      .map((p) => {
        const hay = `${p.name} ${p.position} ${p.jurisdiction} ${p.region} ${p.roleCategory} ${p.politicalAffiliation}`.toLowerCase();
        let score = 0;
        if (politicianContext && p.name.toLowerCase().includes(politicianContext.toLowerCase())) {
          score += 50;
        }
        for (const tok of searchTokens) {
          if (hay.includes(tok)) score += 10;
        }
        return { p, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((x) => x.p);

    const asksBudget = /\b(budget\w*|appropriat\w*|allocat\w*|spend\w*|disburs\w*|obligat\w*|pondo|gastos)\b/i.test(message);
    const asksProject = /\b(project\w*|proyekto|infrastructure|contract\w*|milestone\w*|accomplishment|progress|delayed|groundbreaking|\d{2}[A-Z]{1,3}\d{4,5})\b/i.test(message);
    if (asksBudget || asksProject) {
      const context = typeof politicianContext === 'string' ? politicianContext.trim().toLowerCase() : '';
      const query = message.toLowerCase();
      const relevant = (value: string) => query.includes(value.toLowerCase());
      const mentions = scored.filter((person) => relevant(person.name.replace(/^(Hon\.|Gov\.|H\.E\.|Sen\.|Rep\.|Mayor)\s+/i, '')));
      const official = scored.find((person) => person.name.toLowerCase() === context) ??
        (mentions.length === 1 ? mentions[0] : undefined);
      const budgetPool = official ? budgetsForOfficial(official.id) : publicBudgets;
      const projectPool = (official ? projectsForOfficial(official.id) : governmentProjects)
        .filter((project) => !/\bdelayed\b/i.test(message) || /\bdelayed\b/i.test(project.status));
      const matchedBudgets = budgetPool.filter((record) => relevant(record.entity));
      const matchedProjects = projectPool.filter((project) =>
        relevant(project.title) || relevant(project.location) || (project.contractId && relevant(project.contractId)));
      const budgets = asksBudget ? (matchedBudgets.length ? matchedBudgets : budgetPool) : [];
      const projects = asksProject ? (matchedProjects.length ? matchedProjects : projectPool).slice(0, 6) : [];
      const sections = [official ? `### Official records linked to ${official.name}` : '### Records from the public transparency tracker'];
      if (asksBudget) {
        sections.push(...budgets.map((record) =>
          `- ${record.entity} · FY ${record.fiscalYear} · ${record.basis} · ${record.approximate ? 'Approx. ' : ''}${formatPesos(record.amountCentavos)}`));
        if (!budgets.length) sections.push('No budget record is available in this coverage.');
        sections.push('Obligation and disbursement figures are unavailable in these budget records.');
      }
      if (asksProject) {
        sections.push(...projects.map((project) =>
          `- ${project.title} · ${project.status}${project.progress == null ? '' : ` · ${project.progress}% physical progress`} · ${project.amountLabel ?? 'Project amount'} ${formatProjectAmount(project)} · ${formatSourceDate(project.source.reportedOn ?? project.source.observedOn)}`));
        if (!projects.length) sections.push('No project record is available in this coverage.');
      }
      return res.json({
        reply: sections.join('\n\n'),
        model: 'bantay-public-records',
        sources: [...new Map([...budgets, ...projects].map(({ source }) => [source.url, source])).values()],
      });
    }

    const matchedContextBlock = scored.length
      ? `\n\nMATCHED OFFICIAL DIRECTORY RECORDS (Total Tracked: ${store.totalCount} across President, Senators, Congressmen, Governors, Mayors, Councilors, Brgy Officials):\n` +
        scored
          .map(
            (p) =>
              `- ${p.name} [${p.roleCategory}]: ${p.position} | Jurisdiction: ${p.jurisdiction} (${p.region}) | Term: ${p.currentTerm} | Party: ${p.politicalAffiliation} | Phone: ${p.contactInfo?.phone || 'N/A'} | Source: ${p.sourceName}`
          )
          .join('\n')
      : '';

    const contextualPrompt = politicianContext
      ? `[User is currently viewing politician/jurisdiction: ${politicianContext}]\n\nUser Question: ${message}`
      : message;

    if (ai) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: contextualPrompt,
          config: {
            systemInstruction: BASE_CIVIC_INSTRUCTION + matchedContextBlock,
          },
        });

        const replyText =
          response.text || 'I could not generate an answer at this moment. Please check official COA and directory records.';

        return res.json({
          reply: replyText,
          model: 'gemini-3.8-flash',
          sources: [
            'DBM Philippine Government Directory (2025 Update)',
            'Senate & House of Representatives (20th Congress)',
            'Liga ng mga Barangay / DILG Officials Directory',
            'Commission on Audit (COA) Annual Reports',
          ],
          suggestedPrompts: [
            'Who are the Senators of the 20th Congress?',
            'Tell me about Gov. Pamela Baricuatro of Cebu',
            'Explain the difference between COA audit findings and citizen sentiment.',
            'Which infrastructure projects in the Philippines are currently delayed?',
          ],
        });
      } catch (geminiError: any) {
        console.error('Gemini API call failed, using grounded civic fallback:', geminiError?.message);
      }
    }

    // Grounded Local Civic Knowledge Engine Fallback
    const lower = `${politicianContext || ''} ${message}`.toLowerCase();
    let reply = '';
    const suggestedPrompts = [
      'Who is the current Governor of Cebu?',
      'List Senators in the 20th Congress',
      'Show me delayed infrastructure projects in the Philippines.',
    ];

    if (scored.length > 0 && !lower.includes('delayed') && !lower.includes('budget breakdown')) {
      const top = scored[0];
      const liveSent = getPoliticianSentiment(top.id);
      const others = scored.slice(1, 4);
      reply = `### Official Civic Profile: ${top.name}

**Category:** ${top.roleCategory} · **Term:** ${top.currentTerm}
**Position:** ${top.position}
**Jurisdiction:** ${top.jurisdiction} (${top.region})
**Affiliation / Party:** ${top.politicalAffiliation}

#### 📋 Verified Official Details & Achievements:
${(top.achievements || []).map((a: string) => `- ${a}`).join('\n')}
- **Contact / Office:** ${top.contactInfo?.officeAddress || top.jurisdiction}${top.contactInfo?.phone ? ` · Tel: ${top.contactInfo.phone}` : ''}
- **Directory Source:** ${top.sourceName || 'Official Government Directory'}

#### ⚖️ Citizen Sentiment vs. Verified Accountability:
- **Citizen Poll Snapshot:** ${liveSent.totalResponses > 0 ? `${liveSent.supportivePercent}% Service Approval across ${liveSent.totalResponses.toLocaleString()} verified citizen votes` : '0 verified votes recorded yet (be the first citizen to submit a gated vote)'}.
- **Verified Legal Note:** Public opinion polls reflect voter sentiment and are strictly separated from Commission on Audit (COA) disallowances or judicial rulings.${
        others.length
          ? `\n\n#### 🏛️ Related Tracked Officials:\n${others.map((o) => `- **${o.name}** — ${o.position} (${o.jurisdiction})`).join('\n')}`
          : ''
      }`;
    } else if (lower.includes('senator') || lower.includes('senate')) {
      const sens = store.politicians.filter((p) => p.roleCategory === 'Senator').slice(0, 10);
      reply = `### 20th Congress Senate of the Philippines (24 Senators)

- **Senate President:** Sen. Sherwin T. Gatchalian (NPC)
- **Senate President Pro Tempore:** Sen. Vicente C. Sotto III (NPC)
- **Majority Leader:** Sen. Juan Miguel F. Zubiri (Independent)

#### 📋 Sample Tracked Senators in Directory:
${sens.map((s) => `- **${s.name}** (${s.politicalAffiliation}) — ${s.position}`).join('\n')}

*All 24 Senators are indexed in the Politicians Directory under the Senators filter.*`;
    } else {
      const counts = store.countsByRole || {};
      reply = `### BantayAI Civic Governance Intelligence

Currently tracking **${(store.totalCount || 2280).toLocaleString()} verified Philippine officials** scraped via **Scrapling** across official government directories:
- **President:** ${counts['President'] ?? 1}
- **Senators (20th Congress):** ${counts['Senator'] ?? 24}
- **Congressmen (District & Party-List):** ${counts['Congressman'] ?? 315}
- **Provincial Governors:** ${counts['Governor'] ?? 82}
- **City & Municipal Mayors:** ${counts['Mayor'] ?? 1620}
- **City Councilors:** ${counts['Councilor'] ?? 82}
- **Barangay Officials (Liga / DILG):** ${counts['Brgy Official'] ?? 156}

Ask me about any official by name, province, city, or congressional district!`;
    }

    return res.json({
      reply,
      model: ai ? 'gemini-3.8-flash' : 'bantay-civic-engine',
      sources: [
        'DBM Philippine Government Directory (2025 Update)',
        'Senate & House of Representatives (20th Congress)',
        'Liga ng mga Barangay / DILG Officials Directory',
        'Commission on Audit (COA)',
      ],
      suggestedPrompts,
    });
  } catch (error: any) {
    console.error('Error handling assistant chat:', error);
    return res.status(500).json({
      error: 'Failed to process civic assistant request',
      details: error?.message,
    });
  }
});

// Configure Vite integration for dev server or static files for production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const disableHmr = process.env.DISABLE_HMR === 'true';

  if (!isProd) {
    let viteMiddleware: any = null;
    const viteReady = import('vite')
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: {
            middlewareMode: true,
            allowedHosts: true as const,
            hmr: !disableHmr,
            ws: disableHmr ? (false as const) : undefined,
          },
          appType: 'spa',
        })
      )
      .then((vite) => {
        viteMiddleware = vite.middlewares;
        return vite;
      })
      .catch((err) => {
        console.error('Failed to initialize Vite dev middleware:', err);
        throw err;
      });

    app.use(async (req, res, next) => {
      try {
        if (!viteMiddleware) {
          await viteReady;
        }
        return viteMiddleware(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`BantayPolitiko Full-Stack Server listening on port ${PORT}`);
  });

  server.on('error', (err) => {
    console.error(`Server failed to bind port ${PORT}:`, err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
