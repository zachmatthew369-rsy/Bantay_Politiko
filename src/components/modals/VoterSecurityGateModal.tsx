import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PendingVoteRequest, VoterChallenge, VoterVerification } from '../../hooks/useSentimentStream';
import { RecordDialog } from '../TransparencyRecords';

interface TurnstileApi {
  render: (node: HTMLElement, options: Record<string, string | boolean | (() => void) | ((value: string) => void)>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}

const turnstileApi = () => (window as Window & { turnstile?: TurnstileApi }).turnstile;
let turnstileLoad: Promise<TurnstileApi> | undefined;

function loadTurnstile() {
  const loaded = turnstileApi();
  if (loaded) return Promise.resolve(loaded);
  if (!turnstileLoad) {
    turnstileLoad = new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = () => {
        const api = turnstileApi();
        if (api) resolve(api);
        else {
          script.remove();
          reject(new Error('The bot check did not initialize.'));
        }
      };
      script.onerror = () => {
        script.remove();
        reject(new Error('The bot check could not load.'));
      };
      document.head.append(script);
    }).catch((error) => {
      turnstileLoad = undefined;
      throw error;
    });
  }
  return turnstileLoad;
}

interface GateProps {
  isOpen: boolean;
  onClose: () => void;
  challenge: VoterChallenge | null;
  pendingVote: PendingVoteRequest | null;
  smsCodeRequired: boolean;
  error: string | null;
  isSubmitting: boolean;
  onRefreshChallenge: () => void;
  onVerify: (verification: VoterVerification) => Promise<boolean>;
}

const field = 'block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';

function VerificationForm({ challenge, pendingVote, smsCodeRequired, error, isSubmitting, onRefreshChallenge, onVerify, onClose }: Omit<GateProps, 'isOpen'>) {
  const [answer, setAnswer] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [pledgeAccepted, setPledgeAccepted] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [widgetError, setWidgetError] = useState('');
  const widgetNode = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);

  useEffect(() => {
    const sitekey = challenge?.turnstileSiteKey;
    if (!sitekey || smsCodeRequired) return;
    let active = true;
    let api: TurnstileApi | undefined;
    loadTurnstile().then((loaded) => {
      if (!active || !widgetNode.current) return;
      api = loaded;
      widgetId.current = api.render(widgetNode.current, {
        sitekey, action: 'civic_vote', cData: challenge.challengeId, size: 'flexible', 'response-field': false,
        callback: (value: string) => { setTurnstileToken(value); setWidgetError(''); },
        'expired-callback': () => { setTurnstileToken(''); },
        'error-callback': () => { setTurnstileToken(''); setWidgetError('The bot check could not complete. Start a new check.'); },
      });
    }).catch(() => {
      if (active) setWidgetError('The bot check could not load. Start a new check.');
    });
    return () => {
      active = false;
      if (widgetId.current) api?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [challenge, smsCodeRequired]);

  const voteLabel = pendingVote?.voteType === 'corrupt' ? 'Corrupt' : pendingVote?.voteType === 'not_corrupt' ? 'Not Corrupt' : 'Undecided';
  const humanCheckReady = challenge?.turnstileSiteKey ? Boolean(turnstileToken) : /^\d{1,2}$/.test(answer.trim());
  const ready = challenge && pledgeAccepted && !isSubmitting &&
    (smsCodeRequired ? /^\d{4,10}$/.test(smsCode.trim()) : humanCheckReady &&
      (!challenge.phoneRequired || /^\+[1-9]\d{7,14}$/.test(phoneNumber.trim())));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    const accepted = await onVerify({
      answer: answer.trim(), pledgeAccepted, turnstileToken,
      phoneNumber: !smsCodeRequired && challenge.phoneRequired ? phoneNumber.trim() : undefined,
      smsCode: smsCodeRequired ? smsCode.trim() : undefined,
    });
    if (!accepted && widgetId.current) {
      setTurnstileToken('');
      turnstileApi()?.reset(widgetId.current);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" aria-busy={isSubmitting}>
      {pendingVote && <p className="rounded-xl bg-blue-50 p-3 text-sm text-blue-950">
        <strong>{pendingVote.politician.name}</strong> · {voteLabel}
      </p>}
      {!challenge && !error && <p role="status" className="text-sm text-slate-600">Loading security check…</p>}
      {challenge && (smsCodeRequired ? (
        <label className="block space-y-1 text-sm font-semibold">
          <span>Code from your text message</span>
          <input className={field} autoComplete="one-time-code" inputMode="numeric" maxLength={10}
            value={smsCode} onChange={(event) => setSmsCode(event.target.value)} />
        </label>
      ) : (
        <>
          {challenge.turnstileSiteKey
            ? <div ref={widgetNode} className="min-h-16" aria-label="Bot verification" />
            : <label className="block space-y-1 text-sm font-semibold">
                <span>{challenge.question}</span>
                <input className={field} inputMode="numeric" maxLength={2} value={answer}
                  onChange={(event) => setAnswer(event.target.value)} />
              </label>}
          {challenge.phoneRequired && <label className="block space-y-1 text-sm font-semibold">
            <span>Mobile number with country code</span>
            <input className={field} type="tel" autoComplete="tel" placeholder="+639171234567" value={phoneNumber}
              onChange={(event) => setPhoneNumber(event.target.value)} />
            <span className="block text-xs font-normal text-slate-600">Twilio sends a one-time code. BantayPolitiko stores a protected identifier to check for repeat votes.</span>
          </label>}
        </>
      ))}
      <label className="flex items-start gap-2.5 text-sm text-slate-700">
        <input type="checkbox" checked={pledgeAccepted} onChange={(event) => setPledgeAccepted(event.target.checked)} className="mt-1 size-4 shrink-0" />
        <span>I’m submitting one vote for this official. This vote expresses my opinion.</span>
      </label>
      {(error || widgetError) && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error || widgetError}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" disabled={isSubmitting} onClick={onRefreshChallenge}
          className="min-h-11 rounded-xl px-3 text-sm font-semibold text-blue-700 hover:underline">New check</button>
        <button type="button" disabled={isSubmitting} onClick={onClose}
          className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-semibold text-slate-700">Cancel</button>
        <button type="submit" disabled={!ready} className="min-h-11 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white disabled:opacity-50">
          {isSubmitting ? 'Verifying…' : challenge?.phoneRequired && !smsCodeRequired ? 'Send code' : 'Verify & Submit Vote'}
        </button>
      </div>
    </form>
  );
}

export function VoterSecurityGateModal({ isOpen, ...props }: GateProps) {
  if (!isOpen) return null;
  return (
    <RecordDialog title="Verify your vote" onClose={props.onClose}>
      <VerificationForm key={props.challenge?.challengeId ?? 'loading'} {...props} />
    </RecordDialog>
  );
}
