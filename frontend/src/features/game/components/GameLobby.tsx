import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AVATARS, avatarLabel, avatarPiece } from '../../auth/avatars';
import { TokenIcon } from './TokenIcon';
import { usePlayer } from '../../auth/PlayerContext';
import { useSocket } from '../../../shared/contexts/SocketContext';
import { Copy, Check, Crown, UserCheck, Clock, Gamepad2, LogOut, AlertCircle, Users, Bot, Trash2 } from 'lucide-react';
import { useAudio, useAudioScene } from '../../../shared/audio/AudioContext';
import { preloadBoardScenes } from './board.preload';
import { studyService } from '../../study/study.service';
import './GameLobby.css';

interface LobbyPlayer {
  id: string;
  name: string;
  isReady: boolean;
  avatar: string;
  isBot: boolean;
  botDifficulty?: 'easy' | 'medium' | 'hard';
}

interface RoomState {
  code: string;
  hostId: string;
  players: LobbyPlayer[];
  maxPlayers: number;
  status: string;
  /** Present on a study room. */
  study?: { mode: 'SOLO' | 'MULTI' };
}

function lobbySeatStorageKey(playerId: string): string {
  return `mm.lobby-seat.${playerId}`;
}

/** How long a full study room waits before starting by itself. */
const STUDY_AUTO_START_SECONDS = 10;

