import {
  initializeGameState,
  getCurrentPlayer,
  startRollPhase,
  resolveTileEvent,
  endTurn,
  calculateFinalScores,
  payBail,
  skipBuy,
  buildHouse,
  startSmartBuyChallenge,
  processSmartBuyAnswer,
  processCardChallengeAnswer,
  acknowledgeCard,
  startJailMathEscape,
  processJailEscapeAnswer,
  waitInJail,
} from '../game.engine';
import { GameState } from '../game.types';
import { STARTING_MONEY, BAIL_COST, MAX_ROUNDS, MAX_JAIL_TURNS, SKILL_NAMES, type SkillName } from '../game.constants';
import { gameService } from '../../../test/game.service';
import { getCardById } from '../card.deck';
import { buildableState, currentPlayer, readyState } from '../../../test/bkt.fixtures';

describe('Game Engine — Mathopoly', () => {
  let gameState: GameState;

  beforeEach(() => {
    gameState = initializeGameState('test-game', [
      { id: 'p1', playerId: 'u1', name: 'Alice', color: '#6366f1', order: 0 },
      { id: 'p2', playerId: 'u2', name: 'Bob', color: '#f59e0b', order: 1 },
      { id: 'p3', playerId: 'u3', name: 'Carol', color: '#10b981', order: 2 },
      { id: 'p4', playerId: 'u4', name: 'Dave', color: '#ef4444', order: 3 },
    ]);
  });

  describe('initializeGameState', () => {
    it('should create a valid game state with 4 players', () => {
      expect(gameState.players).toHaveLength(4);
      expect(gameState.phase).toBe('PLAYING');
      expect(gameState.turnPhase).toBe('ROLL_PHASE');
      expect(gameState.round).toBe(1);
      expect(gameState.currentPlayerIndex).toBe(0);
    });

    it('should give each player starting money', () => {
      for (const player of gameState.players) {
        expect(player.money).toBe(STARTING_MONEY);
      }
    });

    it('should start all players at position 0 (GO)', () => {
      for (const player of gameState.players) {
        expect(player.position).toBe(0);
      }
    });

    it('should initialize mastery states for all 4 skills', () => {
      const player = gameState.players[0];
      expect(Object.keys(player.masteryStates)).toHaveLength(4);
      for (const mastery of Object.values(player.masteryStates)) {
        expect(mastery).toBe(0.1);
      }
    });

    it('starts each learner with an empty private recent-question window', () => {
      expect(gameState.players.map((player) => player.recentQuestionFingerprints)).toEqual([[], [], [], []]);
      expect(gameState.players.map((player) => player.recentIssuedSkills)).toEqual([[], [], [], []]);
      expect(gameState.players.map((player) => player.lastQuestionDifficulty)).toEqual([{}, {}, {}, {}]);
    });

    it('should create property states for all property tiles', () => {
      const propertyCount = gameState.tiles.filter((t) => t.type === 'PROPERTY').length;
      expect(gameState.properties).toHaveLength(propertyCount);
      for (const prop of gameState.properties) {
        expect(prop.ownerId).toBeNull();
        expect(prop.isLeveledUp).toBe(false);
      }
    });
  });

  describe('getCurrentPlayer', () => {
    it('should return the player at currentPlayerIndex', () => {
      expect(getCurrentPlayer(gameState).id).toBe('p1');

      gameState.currentPlayerIndex = 2;
      expect(getCurrentPlayer(gameState).id).toBe('p3');
    });
  });

  describe('startRollPhase', () => {
    it('rolls directly into movement', () => {
      const newState = startRollPhase(readyState());

      expect(newState.turnPhase).toBe('MOVING');
      expect(newState.currentChallenge).toBeNull();
      expect(newState.diceCount).toBe(2);
      expect(newState.diceValues.every((value) => value >= 1 && value <= 6)).toBe(true);
    });
  });

  describe('endTurn', () => {
    it('should advance to the next player', () => {
      gameState.turnPhase = 'END_TURN';
      const newState = endTurn(gameState);

      expect(newState.currentPlayerIndex).toBe(1);
      expect(newState.turnPhase).toBe('ROLL_PHASE');
    });

    it('should wrap around after last player', () => {
      gameState.currentPlayerIndex = 3;
      gameState.turnPhase = 'END_TURN';
      const newState = endTurn(gameState);

      expect(newState.currentPlayerIndex).toBe(0);
      expect(newState.round).toBe(2);
    });

    it('opens jail options directly after the other three players finish their turns', () => {
      const jailIndex = gameState.tiles.findIndex((tile) => tile.type === 'GO_TO_JAIL');
      const sentToJail = resolveTileEvent({
        ...gameState,
        turnPhase: 'RESOLVE_TILE',
        players: gameState.players.map((player, index) => index === 0
          ? { ...player, position: jailIndex }
          : player),
      });
      expect(sentToJail.turnPhase).toBe('END_TURN');

      let next = endTurn(sentToJail);
      for (let index = 1; index <= 3; index++) {
        expect(next.currentPlayerIndex).toBe(index);
        expect(next.turnPhase).toBe('ROLL_PHASE');
        next = endTurn({ ...next, turnPhase: 'END_TURN' });
      }

      expect(next.currentPlayerIndex).toBe(0);
      expect(next.turnPhase).toBe('JAIL_DECISION');
      expect(getCurrentPlayer(next).isInJail).toBe(true);
      expect(getCurrentPlayer(next).jailTurns).toBe(0);
      expect(next.diceRollId).toBe(sentToJail.diceRollId);
      expect(next.currentChallenge).toBeNull();
      expect(startJailMathEscape(next).turnPhase).toBe('JAIL_CHALLENGE');
    });

    it('offers jail options again after waiting, then releases on the final jail turn', () => {
      gameState.players[0].isInJail = true;
      gameState.turnPhase = 'JAIL_DECISION';
      let next = waitInJail(gameState);
      expect(next.turnPhase).toBe('END_TURN');
      expect(next.players[0].jailTurns).toBe(1);

      for (let turn = 0; turn < gameState.players.length; turn++) {
        next = endTurn({ ...next, turnPhase: 'END_TURN' });
      }

      expect(next.currentPlayerIndex).toBe(0);
      expect(next.turnPhase).toBe('JAIL_DECISION');
      expect(next.diceRollId).toBe(gameState.diceRollId);

      const released = waitInJail(next);
      expect(released.turnPhase).toBe('MOVING');
      expect(getCurrentPlayer(released).isInJail).toBe(false);
      expect(getCurrentPlayer(released).jailTurns).toBe(0);
      expect(released.diceRollId).toBe(gameState.diceRollId + 1);
      expect(released.diceCount).toBe(2);
    });

    it('auto-releases an incoming jailed player who already served the maximum turns', () => {
      gameState.players[0].isInJail = true;
      gameState.players[0].jailTurns = MAX_JAIL_TURNS;
      gameState.currentPlayerIndex = 3;
      gameState.turnPhase = 'END_TURN';

      const next = endTurn(gameState);

      expect(next.currentPlayerIndex).toBe(0);
      expect(next.turnPhase).toBe('MOVING');
      expect(getCurrentPlayer(next).isInJail).toBe(false);
      expect(getCurrentPlayer(next).jailTurns).toBe(0);
      expect(next.diceRollId).toBe(gameState.diceRollId + 1);
      expect(next.diceCount).toBe(2);
      expect(next.currentChallenge).toBeNull();
    });

    it('should end the game after maxRounds', () => {
      gameState.currentPlayerIndex = 3;
      gameState.round = MAX_ROUNDS;
      gameState.turnPhase = 'END_TURN';
      const newState = endTurn(gameState);

      expect(newState.phase).toBe('FINISHED');
    });

    it('sells cheapest properties until a debt is cleared in one turn end', () => {
      const owned = [17, 4, 1, 2];
      gameState.players[0] = { ...gameState.players[0], money: -100, properties: owned };
      gameState.properties = gameState.properties.map((property) =>
        owned.includes(property.tileIndex) ? { ...property, ownerId: 'p1' } : property
      );
      gameState.turnPhase = 'END_TURN';

      const next = endTurn(gameState);
      const debtor = next.players[0];

      // 80 + 80 + 120 at half price clears RM100 of debt; the RM240 tile is kept.
      expect(debtor.money).toBe(40);
      expect(debtor.properties).toEqual([17]);
      expect(debtor.isBankrupt).toBe(false);
      expect(next.properties.filter((property) => property.ownerId === 'p1').map((property) => property.tileIndex))
        .toEqual([17]);
    });

    it('declares bankruptcy when selling every property cannot clear the debt', () => {
      gameState.players[1] = { ...gameState.players[1], money: -500, properties: [1, 2] };
      gameState.properties = gameState.properties.map((property) =>
        [1, 2].includes(property.tileIndex) ? { ...property, ownerId: 'p2' } : property
      );
      gameState.turnPhase = 'END_TURN';

      const debtor = endTurn(gameState).players[1];

      expect(debtor.isBankrupt).toBe(true);
      expect(debtor.properties).toEqual([]);
    });
  });

  describe('payBail & Jail Auto-Release', () => {
    it('should release player from jail and deduct bail cost', () => {
      gameState.players[0].isInJail = true;
      gameState.players[0].jailTurns = 1;
      gameState.turnPhase = 'JAIL_DECISION';

      const newState = payBail(gameState);
      const player = getCurrentPlayer(newState);

      expect(player.isInJail).toBe(false);
      expect(player.jailTurns).toBe(0);
      expect(player.money).toBe(STARTING_MONEY - BAIL_COST);
    });

    it('rejects bail through the game service when the player cannot afford it', () => {
      gameState.id = 'game_BROKE_BAIL';
      gameState.players[0] = { ...gameState.players[0], isInJail: true, money: BAIL_COST - 1 };
      gameState.turnPhase = 'JAIL_DECISION';
      gameService.replaceState(gameState.id, gameState);

      try {
        expect(gameService.payBail(gameState.id)).toBeNull();
        expect(gameService.getGameSync(gameState.id)!.turnPhase).toBe('JAIL_DECISION');
      } finally {
        gameService.removeGame(gameState.id);
      }
    });

    it('should auto-release player from jail when startRollPhase sees jailTurns >= MAX_JAIL_TURNS', () => {
      gameState.players[0].isInJail = true;
      gameState.players[0].jailTurns = 2; // MAX_JAIL_TURNS = 2

      const newState = startRollPhase(gameState);
      const player = getCurrentPlayer(newState);

      expect(player.isInJail).toBe(false);
      expect(player.jailTurns).toBe(0);
      expect(newState.turnPhase).toBe('MOVING');
      expect(newState.currentChallenge).toBeNull();
    });
  });

  describe('calculateFinalScores', () => {
    it('should calculate scores for all players', () => {
      gameState.players.forEach((player, index) => { player.money = 1000 - index * 100; });

      const scores = calculateFinalScores(gameState);

      expect(scores).toHaveLength(4);
      expect(scores[0].rank).toBe(1);
      expect(scores[3].rank).toBe(4);
    });

    it('gives players with equal net worth the same rank', () => {
      gameState.players[0].money = 900;
      gameState.players[1].money = 900;
      gameState.players[2].money = 500;
      gameState.players[3].money = 100;

      const scores = calculateFinalScores(gameState);

      expect(scores.map((score) => score.rank)).toEqual([1, 1, 3, 4]);
    });

    it('should rank by net worth (cash + property value)', () => {
      // Give player 1 extra money
      gameState.players[0].money = 2000;

      const scores = calculateFinalScores(gameState);
      const aliceScore = scores.find((s) => s.playerId === 'p1')!;

      expect(aliceScore.rank).toBe(1);
      expect(aliceScore.netWorth).toBeGreaterThanOrEqual(2000);
    });
  });

  describe('property actions', () => {
    it('still offers the deed when the landing player cannot afford list price', () => {
      const landed: GameState = {
        ...gameState,
        turnPhase: 'RESOLVE_TILE',
        players: gameState.players.map((player, index) => index === 0
          ? { ...player, position: 1, money: 0 }
          : player),
      };

      const offered = resolveTileEvent(landed);

      expect(offered.turnPhase).toBe('BUY_DECISION');
      expect(offered.pendingTileEvent?.tileIndex).toBe(1);
    });

    it('allows only one bank offer attempt for the same deed', () => {
      const offered: GameState = {
        ...gameState,
        turnPhase: 'BUY_DECISION',
        pendingTileEvent: {
          type: 'PROPERTY',
          tileIndex: 1,
          tileName: 'Tambah Alley',
          propertyPrice: 80,
        },
      };

      const challenge = startSmartBuyChallenge(offered);
      const answered = processSmartBuyAnswer(
        challenge,
        challenge.currentChallenge!.correctIndex,
        1_000
      ).newState;

      expect(answered.turnPhase).toBe('BUY_DECISION');
      expect(answered.pendingTileEvent?.bankOfferAttempted).toBe(true);
      expect(startSmartBuyChallenge(answered)).toBe(answered);
    });

    it('records a Smart Buy fingerprint as soon as the question is issued', () => {
      const offered: GameState = {
        ...gameState,
        turnPhase: 'BUY_DECISION',
        pendingTileEvent: {
          type: 'PROPERTY',
          tileIndex: 1,
          tileName: 'Tambah Alley',
          propertyPrice: 80,
        },
      };

      const challenged = startSmartBuyChallenge(offered);

      expect(challenged.players[0].recentQuestionFingerprints).toEqual([
        challenged.currentChallenge!.fingerprint,
      ]);
      expect(challenged.players[0].recentIssuedSkills).toEqual([challenged.currentChallenge!.skillName]);
      expect(challenged.players[0].lastQuestionDifficulty[challenged.currentChallenge!.skillName]).toBe(
        challenged.currentChallenge!.difficulty
      );
      expect(challenged.players.slice(1).map((player) => player.recentIssuedSkills)).toEqual([[], [], []]);

      const answered = processSmartBuyAnswer(
        challenged,
        challenged.currentChallenge!.correctIndex,
        1_000
      ).newState;
      expect(answered.players[0].recentQuestionFingerprints).toEqual([
        challenged.currentChallenge!.fingerprint,
      ]);
    });

    it('keeps only the eight most recently issued fingerprints', () => {
      const offered: GameState = {
        ...gameState,
        turnPhase: 'BUY_DECISION',
        pendingTileEvent: {
          type: 'PROPERTY',
          tileIndex: 1,
          tileName: 'Tambah Alley',
          propertyPrice: 80,
        },
      };

      const afterNineIssues = Array.from({ length: 9 }).reduce<GameState>(
        (state) => startSmartBuyChallenge(state),
        offered
      );

      expect(afterNineIssues.players[0].recentQuestionFingerprints).toHaveLength(8);
      expect(afterNineIssues.players[0].recentIssuedSkills).toHaveLength(8);
      expect(afterNineIssues.players[0].recentQuestionFingerprints.at(-1)).toBe(
        afterNineIssues.currentChallenge!.fingerprint
      );
    });

    it('uses each player\'s own skill history and difficulty without changing other learners', () => {
      const firstHistory: SkillName[] = [
        'Addition', 'Multiplication', 'Division', 'Addition',
        'Multiplication', 'Division', 'Addition', 'Multiplication',
      ];
      const secondHistory: SkillName[] = [
        'Subtraction', 'Multiplication', 'Division', 'Subtraction',
        'Multiplication', 'Division', 'Subtraction', 'Multiplication',
      ];
      const offered: GameState = {
        ...gameState,
        turnPhase: 'BUY_DECISION',
        pendingTileEvent: {
          type: 'PROPERTY', tileIndex: 1, tileName: 'Tambah Alley', propertyPrice: 80,
        },
        players: gameState.players.map((player, index) => ({
          ...player,
          masteryStates: Object.fromEntries(SKILL_NAMES.map((skill) => [skill, 0.9])),
          skillAttempts: Object.fromEntries(SKILL_NAMES.map((skill) => [skill, 10])),
          recentIssuedSkills: index === 0 ? firstHistory : index === 1 ? secondHistory : [],
          lastQuestionDifficulty: index === 0 ? { Subtraction: 1 } : { Addition: 3 },
        })),
      };

      const first = startSmartBuyChallenge(offered);
      expect(first.currentChallenge?.skillName).toBe('Subtraction');
      expect(first.currentChallenge?.difficulty).toBe(2);
      expect(first.players[1]).toEqual(offered.players[1]);
      expect(offered.players[0].recentIssuedSkills).toEqual(firstHistory);

      const second = startSmartBuyChallenge({ ...offered, currentPlayerIndex: 1 });
      expect(second.currentChallenge?.skillName).toBe('Addition');
      expect(second.currentChallenge?.difficulty).toBe(3);
      expect(second.players[0]).toEqual(offered.players[0]);
    });

    it('normalizes legacy restored histories before issuing a Smart Buy question', () => {
      const gameId = 'legacy-question-history';
      const legacyState = {
        ...gameState,
        turnPhase: 'BUY_DECISION' as const,
        pendingTileEvent: {
          type: 'PROPERTY' as const,
          tileIndex: 1,
          tileName: 'Tambah Alley',
          propertyPrice: 80,
        },
        players: gameState.players.map(({
          recentQuestionFingerprints: _history,
          recentIssuedSkills: _skills,
          lastQuestionDifficulty: _tiers,
          ...player
        }) => player),
      } as unknown as GameState;

      try {
        gameService.replaceState(gameId, legacyState);
        expect(gameService.getGameSync(gameId)!.players.map((player) => player.recentQuestionFingerprints)).toEqual([
          [], [], [], [],
        ]);
        expect(gameService.getGameSync(gameId)!.players.map((player) => player.recentIssuedSkills)).toEqual([
          [], [], [], [],
        ]);
        expect(gameService.getGameSync(gameId)!.players.map((player) => player.lastQuestionDifficulty)).toEqual([
          {}, {}, {}, {},
        ]);

        const issued = gameService.startSmartBuy(gameId)!;
        expect(issued.players[0].recentQuestionFingerprints).toEqual([issued.currentChallenge!.fingerprint]);
      } finally {
        gameService.removeGame(gameId);
      }
    });

    it('defensively records a question when a legacy player reaches the engine directly', () => {
      const legacyState = {
        ...gameState,
        turnPhase: 'BUY_DECISION' as const,
        pendingTileEvent: {
          type: 'PROPERTY' as const,
          tileIndex: 1,
          tileName: 'Tambah Alley',
          propertyPrice: 80,
        },
        players: gameState.players.map(({
          recentQuestionFingerprints: _history,
          recentIssuedSkills: _skills,
          lastQuestionDifficulty: _tiers,
          ...player
        }) => player),
      } as unknown as GameState;

      const issued = startSmartBuyChallenge(legacyState);

      expect(issued.players[0].recentQuestionFingerprints).toEqual([issued.currentChallenge!.fingerprint]);
    });

    it('shows a math card before issuing its question, so the timer starts after the reveal', () => {
      const drawn = resolveTileEvent({
        ...gameState,
        turnPhase: 'RESOLVE_TILE',
        challengeCardDeck: [8],
        challengeCardIndex: 0,
        players: gameState.players.map((player, index) => index === 0 ? { ...player, position: 3 } : player),
      });

      expect(drawn.turnPhase).toBe('CARD_DRAW');
      expect(drawn.currentChallenge).toBeNull();
      expect(drawn.pendingTileEvent?.card?.isMathCard).toBe(true);
      expect(drawn.players[0].recentQuestionFingerprints).toEqual(gameState.players[0].recentQuestionFingerprints);

      const asked = acknowledgeCard(drawn);
      expect(asked.turnPhase).toBe('CARD_MATH_CHALLENGE');
      expect(asked.currentChallenge?.context).toBe('CHALLENGE_CARD');
      expect(asked.pendingTileEvent?.card?.id).toBe(8);
      expect(asked.players[0].recentQuestionFingerprints).toContain(asked.currentChallenge!.fingerprint);
    });

    it('applies a luck card only after it has been shown', () => {
      const drawn = resolveTileEvent({
        ...gameState,
        turnPhase: 'RESOLVE_TILE',
        challengeCardDeck: [1],
        challengeCardIndex: 0,
        players: gameState.players.map((player, index) => index === 0 ? { ...player, position: 3 } : player),
      });
      const before = drawn.players[0].money;

      expect(drawn.turnPhase).toBe('CARD_DRAW');
      const done = acknowledgeCard(drawn);
      expect(done.players[0].money).toBe(before + 80);
      expect(done.turnPhase).toBe('END_TURN');
      expect(done.pendingTileEvent).toBeNull();
    });

    it('does not repeat a luck effect from a snapshot saved before cards waited', () => {
      const legacy: GameState = {
        ...gameState,
        turnPhase: 'CARD_DRAW',
        pendingTileEvent: { type: 'CHALLENGE_CARD', tileIndex: 0, tileName: 'Challenge Card', card: getCardById(1)! },
      };
      expect(acknowledgeCard(legacy).players[0].money).toBe(gameState.players[0].money);
    });

    it('records a Challenge Card fingerprint once at issue time, not answer time', () => {
      const card = acknowledgeCard(resolveTileEvent({
        ...gameState,
        turnPhase: 'RESOLVE_TILE',
        challengeCardDeck: [8],
        challengeCardIndex: 0,
        players: gameState.players.map((player, index) => index === 0 ? { ...player, position: 3 } : player),
      }));
      const history = card.players[0].recentQuestionFingerprints;

      expect(history).toEqual([card.currentChallenge!.fingerprint]);
      const answered = processCardChallengeAnswer(card, card.currentChallenge!.correctIndex, 1_000).newState;
      expect(answered.players[0].recentQuestionFingerprints).toEqual(history);
    });

    it('records a Jail Escape fingerprint once at issue time, not answer time', () => {
      const challenge = startJailMathEscape({
        ...gameState,
        turnPhase: 'JAIL_DECISION',
        players: gameState.players.map((player, index) => index === 0 ? { ...player, isInJail: true } : player),
      });
      const history = challenge.players[0].recentQuestionFingerprints;

      expect(history).toEqual([challenge.currentChallenge!.fingerprint]);
      const answered = processJailEscapeAnswer(challenge, challenge.currentChallenge!.correctIndex, 1_000).newState;
      expect(answered.players[0].recentQuestionFingerprints).toEqual(history);
    });

    it('leaves a declined property unowned and ends the landing decision', () => {
      const offered: GameState = {
        ...gameState,
        turnPhase: 'BUY_DECISION',
        pendingTileEvent: {
          type: 'PROPERTY',
          tileIndex: 1,
          tileName: 'Tambah Alley',
          propertyPrice: 80,
        },
      };

      const next = skipBuy(offered);

      expect(next.turnPhase).toBe('END_TURN');
      expect(next.properties.find((property) => property.tileIndex === offered.pendingTileEvent!.tileIndex)?.ownerId).toBeNull();
      expect(next.pendingTileEvent).toBeNull();
    });

    it('does not change a turn that is not awaiting a purchase decision', () => {
      expect(skipBuy(gameState)).toBe(gameState);
    });

    it('builds a house only after completing the colour set', () => {
      const owned: GameState = {
        ...gameState,
        turnPhase: 'END_TURN',
        players: gameState.players.map((player, index) => index === 0
          ? { ...player, properties: [1, 2] }
          : player),
        properties: gameState.properties.map((property) => [1, 2].includes(property.tileIndex)
          ? { ...property, ownerId: 'p1' }
          : property),
      };

      const built = buildHouse(owned, 1);
      expect(built.properties.find((property) => property.tileIndex === 1)?.isLeveledUp).toBe(true);
      expect(built.players[0].money).toBe(STARTING_MONEY - 40);

      const incomplete = { ...owned, players: owned.players.map((player, index) => index === 0
        ? { ...player, properties: [1] }
        : player) };
      expect(buildHouse(incomplete, 1)).toBe(incomplete);
    });

    it('keeps direct house building and free level-up tokens', () => {
      const propertyIndex = 1;
      const next = buildHouse(buildableState({ hasLevelUpToken: true }), propertyIndex);

      expect(next.properties.find((property) => property.tileIndex === propertyIndex)?.isLeveledUp).toBe(true);
      expect(currentPlayer(next).hasLevelUpToken).toBe(false);
    });

    it.each(['ROLL_CHALLENGE', 'LEVEL_UP_OFFER', 'LEVEL_UP_CHALLENGE'] as const)(
      'restores legacy %s games into an end-turn state',
      (turnPhase) => {
        const gameId = `legacy-${turnPhase}`;
        const legacyState = {
          ...readyState(),
          turnPhase,
          currentChallenge: { id: 'obsolete' },
          pendingTileEvent: { type: 'PROPERTY', tileIndex: 1, tileName: 'Tambah Alley' },
          phaseDeadline: 100,
          phaseDeadlineFor: turnPhase,
        } as unknown as GameState;

        try {
          const restored = gameService.replaceState(gameId, legacyState);

          expect(restored.turnPhase).toBe('END_TURN');
          expect(restored.currentChallenge).toBeNull();
          expect(restored.pendingTileEvent).toBeNull();
          expect(restored.phaseDeadline).toBeNull();
          expect(restored.phaseDeadlineFor).toBeNull();
        } finally {
          gameService.removeGame(gameId);
        }
      }
    );
  });
});
