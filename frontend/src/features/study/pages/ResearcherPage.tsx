import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, Download, Printer, RefreshCw, UserPlus, Users } from 'lucide-react';
import { usePlayer } from '../../auth/PlayerContext';
import { studyService, type StudyOverview } from '../study.service';
import './ResearcherPage.css';

const REFRESH_MS = 5_000;

/**
 * The researcher's page for a class session: make participants and their
 * cards, put them into groups, and watch how far each pupil has got.
 */
export function ResearcherPage() {
  const navigate = useNavigate();
  const { player, isRestoring } = usePlayer();
  const [overview, setOverview] = useState<StudyOverview | null>(null);
  const [count, setCount] = useState(4);
  const [yearGroup, setYearGroup] = useState(5);
  const [session, setSession] = useState(1);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const isResearcher = player?.role === 'ADMIN';

  const refresh = useCallback(async () => {
    try {
      setOverview(await studyService.overview());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the study.');
    }
  }, []);

  useEffect(() => {
    if (!isResearcher) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isResearcher, refresh]);

  const run = async (task: () => Promise<string>) => {
    setIsBusy(true);
    setError('');
    setMessage('');
    try {
      setMessage(await task());
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setIsBusy(false);
    }
  };

  const addParticipants = (event: React.FormEvent) => {
    event.preventDefault();
    if (!window.confirm(`Add ${count} new participant${count === 1 ? '' : 's'} in Year ${yearGroup}? Each one gets a code and a card.`)) return;
    void run(async () => {
      const created = await studyService.createParticipants(count, yearGroup);
      return `${created.participants.length} participants added.`;
    });
  };

  const makeGroups = () => void run(async () => {
    const created = await studyService.createGroups(session);
    return `${created.groups.length} groups made: ${created.groups.join(', ')}.`;
  });

  const downloadData = () => void run(async () => {
    const { blob, fileName } = await studyService.exportData();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName ?? 'mathopoly-study-data.zip';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    return `Study data downloaded: ${link.download}`;
  });

  const move = (participantCode: string, groupCode: string) => {
    const to = groupCode || 'no group';
    if (!window.confirm(`Move ${participantCode} to ${to}? The move is kept on record.`)) return;
    void runMove(participantCode, groupCode);
  };

  const runMove = (participantCode: string, groupCode: string) => void run(async () => {
    await studyService.moveParticipant(participantCode, groupCode || null);
    return `${participantCode} moved to ${groupCode || 'no group'}. The move is on record.`;
  });

  if (isRestoring) return null;
  if (!isResearcher) {
    return (
      <main className="researcher-page">
        <section className="researcher-panel">
          <h1 className="heading-display">Researchers only</h1>
          <p>Sign in with the researcher account to open this page.</p>
          <button type="button" className="researcher-button" onClick={() => navigate('/')}>
            <ArrowLeft size={16} aria-hidden="true" /> Back
          </button>
        </section>
      </main>
    );
  }

  const participants = overview?.participants ?? [];
  // Printed on each card, so a pupil knows where to go: this site's study page.
  const studyAddress = `${window.location.host}/study`;
  const groups = overview?.groups ?? [];
  const ungrouped = participants.filter((pupil) => !pupil.groupCode).length;

  return (
    <main className="researcher-page">
      <header className="researcher-header no-print">
        <h1 className="heading-display">Study session</h1>
        <button type="button" className="researcher-button" onClick={() => void refresh()}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </header>

      {error && <p className="researcher-note researcher-note--error no-print" role="alert">{error}</p>}
      {message && <p className="researcher-note no-print" role="status">{message}</p>}

      <div className="researcher-tools no-print">
        <form className="researcher-panel" onSubmit={addParticipants}>
          <h2><UserPlus size={18} aria-hidden="true" /> 1. Add participants</h2>
          <label>How many
            <input type="number" min={1} max={80} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </label>
          <label>Year group
            <select value={yearGroup} onChange={(e) => setYearGroup(Number(e.target.value))}>
              <option value={4}>Year 4</option>
              <option value={5}>Year 5</option>
              <option value={6}>Year 6</option>
            </select>
          </label>
          <button type="submit" className="researcher-button researcher-button--main" disabled={isBusy}>Add</button>
        </form>

        <section className="researcher-panel">
          <h2><Users size={18} aria-hidden="true" /> 2. Make groups</h2>
          <p>{ungrouped} participants have no group. Groups have 4 pupils, or 3 when needed.</p>
          <label>Session number
            <input type="number" min={1} max={99} value={session} onChange={(e) => setSession(Number(e.target.value))} />
          </label>
          <button type="button" className="researcher-button researcher-button--main" onClick={makeGroups}
            disabled={isBusy || ungrouped === 0}>Make groups</button>
        </section>

        <section className="researcher-panel">
          <h2><Printer size={18} aria-hidden="true" /> 3. Print cards</h2>
          <p>One card for each participant, with the code and the 4 letters.</p>
          <button type="button" className="researcher-button researcher-button--main" onClick={() => window.print()}
            disabled={participants.length === 0}>Print cards</button>
        </section>

        <section className="researcher-panel">
          <h2><Download size={18} aria-hidden="true" /> 4. Download data</h2>
          <p>All study data as one ZIP: a CSV file for each table, by participant code, with a README.</p>
          <button type="button" className="researcher-button researcher-button--main" onClick={downloadData}
            disabled={isBusy}>Download study data</button>
        </section>
      </div>

      <section className="researcher-panel no-print">
        <h2>Progress</h2>
        <div className="researcher-table-wrap">
          <table className="researcher-table">
            <thead>
              <tr><th>Code</th><th>Letters</th><th>Year</th><th>Group</th><th>First game</th><th>Training</th><th>Games</th><th>Feedback</th></tr>
            </thead>
            <tbody>
              {participants.map((pupil) => {
                const group = groups.find((entry) => entry.code === pupil.groupCode);
                return (
                  <tr key={pupil.participantCode}>
                    <td><strong>{pupil.participantCode}</strong></td>
                    <td>{pupil.accessKey}</td>
                    <td>{pupil.yearGroup}</td>
                    <td>
                      <select value={pupil.groupCode ?? ''} disabled={isBusy} aria-label={`Group of ${pupil.participantCode}`}
                        onChange={(e) => move(pupil.participantCode, e.target.value)}>
                        <option value="">None</option>
                        {groups.map((entry) => <option key={entry.code} value={entry.code}>{entry.code}</option>)}
                      </select>
                    </td>
                    <td>{group ? (group.firstMode === 'SOLO' ? 'Computer' : 'Classmates') : ''}</td>
                    <td>{pupil.trained ? <Check size={18} aria-label="Done" /> : ''}</td>
                    <td>{pupil.gamesFinished} of 2</td>
                    <td>{pupil.feedbackGiven} of 2</td>
                  </tr>
                );
              })}
              {participants.length === 0 && <tr><td colSpan={8}>No participants yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {/* Shown on paper only. */}
      <section className="researcher-cards print-only" aria-hidden="true">
        {participants.map((pupil) => (
          <div key={pupil.participantCode} className="researcher-card">
            <span className="researcher-card__title">Mathopoly</span>
            <span className="researcher-card__label">Card code</span>
            <strong>{pupil.participantCode}</strong>
            <span className="researcher-card__label">4 letters</span>
            <strong>{pupil.accessKey}</strong>
            <span className="researcher-card__group">{pupil.groupCode ? `Group ${pupil.groupCode}` : ''}</span>
            <span className="researcher-card__how">Go to <b>{studyAddress}</b> and type your card code, the 4 letters and your name.</span>
          </div>
        ))}
      </section>
    </main>
  );
}