export function GameLobby() {
  const { socket, isConnected, connectSocket } = useSocket();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [room, setRoom] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [botDifficulty, setBotDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const bootstrapRef = useRef<string | null>(null);
  const terminalRecoveryRef = useRef(false);
  const previousRoomRef = useRef<RoomState | null>(null);
  const announcedRoomRef = useRef<string | null>(null);
  /** Study rooms: the room this pupil said "ready" in, and the room already started. */
  const readiedRoomRef = useRef<string | null>(null);
  const startedRoomRef = useRef<string | null>(null);
  /** Seconds before a full study room starts by itself; null while it cannot start. */
  const [autoStartIn, setAutoStartIn] = useState<number | null>(null);
  const { play } = useAudio();
  useAudioScene('lobby');

  const action = searchParams.get('action');
  const codeParam = searchParams.get('code');

  const { player } = usePlayer();
  const myId = player?.id ?? null;
  const isHost = myId !== null && myId === room?.hostId;
  /** Where "back" leads: a study pupil returns to their session page. */
  const home = player?.participantCode ? '/study/session' : '/';

  // Download the 3D dice and tokens while players wait, so the board opens in 3D.
  useEffect(() => { preloadBoardScenes(); }, []);

  useEffect(() => {
    if (terminalRecoveryRef.current) return;
    const savedRoomCode = myId ? sessionStorage.getItem(lobbySeatStorageKey(myId)) : null;
    const plan = action === 'study' ? studyService.getPlan() : null;
    if (action === 'study' && !plan && !savedRoomCode) {
      navigate('/study/session', { replace: true });
      return;
    }
    if (!socket) {
      connectSocket(savedRoomCode ?? (action === 'join' ? codeParam : plan && !plan.isHost ? plan.roomCode : null));
      return;
    }
    if (!isConnected) return;

    const bootstrapKey = savedRoomCode
      ? `resume:${socket.id ?? 'connected'}:${savedRoomCode}`
      : `fresh:${socket.id ?? 'connected'}:${action ?? ''}:${codeParam ?? ''}`;
    if (bootstrapRef.current === bootstrapKey) return;

    if (savedRoomCode) {
      bootstrapRef.current = bootstrapKey;
      socket.emit('room:resume', { code: savedRoomCode });
    } else if (action === 'host') {
      bootstrapRef.current = bootstrapKey;
      socket.emit('room:create');
    } else if (action === 'join' && codeParam) {
      bootstrapRef.current = bootstrapKey;
      socket.emit('room:join', { code: codeParam });
    } else if (plan) {
      // A study game: the server already decided the mode and who opens the room.
      bootstrapRef.current = bootstrapKey;
      const nickname = studyService.getScreenName();
      if (plan.isHost) socket.emit('room:create', { study: plan.study, nickname });
      else if (plan.roomCode) socket.emit('room:join', { code: plan.roomCode, nickname });
    }
  }, [socket, isConnected, action, codeParam, connectSocket, myId, navigate]);

  // A study room sets itself up: the computer players of a single-player game
  // are added one by one, and the group is told where its shared game is.
  useEffect(() => {
    if (!socket || !room?.study || !isHost || room.status !== 'waiting') return;
    if (room.study.mode === 'SOLO' && room.players.length < room.maxPlayers) {
      socket.emit('room:add-bot', { difficulty: 'medium' });
    }
    if (room.study.mode === 'MULTI' && announcedRoomRef.current !== room.code) {
      announcedRoomRef.current = room.code;
      void studyService.announceRoom(room.code).catch(() => { announcedRoomRef.current = null; });
    }
  }, [socket, room, isHost]);

  useEffect(() => {
    if (!socket) return;

    const onRoomUpdate = (data: RoomState) => {
      const previous = previousRoomRef.current;
      if (previous) {
        if (data.players.length > previous.players.length) play('playerJoin');
        else if (data.players.some((seat) => seat.isReady
          && !previous.players.find((oldSeat) => oldSeat.id === seat.id)?.isReady)) {
          play('ready');
        }
      }
      previousRoomRef.current = data;
      setRoom(data);
      setError(null);
      if (myId && data.players.some((seat) => seat.id === myId)) {
        sessionStorage.setItem(`mm.game-seat.${data.code}`, myId);
        sessionStorage.setItem(lobbySeatStorageKey(myId), data.code);
      }
    };
    const onRoomError = (data: { message: string }) => setError(data.message);
    const onGameStart = (data: { roomCode: string }) => {
      if (myId) sessionStorage.removeItem(lobbySeatStorageKey(myId));
      play('gameStart');
      navigate(`/game?code=${data.roomCode}`);
    };
    const onRoomDeleted = () => {
      if (myId) sessionStorage.removeItem(lobbySeatStorageKey(myId));
      terminalRecoveryRef.current = true;
      bootstrapRef.current = null;
      setRoom(null);
      setError('The room has been closed.');
    };
    const onRoomRemoved = (data: { code: string; message: string }) => {
      if (myId) sessionStorage.removeItem(lobbySeatStorageKey(myId));
      terminalRecoveryRef.current = true;
      bootstrapRef.current = null;
      setRoom(null);
      setError(data.message);
    };
    const resumeRoom = () => {
      if (terminalRecoveryRef.current) return;
      const code = myId ? sessionStorage.getItem(lobbySeatStorageKey(myId)) : null;
      if (!code) return;
      const bootstrapKey = `resume:${socket.id ?? 'connected'}:${code}`;
      if (bootstrapRef.current === bootstrapKey) return;
      bootstrapRef.current = bootstrapKey;
      socket.emit('room:resume', { code });
    };

    socket.on('room:update', onRoomUpdate);
    socket.on('room:error', onRoomError);
    socket.on('game:start', onGameStart);
    socket.on('room:deleted', onRoomDeleted);
    socket.on('room:removed', onRoomRemoved);
    socket.on('connect', resumeRoom);

    return () => {
      socket.off('room:update', onRoomUpdate);
      socket.off('room:error', onRoomError);
      socket.off('game:start', onGameStart);
      socket.off('room:deleted', onRoomDeleted);
      socket.off('room:removed', onRoomRemoved);
      socket.off('connect', resumeRoom);
    };
  }, [socket, navigate, myId, play]);

  const toggleReady = () => { if (socket) socket.emit('room:ready'); };
  const startGame = () => {
    if (!socket) return;
    if (room) startedRoomRef.current = room.code;
    socket.emit('room:start');
  };
  const returnToLanding = () => {
    terminalRecoveryRef.current = false;
    bootstrapRef.current = null;
    if (myId) sessionStorage.removeItem(lobbySeatStorageKey(myId));
    navigate(home, { replace: true });
  };
  const leaveRoom = () => {
    if (socket) socket.emit('room:leave');
    returnToLanding();
  };

  const addBot = () => {
    if (socket) socket.emit('room:add-bot', { difficulty: botDifficulty });
  };

  const chooseToken = (avatar: string) => {
    if (socket) socket.emit('room:set-token', { avatar });
  };

  const removeBot = (botId: string) => {
    if (socket) socket.emit('room:remove-bot', { botId });
  };

  const copyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* fallback */ }
  };

  const humanPlayers = room ? room.players.filter(p => !p.isBot) : [];
  const allHumansReady = humanPlayers.length >= 1 && humanPlayers.every(p => p.isReady);
  const isStudyRoom = !!room?.study;
  // A study game needs every seat filled: the whole group, or all the computer players.
  const canStart = room
    ? allHumansReady && (isStudyRoom ? room.players.length === room.maxPlayers : room.players.length >= 2)
    : false;
  const amReady = !!room?.players.find((seat) => seat.id === myId)?.isReady;

  // A study pupil who joins the group's room is ready at once: there is nothing
  // to decide, so a "Ready Up" tap would only be one more thing to miss.
  useEffect(() => {
    if (!socket || !room || !isStudyRoom || isHost || room.status !== 'waiting' || amReady) return;
    if (readiedRoomRef.current === room.code) return;
    readiedRoomRef.current = room.code;
    socket.emit('room:ready');
  }, [socket, room, isStudyRoom, isHost, amReady]);

  // Once every seat of a study room is filled, it starts by itself after a short
  // count, which leaves time to pick a token. "Start Game" still starts it at once.
  const studyRoomReady = isStudyRoom && isHost && canStart && room?.status === 'waiting';
  useEffect(() => {
    if (!studyRoomReady) { setAutoStartIn(null); return; }
    setAutoStartIn(STUDY_AUTO_START_SECONDS);
    const timer = window.setInterval(() => {
      setAutoStartIn((left) => (left === null ? null : Math.max(0, left - 1)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [studyRoomReady]);
  useEffect(() => {
    if (autoStartIn !== 0 || !socket || !room || startedRoomRef.current === room.code) return;
    startedRoomRef.current = room.code;
    socket.emit('room:start');
  }, [autoStartIn, socket, room]);

  if (!room && !error) {
    return (
      <div className="lobby-container">
        <div className="lobby-card">
          <div className="lobby-loading">
            <div className="spinner"></div>
            <p>{action === 'host' ? 'Creating room...' : action === 'study' ? 'Setting up your game...' : 'Joining room...'}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!room && error) {
    return (
      <div className="lobby-container">
        <div className="lobby-card">
          <div className="lobby-error-state">
            <AlertCircle size={40} className="error-icon" />
            <p className="error-message">{error}</p>
            <button className="btn-primary" onClick={returnToLanding}>Go Back</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="lobby-container">
      <div className="lobby-card">
        {/* Header */}
        <div className="lobby-header">
          <h1 className="heading-display lobby-title">{isStudyRoom ? 'Get Ready' : 'Waiting Room'}</h1>
          {/* A study group is brought together by the server, so there is no code to share. */}
          {!isStudyRoom && <div className="room-code-display">
            <span className="room-code-label">Room Code</span>
            <button
              type="button"
              className="room-code-box"
              onClick={copyCode}
              aria-label={`Copy room code ${room!.code}`}
            >
              <span className="room-code-value">{room!.code}</span>
              <span className="copy-icon-btn">
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </span>
            </button>
            <span className="room-code-hint" role="status">
              {copied ? 'Copied to clipboard' : 'Share this code with your friends'}
            </span>
          </div>}
        </div>

        {error && <div className="lobby-error">{error}</div>}

        {/* Player count */}
        <div className="player-count">
          <Users size={14} />
          <span>{room!.players.length}</span> / <span>{room!.maxPlayers}</span> Players
        </div>

        {/* Player list */}
        <div className="players-grid">
          {room!.players.map(player => (
            <div
              key={player.id}
              className={`player-slot ${player.isReady ? 'ready' : 'not-ready'} ${player.id === myId ? 'is-me' : ''} ${player.isBot ? 'is-bot' : ''}`}
            >
              <div className="player-avatar"><TokenIcon token={avatarPiece(player.avatar)} size={36} /></div>
              <div className="player-details">
                <span className="player-name">
                  {player.name}
                  {player.id === room!.hostId && !isStudyRoom && (
                    <span className="host-badge"><Crown size={12} /> Host</span>
                  )}
                  {player.id === myId && <span className="you-badge">You</span>}
                  {player.isBot && !isStudyRoom && (
                    <span className="bot-difficulty-badge">
                      {player.botDifficulty ?? 'medium'}
                    </span>
                  )}
                </span>
                <span className={`ready-status ${player.isReady ? 'ready' : ''}`}>
                  {player.isReady ? (
                    <><UserCheck size={13} /> Ready</>
                  ) : (
                    <><Clock size={13} /> Not Ready</>
                  )}
                </span>
              </div>
              {/* Host can remove bots */}
              {isHost && player.isBot && !isStudyRoom && (
                <button
                  type="button"
                  className="remove-bot-btn"
                  onClick={() => removeBot(player.id)}
                  aria-label={`Remove ${player.name}`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}

          {/* Empty slots */}
          {Array.from({ length: room!.maxPlayers - room!.players.length }).map((_, i) => (
            <div key={`empty-${i}`} className="player-slot empty">
              <div className="player-avatar player-avatar--empty">?</div>
              <div className="player-details">
                <span className="player-name empty-name">Waiting for player...</span>
              </div>
            </div>
          ))}
        </div>

        {/* Each player brings one of the eight pieces; a piece has one owner per room. */}
        <fieldset className="token-picker">
          <legend>Your token</legend>
          <div className="token-picker__options" role="radiogroup" aria-label="Choose your token">
            {AVATARS.map((avatar) => {
              const holder = room!.players.find((seat) => seat.avatar === avatar);
              const mine = holder?.id === myId;
              const taken = !!holder && !mine;
              return (
                <button
                  key={avatar}
                  type="button"
                  role="radio"
                  aria-checked={mine}
                  aria-label={taken ? `${avatarLabel(avatar)}, taken by ${holder!.name}` : avatarLabel(avatar)}
                  title={taken ? `${avatarLabel(avatar)} — ${holder!.name}` : avatarLabel(avatar)}
                  className={`token-picker__option${mine ? ' is-mine' : ''}${taken ? ' is-taken' : ''}`}
                  disabled={taken}
                  onClick={() => chooseToken(avatar)}
                >
                  <TokenIcon token={avatarPiece(avatar)} size={40} />
                  <small>{taken ? holder!.name : avatarLabel(avatar)}</small>
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Add Bot Section (Host only) */}
        {isHost && !isStudyRoom && room!.players.length < room!.maxPlayers && (
          <div className="add-bot-section">
            <div className="add-bot-controls">
              <select
                className="bot-difficulty-select"
                value={botDifficulty}
                onChange={(e) => setBotDifficulty(e.target.value as 'easy' | 'medium' | 'hard')}
              >
                <option value="easy">Easy Bot</option>
                <option value="medium">Medium Bot</option>
                <option value="hard">Hard Bot</option>
              </select>
              <button className="btn-add-bot" onClick={addBot}>
                <Bot size={16} />
                Add Bot
              </button>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="lobby-actions">
          {isStudyRoom && !isHost ? (
            <p className="start-hint">You are ready. The game starts when your whole group is here.</p>
          ) : isHost ? (
            <button
              className={`btn-start btn-full ${canStart ? '' : 'disabled'}`}
              onClick={startGame}
              disabled={!canStart}
            >
              <Gamepad2 size={18} />
              {/* A full study room counts down on the button itself, where it is always in view. */}
              {autoStartIn !== null ? `Starting in ${autoStartIn}s` : 'Start Game'}
            </button>
          ) : (
            <button className="btn-ready btn-full" onClick={toggleReady}>
              {room!.players.find(p => p.id === myId)?.isReady ? (
                <><Clock size={16} /> Unready</>
              ) : (
                <><UserCheck size={16} /> Ready Up</>
              )}
            </button>
          )}
          {/* A study pupil stays: the teacher sorts out any problem. */}
          {!isStudyRoom && (
            <button className="btn-leave" onClick={leaveRoom}>
              <LogOut size={14} />
              Leave Room
            </button>
          )}
        </div>

        {/* Start condition hint */}
        {isHost && !canStart && (
          <p className="start-hint">
            {isStudyRoom
              ? (room!.players.length < room!.maxPlayers ? 'Waiting for your group...' : 'Waiting for everyone to be ready...')
              : room!.players.length < 2
                ? 'Need at least 2 players (human or bot) to start.'
                : 'Waiting for all human players to be ready...'}
          </p>
        )}
      </div>
    </div>
  );
}
