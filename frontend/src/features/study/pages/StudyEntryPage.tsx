import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, IdCard, KeyRound, Loader2, UserRound } from 'lucide-react';
import { usePlayer } from '../../auth/PlayerContext';
import { authService } from '../../auth/services/auth.service';
import { studyService } from '../study.service';
import '../../auth/pages/LoginPage.css';
import './StudyPages.css';

/**
 * Where a pupil enters the study: the code and letters from their printed
 * card, and the name they want on screen. The name stays in this browser.
 */
export function StudyEntryPage() {
  const navigate = useNavigate();
  const { player, isRestoring, setPlayer, signOut } = usePlayer();
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [name, setName] = useState(studyService.getScreenName());
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (name.trim().length < 2) {
      setError('Please type your name.');
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      const participant = await authService.participantSignIn(code, key);
      studyService.setScreenName(name);
      setPlayer(participant);
      navigate('/study/session');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setIsBusy(false);
    }
  };

  if (isRestoring) {
    return (
      <div className="login-page">
        <div className="login-card login-card--loading">
          <Loader2 size={28} className="icon-spin" />
          <p className="login-subtitle">Loading…</p>
        </div>
      </div>
    );
  }

  const signedInCode = player?.participantCode;

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-header">
          <div className="login-logo">
            <IdCard size={32} strokeWidth={1.5} />
          </div>
          <h1 className="heading-display login-title">Mathopoly</h1>
          <p className="login-subtitle">Use the card your teacher gave you</p>
        </div>

        {error && <div className="login-error" role="alert">{error}</div>}

        {signedInCode ? (
          <div className="choice-panel">
            <p className="study-signed-in">
              You are signed in with card <strong>{signedInCode}</strong>
            </p>
            <button type="button" className="btn-primary btn-full" onClick={() => navigate('/study/session')}>
              Continue
              <ArrowRight size={16} />
            </button>
            <button type="button" className="btn-back" onClick={signOut}>
              <IdCard size={14} />
              Use another card
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="login-form">
            <div className="study-card-row">
              <div className="input-group">
                <label htmlFor="study-code">
                  <IdCard size={14} />
                  Card Code
                </label>
                <input
                  id="study-code"
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="P012"
                  maxLength={5}
                  autoCapitalize="characters"
                  autoComplete="off"
                  className="code-input"
                  autoFocus
                />
              </div>
              <div className="input-group">
                <label htmlFor="study-key">
                  <KeyRound size={14} />
                  4 Letters
                </label>
                <input
                  id="study-key"
                  type="text"
                  value={key}
                  onChange={(e) => setKey(e.target.value.toUpperCase())}
                  placeholder="K7QD"
                  maxLength={4}
                  autoCapitalize="characters"
                  autoComplete="off"
                  className="code-input"
                />
              </div>
            </div>

            <div className="input-group">
              <label htmlFor="study-name">
                <UserRound size={14} />
                Your Name
              </label>
              <input
                id="study-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Aina"
                maxLength={16}
                autoComplete="off"
              />
              <small className="study-note">Shown on screen only. It is not saved.</small>
            </div>

            <button type="submit" className="btn-primary btn-full" disabled={isBusy}>
              Start
              {isBusy ? <Loader2 size={16} className="icon-spin" /> : <ArrowRight size={16} />}
            </button>

            <button type="button" className="btn-back" onClick={() => navigate('/')}>
              <ArrowLeft size={14} />
              I have no card
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
