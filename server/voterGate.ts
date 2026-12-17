import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { Router, type Request, type Response } from 'express';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const VOTE_TYPES = new Set(['corrupt', 'not_corrupt', 'undecided']);
const OPAQUE_ID = /^[a-f0-9]{40}$/;

interface Challenge {
  voterId: string;
  politicianId: string;
  voteType: string;
  browserHash: string;
  expiresAt: number;
  answer?: string;
  sms?: { sid: string; phoneHash: string };
  attempts: number;
  busy: boolean;
}

interface VoteGrant {
  voterId: string;
  politicianId: string;
  voteType: string;
  browserHash: string;
  phoneHash?: string;
  expiresAt: number;
}

interface RateBucket {
  count: number;
  expiresAt: number;
}

function prune<T extends { expiresAt: number }>(entries: Map<string, T>, now: number) {
  for (const [key, entry] of entries) if (entry.expiresAt <= now) entries.delete(key);
}

function requestAddress(req: Request) {
  const address = (req.ip || req.socket.remoteAddress || '').split('%')[0].toLowerCase();
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mapped && isIP(mapped) === 4 ? mapped : address;
}

function networkPrefix(address: string) {
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return 'unknown';
  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const [left, right] = canonical.split('::');
  const groups = left ? left.split(':') : [];
  if (right !== undefined) {
    const tail = right ? right.split(':') : [];
    groups.push(...Array<string>(8 - groups.length - tail.length).fill('0'), ...tail);
  }
  if (groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff') {
    const value = groups.slice(6).flatMap((group) => {
      const integer = parseInt(group, 16);
      return [integer >> 8, integer & 255];
    });
    return value.join('.');
  }
  return `${groups.slice(0, 4).join(':')}/64`;
}

