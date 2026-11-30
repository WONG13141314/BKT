import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ArrowRight, Bot, Hourglass, Loader2, PartyPopper, Users } from 'lucide-react';
import { useSocket } from '../../../shared/contexts/SocketContext';
import { usePlayer } from '../../auth/PlayerContext';
import { studyService, type StudyStep } from '../study.service';
import './StudyPages.css';

/** How often the page asks the server what comes next. */
const REFRESH_MS = 3_000;

/**
 * The pupil's home during a study session. It shows the one thing to do next:
 * wait, or start the next game. The server decides the step, so every pupil in
 * a group moves on together and nobody has to choose a mode or type a room code.
 */
export function StudySessionPage() {
  const navigate = useNavigate();
  const { player } = usePlayer();
  const { connectSocket } = useSocket();
  const [step, setStep] = useState<StudyStep | null>(null);
  const [error, setError] = useState('');
  const isParticipant = !!player?.participantCode;

  const refresh = useCallback(async () => {
    try {
      setStep(await studyService.getStep());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach the game.');
    }
  }, []);

  useEffect(() => {
    if (!isParticipant) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isParticipant, refresh]);

  if (!isParticipant) return <Navigate to="/study" replace />;
  if (step?.step === 'TRAINING') return <Navigate to="/study/training" replace />;

  const name = studyService.getScreenName() || player!.participantCode!;

  const startGame = () => {
    if (step?.step !== 'GAME') return;
    studyService.setPlan(step);
    connectSocket(step.isHost ? null : step.roomCode);
    // Give the socket a moment to hand over the token before the lobby mounts.
    window.setTimeout(() => navigate('/lobby?action=study'), 250);
  };

  let body: ReactNode;
  if (!step) {
    body = (
      <>
        <Loader2 size={40} className="icon-spin" aria-hidden="true" />
        <h1 className="heading-display">One moment</h1>
        {error && <p role="alert">{error}</p>}
      </>
    );
  } else if (step.step === 'WAIT_TEACHER') {
    body = (
      <>
        <Hourglass size={44} aria-hidden="true" />
        <h1 className="heading-display">Well done, {name}!</h1>
        <p className="training-wait">Please wait for your teacher.</p>
      </>
    );
  } else if (step.step === 'WAIT_GROUP') {
    body = (
      <>
        <Hourglass size={44} aria-hidden="true" />
        <h1 className="heading-display">Waiting for your group</h1>
        <p>{step.ready} of {step.size} {step.ready === 1 ? 'is' : 'are'} ready.</p>
        <p className="training-wait">The game starts when everyone has finished training.</p>
        <ol className="study-dots" aria-hidden="true">
          {Array.from({ length: step.size }, (_, index) => (
            <li key={index} className={index < step.ready ? 'is-ready' : ''} />
          ))}
        </ol>
      </>
    );
  } else if (step.step === 'DONE') {
    body = (
      <>
        <PartyPopper size={44} aria-hidden="true" />
        <h1 className="heading-display">All done!</h1>
        <p>Thank you for playing, {name}.</p>
        <p className="training-wait">Please tell your teacher you have finished.</p>
      </>
    );
  } else {
    const solo = step.study.mode === 'SOLO';
    const waitingForRoom = !step.isHost && !step.roomCode;
    body = (
      <>
        {solo ? <Bot size={44} aria-hidden="true" /> : <Users size={44} aria-hidden="true" />}
        <p className="study-game-number">Game {step.study.orderPosition} of 2</p>
        <h1 className="heading-display">{solo ? 'Play with the computer' : 'Play with your classmates'}</h1>
        {waitingForRoom ? (
          <p className="training-wait">Your game is being set up</p>
        ) : (
          <button type="button" className="training-next study-start" onClick={startGame}>
            Start
            <ArrowRight size={20} aria-hidden="true" />
          </button>
        )}
      </>
    );
  }

  return (
    <main className="training-page">
      <section className="training-card training-card--done" aria-live="polite">{body}</section>
    </main>
  );
}
