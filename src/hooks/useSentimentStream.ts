import { useState, useEffect, useCallback, useRef } from 'react';
import { Politician } from '../types';

export type VoteChoice = 'corrupt' | 'not_corrupt' | 'undecided';

export interface CitizenFeedbackItem {
  id: string;
  politicianId: string;
  politicianName: string;
  sentiment: 'supportive' | 'concerned' | 'undecided';
  comment: string;
  timestamp: string;
  receiptCode: string;
}

export interface VoterChallenge {
  challengeId: string;
  question?: string;
  expiresAt: number;
  turnstileSiteKey?: string;
  phoneRequired: boolean;
}

export interface VoterVerification {
  answer?: string;
  turnstileToken?: string;
  phoneNumber?: string;
  smsCode?: string;
  pledgeAccepted: boolean;
}

export interface PendingVoteRequest {
  politician: Politician;
  voteType: VoteChoice;
  comment?: string;
}

export interface UserVoteReceipt {
  voteType: VoteChoice;
  votedAt: string;
}

function getBrowserId(): string {
  try {
    const saved = localStorage.getItem('bp_civic_device_id');
    if (saved && /^[a-z0-9-]{16,80}$/i.test(saved)) return saved;
    const value = crypto.randomUUID();
    localStorage.setItem('bp_civic_device_id', value);
    return value;
  } catch {
    return '';
  }
}