export function createVoterGate(secret: string) {
  const router = Router();
  const challenges = new Map<string, Challenge>();
  const grants = new Map<string, VoteGrant>();
  const buckets = new Map<string, RateBucket>();
  const turnstileKey = process.env.TURNSTILE_SITE_KEY;
  const turnstileSecret = process.env.TURNSTILE_SECRET_KEY;
  const turnstileHost = process.env.TURNSTILE_HOSTNAME?.trim().toLowerCase();
  const smsService = process.env.TWILIO_VERIFY_SERVICE_SID;
  const smsAccount = process.env.TWILIO_ACCOUNT_SID;
  const smsToken = process.env.TWILIO_AUTH_TOKEN;
  const turnstileConfigured = Boolean(turnstileKey && turnstileSecret && turnstileHost);
  const smsConfigured = Boolean(smsService && /^VA[a-f0-9]{32}$/i.test(smsService) && smsAccount && smsToken);
  const unavailable = (Boolean(turnstileKey || turnstileSecret || turnstileHost) && !turnstileConfigured) ||
    (Boolean(smsService || smsAccount || smsToken) && (!smsConfigured || !turnstileConfigured)) ||
    (process.env.VOTER_REQUIRE_TURNSTILE === 'true' && !turnstileConfigured) ||
    (process.env.VOTER_REQUIRE_PHONE === 'true' && (!smsConfigured || !turnstileConfigured));
  if (unavailable) console.error('Voter verification is unavailable because its provider configuration is incomplete.');

  function digest(value: string) {
    return crypto.createHmac('sha256', secret).update(value).digest('hex');
  }

  function readCookie(req: Request, name: string) {
    const entry = (req.headers.cookie ?? '').split(';').find((part) => part.trimStart().startsWith(`${name}=`));
    if (!entry) return '';
    let token: string;
    try { token = decodeURIComponent(entry.trim().slice(name.length + 1)); } catch { return ''; }
    const [payload, signature, ...rest] = token.split('.');
    if (rest.length || !payload || !/^[a-f0-9]{64}$/.test(signature ?? '')) return '';
    // Existing bp_voter cookies use an unprefixed signature.
    const expected = digest(name === 'bp_voter' ? payload : `${name}:${payload}`);
    return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex')) ? payload : '';
  }

  function writeCookie(req: Request, res: Response, name: string, value: string, maxAge: number) {
    const signature = digest(name === 'bp_voter' ? value : `${name}:${value}`);
    res.cookie(name, `${value}.${signature}`, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge, path: '/' });
  }

  function voter(req: Request) {
    const value = readCookie(req, 'bp_voter');
    return /^v_[a-f0-9]{32}$/.test(value) ? value : '';
  }

  function phone(req: Request, voterId: string) {
    if (!voterId) return undefined;
    const [boundVoter, phoneHash, expiresAt] = readCookie(req, 'bp_voter_phone').split('|');
    if (boundVoter === voterId && /^[a-f0-9]{64}$/.test(phoneHash ?? '') && Number(expiresAt) > Date.now()) {
      return phoneHash;
    }
  }

  function browser(req: Request) {
    const browserId = req.get('x-voter-device') ?? '';
    return /^[a-z0-9-]{16,80}$/i.test(browserId) ? digest(`device:${browserId}`) : '';
  }

  function network(req: Request) {
    return digest(`network:${networkPrefix(requestAddress(req))}`);
  }

  function limit(res: Response, key: string, maximum: number, windowMs: number) {
    const now = Date.now();
    if (buckets.size >= 10_000) prune(buckets, now);
    let bucket = buckets.get(key);
    if (!bucket || bucket.expiresAt <= now) {
      if (!bucket && buckets.size >= 10_000) {
        res.setHeader('Retry-After', '60');
        res.status(429).json({ error: 'Verification is busy. Please try again shortly.' });
        return false;
      }
      bucket = { count: 0, expiresAt: now + windowMs };
      buckets.set(key, bucket);
    }
    if (bucket.count >= maximum) {
      res.setHeader('Retry-After', Math.ceil((bucket.expiresAt - now) / 1000));
      res.status(429).json({ error: 'Too many attempts. Please wait before trying again.' });
      return false;
    }
    bucket.count++;
    return true;
  }

  function limitedForNetworkAndBrowser(req: Request, res: Response, operation: string, networkLimit: number, browserLimit: number) {
    const cookieId = voter(req);
    const browserId = browser(req);
    return limit(res, `${operation}:network:${network(req)}`, networkLimit, 10 * MINUTE) &&
      (!cookieId || limit(res, `${operation}:voter:${cookieId}`, browserLimit, 10 * MINUTE)) &&
      (!browserId || limit(res, `${operation}:browser:${browserId}`, browserLimit, 10 * MINUTE));
  }

  async function validateTurnstile(req: Request, challengeId: string, token: unknown) {
    if (typeof token !== 'string' || !token || token.length > 2048) return false;
    const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: turnstileSecret!, response: token, remoteip: requestAddress(req) }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!result.ok) throw new Error('Turnstile verification is unavailable.');
    const data = await result.json();
    return data.success === true && data.action === 'civic_vote' && data.cdata === challengeId &&
      data.hostname?.toLowerCase() === turnstileHost;
  }

  async function twilio(operation: 'Verifications' | 'VerificationCheck', data: Record<string, string>) {
    const result = await fetch(`https://verify.twilio.com/v2/Services/${smsService}/${operation}`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${smsAccount}:${smsToken}`).toString('base64')}` },
      body: new URLSearchParams(data),
      signal: AbortSignal.timeout(8_000),
    });
    if (operation === 'VerificationCheck' && [400, 404].includes(result.status)) return null;
    if (!result.ok) throw new Error('SMS verification is unavailable.');
    return result.json();
  }

  router.use(['/challenge', '/verify-gate', '/session', '/vote'], (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'POST' && (!req.is('application/json') || req.get('sec-fetch-site') === 'cross-site')) {
      return res.status(403).json({ error: 'Open the voting form on BantayPolitiko to continue.' });
    }
    next();
  });

  router.post('/challenge', (req, res) => {
    if (unavailable) return res.status(503).json({ error: 'Vote verification is temporarily unavailable.' });
    if (!limitedForNetworkAndBrowser(req, res, 'challenge', 75, 12)) return;
    const { politicianId, voteType } = req.body ?? {};
    if (typeof politicianId !== 'string' || !/^[a-z0-9-]{1,100}$/.test(politicianId) || !VOTE_TYPES.has(voteType)) {
      return res.status(400).json({ error: 'Select a valid vote and official.' });
    }
    const now = Date.now();
    prune(challenges, now);
    prune(grants, now);
    if (challenges.size + grants.size >= 2500) {
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ error: 'Verification is busy. Please try again shortly.' });
    }
    const voterId = voter(req) || `v_${crypto.randomBytes(16).toString('hex')}`;
    if (!voter(req)) writeCookie(req, res, 'bp_voter', voterId, 365 * DAY);
    const challengeId = crypto.randomBytes(20).toString('hex');
    const [a, b] = [crypto.randomInt(2, 16), crypto.randomInt(2, 16)];
    const expiresAt = now + 5 * MINUTE;
    challenges.set(challengeId, { voterId, politicianId, voteType, browserHash: browser(req),
      expiresAt, answer: turnstileConfigured ? undefined : String(a + b), attempts: 0, busy: false });
    return res.json({
      challengeId, expiresAt, turnstileSiteKey: turnstileConfigured ? turnstileKey : undefined,
      question: turnstileConfigured ? undefined : `What is ${a} + ${b}?`,
      phoneRequired: smsConfigured && !phone(req, voterId),
    });
  });

  router.post('/verify-gate', async (req, res) => {
    if (!limitedForNetworkAndBrowser(req, res, 'verify', 120, 24)) return;
    const { challengeId, answer, turnstileToken, pledgeAccepted, phoneNumber, smsCode } = req.body ?? {};
    if (pledgeAccepted !== true) return res.status(400).json({ error: 'Please accept the voting pledge.' });
    const challenge = typeof challengeId === 'string' && OPAQUE_ID.test(challengeId) ? challenges.get(challengeId) : undefined;
    const voterId = voter(req);
    if (!challenge || !voterId || challenge.voterId !== voterId || challenge.browserHash !== browser(req) ||
        challenge.expiresAt <= Date.now() || challenge.attempts >= (challenge.sms ? 5 : 3)) {
      return res.status(400).json({ error: 'Start a new security check to continue.' });
    }
    if (challenge.busy) return res.status(409).json({ error: 'Verification is already in progress.' });
    let phoneHash = phone(req, voterId);
    if (!challenge.sms && smsConfigured && !phoneHash &&
        (typeof phoneNumber !== 'string' || !/^\+[1-9]\d{7,14}$/.test(phoneNumber))) {
      return res.status(400).json({ error: 'Enter a phone number with its international country code.' });
    }
    challenge.busy = true;
    challenge.attempts++;
    try {
      if (challenge.sms) {
        if (typeof smsCode !== 'string' || !/^\d{4,10}$/.test(smsCode)) {
          return res.status(400).json({ error: 'Enter the code from your text message.' });
        }
        const checked = await twilio('VerificationCheck', { VerificationSid: challenge.sms.sid, Code: smsCode });
        if (checked?.status !== 'approved') return res.status(403).json({ error: 'That verification code was not accepted.' });
        phoneHash = challenge.sms.phoneHash;
        const duration = 30 * DAY;
        writeCookie(req, res, 'bp_voter_phone', `${voterId}|${phoneHash}|${Date.now() + duration}`, duration);
      } else {
        const passed = turnstileConfigured
          ? await validateTurnstile(req, challengeId, turnstileToken)
          : typeof answer === 'string' && answer.trim() === challenge.answer;
        if (!passed) return res.status(403).json({ error: 'The security check was not accepted. Please try again.' });
        if (challenge.expiresAt <= Date.now()) {
          return res.status(400).json({ error: 'Start a new security check to continue.' });
        }
        if (smsConfigured && !phoneHash) {
          phoneHash = digest(`verified-phone:${phoneNumber}`);
          if (!limit(res, `sms:network:${network(req)}`, 8, 60 * MINUTE) ||
              !limit(res, `sms:phone:${phoneHash}`, 3, 60 * MINUTE) || !limit(res, 'sms:daily', 150, DAY)) return;
          const sent = await twilio('Verifications', { To: phoneNumber, Channel: 'sms' });
          if (sent?.status !== 'pending' || !/^VE[a-f0-9]{32}$/i.test(sent.sid ?? '')) throw new Error('SMS send failed.');
          challenge.sms = { sid: sent.sid, phoneHash };
          challenge.expiresAt = Date.now() + 5 * MINUTE;
          challenge.attempts = 0;
          return res.json({ requiresSmsCode: true });
        }
      }
      challenges.delete(challengeId);
      if (challenge.expiresAt <= Date.now()) {
        return res.status(400).json({ error: 'Start a new security check to continue.' });
      }
      const gateToken = crypto.randomBytes(20).toString('hex');
      const { politicianId, voteType, browserHash } = challenge;
      grants.set(gateToken, { voterId, politicianId, voteType, browserHash, phoneHash, expiresAt: Date.now() + 2 * MINUTE });
      return res.json({ gateToken });
    } catch {
      return res.status(503).json({ error: 'The verification service is temporarily unavailable. Please try again.' });
    } finally {
      challenge.busy = false;
    }
  });

  function getVoteGrant(req: Request, politicianId: string, voteType: string) {
    const token = req.get('x-voter-gate-token') ?? '';
    const grant = OPAQUE_ID.test(token) ? grants.get(token) : undefined;
    if (unavailable || !grant || grant.expiresAt <= Date.now() || grant.voterId !== voter(req) ||
        grant.politicianId !== politicianId || grant.voteType !== voteType || grant.browserHash !== browser(req)) return null;
    return { ...grant, token };
  }

  return {
    router, getVoteGrant, network,
    consumeGrant: (token: string) => grants.delete(token),
    limitVote: (req: Request, res: Response) => limitedForNetworkAndBrowser(req, res, 'vote', 100, 18),
    session: (req: Request) => {
      const voterId = voter(req);
      return { voterId, phoneHash: phone(req, voterId) };
    },
  };
}