export function useSentimentStream(onToast?: (msg: string) => void) {
  const [sentimentByPolitician, setSentimentByPolitician] = useState<
    Record<string, Politician['sentiment']>
  >({});
  const [userVotesByPolitician, setUserVotesByPolitician] = useState<
    Record<string, UserVoteReceipt>
  >({});
  const [totalGlobalVotes, setTotalGlobalVotes] = useState<number>(0);
  const [feedbackLog, setFeedbackLog] = useState<CitizenFeedbackItem[]>([]);
  const [isStreamConnected, setIsStreamConnected] = useState<boolean>(false);
  const [isGateModalOpen, setIsGateModalOpen] = useState<boolean>(false);
  const [pendingVote, setPendingVote] = useState<PendingVoteRequest | null>(null);
  const [challenge, setChallenge] = useState<VoterChallenge | null>(null);
  const [gateError, setGateError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const [smsCodeRequired, setSmsCodeRequired] = useState(false);
  const mergeSentiment = useCallback((incoming: Record<string, Politician['sentiment']>) => {
    setSentimentByPolitician(previous => {
      const next = { ...previous };
      for (const [id, value] of Object.entries(incoming)) {
        if (!next[id] || value.totalResponses >= next[id].totalResponses) next[id] = value;
      }
      return next;
    });
  }, []);
  const browserId = useRef<string | null>(null);
  const pendingRef = useRef<PendingVoteRequest | null>(null);
  const challengeRequest = useRef(0);
  const submitting = useRef(false);
  if (browserId.current === null) browserId.current = getBrowserId();

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch('/api/sentiment/session');
      if (!res.ok) return;
      const data = await res.json();
      if (data.voterVotes && typeof data.voterVotes === 'object') {
        setUserVotesByPolitician((previous) => ({ ...previous, ...data.voterVotes }));
      }
      if (typeof data.totalGlobalVotes === 'number') setTotalGlobalVotes(previous => Math.max(previous, data.totalGlobalVotes));
    } catch (error) {
      console.error('Failed to sync voter session:', error);
    }
  }, []);

  // Hydrate initial session & subscribe to SSE stream
  useEffect(() => {
    refreshSession();
    const onFocus = () => { void refreshSession(); };
    window.addEventListener('focus', onFocus);

    const source = new EventSource('/api/sentiment/stream');

    source.onopen = () => {
      setIsStreamConnected(true);
    };

    source.addEventListener('sentiment:init', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data);
        if (data.sentiments && typeof data.sentiments === 'object') {
          mergeSentiment(data.sentiments);
        }
        if (typeof data.totalGlobalVotes === 'number') {
          setTotalGlobalVotes(previous => Math.max(previous, data.totalGlobalVotes));
        }
        if (Array.isArray(data.feedbackLog)) {
          setFeedbackLog(data.feedbackLog);
        }
        setIsStreamConnected(true);
      } catch (err) {
        console.error('Failed to parse sentiment:init event:', err);
      }
    });

    source.addEventListener('sentiment:updated', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data);
        if (data.politicianId && data.sentiment) {
          mergeSentiment({ [data.politicianId]: data.sentiment });
        }
        if (typeof data.totalGlobalVotes === 'number') {
          setTotalGlobalVotes(previous => Math.max(previous, data.totalGlobalVotes));
        }
        if (data.latestFeedback) {
          setFeedbackLog((prev) => {
            if (prev.some((item) => item.id === data.latestFeedback.id)) return prev;
            return [data.latestFeedback, ...prev].slice(0, 100);
          });
        }
      } catch (err) {
        console.error('Failed to parse sentiment:updated event:', err);
      }
    });

    source.onerror = () => {
      setIsStreamConnected(false);
    };

    return () => {
      window.removeEventListener('focus', onFocus);
      source.close();
      setIsStreamConnected(false);
    };
  }, [refreshSession, mergeSentiment]);

  const fetchChallenge = useCallback(async () => {
    const vote = pendingRef.current;
    if (!vote || submitting.current) return;
    const requestId = ++challengeRequest.current;
    setGateError(null);
    setChallenge(null);
    setSmsCodeRequired(false);
    try {
      const response = await fetch('/api/sentiment/challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-voter-device': browserId.current ?? '' },
        body: JSON.stringify({ politicianId: vote.politician.id, voteType: vote.voteType }),
      });
      const body = await response.json();
      if (challengeRequest.current !== requestId) return;
      if (response.ok) setChallenge(body);
      else setGateError(body.error || 'Could not load the security check.');
    } catch {
      if (challengeRequest.current === requestId) setGateError('Could not load the security check. Please try again.');
    }
  }, []);

  const executeVote = useCallback(async ({ politician, voteType, comment }: PendingVoteRequest, gateToken: string) => {
    try {
      const res = await fetch('/api/sentiment/vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-voter-device': browserId.current ?? '', 'x-voter-gate-token': gateToken },
        body: JSON.stringify({ politicianId: politician.id, voteType, comment }),
      });
      const data = await res.json();
      const receipt = res.ok ? { voteType: data.voteType, votedAt: data.votedAt } :
        data.existingVote && data.votedAt ? { voteType: data.existingVote, votedAt: data.votedAt } : null;
      if (receipt) setUserVotesByPolitician((previous) => ({ ...previous, [politician.id]: receipt }));
      if (data.sentiment) mergeSentiment({ [politician.id]: data.sentiment });
      if (typeof data.totalGlobalVotes === 'number') setTotalGlobalVotes(previous => Math.max(previous, data.totalGlobalVotes));
      if (data.latestFeedback) {
        setFeedbackLog((previous) => {
          if (previous.some((item) => item.id === data.latestFeedback.id)) return previous;
          return [data.latestFeedback, ...previous].slice(0, 100);
        });
      }
      onToast?.(res.ok ? 'Your vote was recorded.' : (data.message || data.error || 'The vote could not be recorded.'));
      return res.ok;
    } catch {
      await refreshSession();
      onToast?.('The vote could not be confirmed. Check your receipt before trying again.');
      return false;
    }
  }, [onToast, refreshSession, mergeSentiment]);

  const castVote = useCallback(async (politician: Politician, voteType: VoteChoice, comment?: string) => {
    if (submitting.current || pendingRef.current) return false;
    if (userVotesByPolitician[politician.id]) {
      onToast?.('You already voted for this official.');
      return false;
    }
    const vote = { politician, voteType, comment };
    pendingRef.current = vote;
    setPendingVote(vote);
    setIsGateModalOpen(true);
    await fetchChallenge();
    return false;
  }, [userVotesByPolitician, fetchChallenge, onToast]);

  const verifyGateAndCompleteVote = useCallback(async (verification: VoterVerification) => {
    const vote = pendingRef.current;
    if (!challenge || !vote || submitting.current) return false;
    submitting.current = true;
    setIsSubmitting(true);
    setGateError(null);
    try {
      const response = await fetch('/api/sentiment/verify-gate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-voter-device': browserId.current ?? '' },
        body: JSON.stringify({ challengeId: challenge.challengeId, ...verification }),
      });
      const data = await response.json();
      if (!response.ok) {
        setGateError(data.error || 'The security check failed.');
        return false;
      }
      if (data.requiresSmsCode) {
        setSmsCodeRequired(true);
        return true;
      }
      if (typeof data.gateToken !== 'string') {
        setGateError('Start a new security check to continue.');
        return false;
      }
      // Only the immediate vote submission receives this one-use authorization.
      const recorded = await executeVote(vote, data.gateToken);
      pendingRef.current = null;
      setPendingVote(null);
      setChallenge(null);
      setIsGateModalOpen(false);
      return recorded;
    } catch {
      setGateError('Network error during verification. Please try again.');
      return false;
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }, [challenge, executeVote]);

  const closeGateModal = useCallback(() => {
    if (submitting.current) return;
    challengeRequest.current++;
    pendingRef.current = null;
    setIsGateModalOpen(false);
    setPendingVote(null);
    setChallenge(null);
    setGateError(null);
  }, []);

  const getLiveSentiment = useCallback(
    (pol: Politician): Politician['sentiment'] => {
      return sentimentByPolitician[pol.id] || {
        corruptVotes: 0,
        notCorruptVotes: 0,
        undecidedVotes: 0,
        supportivePercent: 0,
        concernedPercent: 0,
        undecidedPercent: 0,
        totalResponses: 0,
        lastUpdated: 'No votes yet',
        history: []
      };
    },
    [sentimentByPolitician]
  );

  return {
    sentimentByPolitician,
    userVotesByPolitician,
    totalGlobalVotes,
    feedbackLog,
    isStreamConnected,
    isGateModalOpen,
    pendingVote,
    challenge,
    smsCodeRequired,
    gateError,
    isSubmitting,
    castVote,
    verifyGateAndCompleteVote,
    fetchChallenge,
    closeGateModal,
    getLiveSentiment
  };
}
