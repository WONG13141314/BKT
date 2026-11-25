import {
  ACCESS_KEY_ALPHABET,
  createParticipantsSchema,
  groupCode,
  groupSizes,
  nextStudyStep,
  type StudyFacts,
  newAccessKey,
  participantCode,
  participantSignInSchema,
  requiredSeats,
  screenName,
  studySeatProblem,
  studySettingsSchema,
  type StudySettings,
} from '../study';

const settings = (overrides: Partial<StudySettings> = {}): StudySettings => ({
  mode: 'MULTI', groupCode: 'G01', groupSize: 4, session: 1, orderPosition: 1, ...overrides,
});

describe('study codes', () => {
  it('numbers participants P001… and groups G01…', () => {
    expect(participantCode(1)).toBe('P001');
    expect(participantCode(120)).toBe('P120');
    // The code grows instead of being cut when a study passes 999 pupils.
    expect(participantCode(1000)).toBe('P1000');
    expect(groupCode(7)).toBe('G07');
    expect(groupCode(30)).toBe('G30');
  });

  it('makes card keys from characters that are easy to tell apart', () => {
    for (let i = 0; i < 200; i++) {
      const key = newAccessKey();
      expect(key).toHaveLength(4);
      for (const character of key) expect(ACCESS_KEY_ALPHABET).toContain(character);
      expect(key).not.toMatch(/[IO01]/);
    }
  });

  it('accepts a card typed in lower case with spaces around it', () => {
    expect(participantSignInSchema.parse({ code: ' p012 ', key: ' k7qd ' })).toEqual({ code: 'P012', key: 'K7QD' });
    expect(participantSignInSchema.safeParse({ code: 'hana', key: 'K7QD' }).success).toBe(false);
    expect(participantSignInSchema.safeParse({ code: 'P012', key: 'K7' }).success).toBe(false);
  });

  it('creates participants for Years 4 to 6 only, a class or two at a time', () => {
    expect(createParticipantsSchema.safeParse({ count: 32, yearGroup: 5 }).success).toBe(true);
    expect(createParticipantsSchema.safeParse({ count: 32, yearGroup: 3 }).success).toBe(false);
    expect(createParticipantsSchema.safeParse({ count: 0, yearGroup: 4 }).success).toBe(false);
    expect(createParticipantsSchema.safeParse({ count: 500, yearGroup: 4 }).success).toBe(false);
  });
});

describe('names typed by pupils', () => {
  it('tidies a typed name for the screen', () => {
    expect(screenName('  Aina   Sofea ', 'P012')).toBe('Aina Sofea');
    expect(screenName('A very long name that keeps going', 'P012')).toHaveLength(16);
  });

  it('falls back to the code when nothing usable was typed', () => {
    expect(screenName(undefined, 'P012')).toBe('P012');
    expect(screenName('', 'P012')).toBe('P012');
    expect(screenName('A', 'P012')).toBe('P012');
    expect(screenName(42, 'P012')).toBe('P012');
  });
});

describe('study room settings', () => {
  it('accepts groups of four or three, never two', () => {
    expect(studySettingsSchema.safeParse(settings({ groupSize: 4 })).success).toBe(true);
    expect(studySettingsSchema.safeParse(settings({ groupSize: 3 })).success).toBe(true);
    expect(studySettingsSchema.safeParse({ ...settings(), groupSize: 2 }).success).toBe(false);
    expect(studySettingsSchema.safeParse({ ...settings(), groupSize: 5 }).success).toBe(false);
  });

  it('refuses a setting that is missing or malformed', () => {
    expect(studySettingsSchema.safeParse({ ...settings(), mode: 'DUEL' }).success).toBe(false);
    expect(studySettingsSchema.safeParse({ ...settings(), groupCode: 'group one' }).success).toBe(false);
    expect(studySettingsSchema.safeParse({ ...settings(), orderPosition: 3 }).success).toBe(false);
    expect(studySettingsSchema.safeParse({ ...settings(), session: 0 }).success).toBe(false);
    expect(studySettingsSchema.safeParse({ mode: 'SOLO' }).success).toBe(false);
  });
});

describe('splitting a class into groups', () => {
  it('uses fours, and threes when the class does not divide by four', () => {
    expect(groupSizes(8)).toEqual([4, 4]);
    expect(groupSizes(7)).toEqual([4, 3]);
    expect(groupSizes(6)).toEqual([3, 3]);
    expect(groupSizes(9)).toEqual([3, 3, 3]);
    expect(groupSizes(30)).toEqual([4, 4, 4, 4, 4, 4, 3, 3]);
    expect(groupSizes(3)).toEqual([3]);
  });

  it('never makes a group of two, and says when no split exists', () => {
    for (let count = 0; count <= 200; count++) {
      const sizes = groupSizes(count);
      if ([0, 1, 2, 5].includes(count)) {
        expect(sizes).toBeNull();
        continue;
      }
      expect(sizes!.reduce((sum, size) => sum + size, 0)).toBe(count);
      expect(sizes!.every((size) => size === 3 || size === 4)).toBe(true);
      // No more threes than needed.
      expect(sizes!.filter((size) => size === 3).length).toBeLessThanOrEqual(3);
    }
  });
});

describe('a pupil’s next step', () => {
  const facts = (overrides: Partial<StudyFacts> = {}): StudyFacts => ({
    participantCode: 'P002', trained: true,
    group: { code: 'G01', session: 2, firstMode: 'SOLO', members: ['P001', 'P002', 'P003', 'P004'], trainedCount: 4 },
    finishedPositions: [], roomCodes: {}, ...overrides,
  });

  it('starts with the training round', () => {
    expect(nextStudyStep(facts({ trained: false }))).toEqual({ step: 'TRAINING' });
  });

  it('waits for the teacher when the pupil has no group, or a group of the wrong size', () => {
    expect(nextStudyStep(facts({ group: null }))).toEqual({ step: 'WAIT_TEACHER' });
    const two = facts();
    two.group!.members = ['P001', 'P002'];
    expect(nextStudyStep(two)).toEqual({ step: 'WAIT_TEACHER' });
  });

  it('waits until the whole group has finished training', () => {
    const waiting = facts();
    waiting.group!.trainedCount = 3;
    expect(nextStudyStep(waiting)).toEqual({ step: 'WAIT_GROUP', ready: 3, size: 4 });
  });

  it('plays the group’s first mode first, then the other one, then is done', () => {
    expect(nextStudyStep(facts())).toEqual({
      step: 'GAME', isHost: true, roomCode: null,
      study: { mode: 'SOLO', groupCode: 'G01', groupSize: 4, session: 2, orderPosition: 1 },
    });
    expect(nextStudyStep(facts({ finishedPositions: [1] }))).toMatchObject({
      step: 'GAME', study: { mode: 'MULTI', orderPosition: 2 },
    });
    expect(nextStudyStep(facts({ finishedPositions: [1, 2] }))).toEqual({ step: 'DONE' });
  });

  it('lets one member open the classmates game and gives the others its room', () => {
    const multiFirst = (code: string, roomCodes: Record<number, string> = {}) => {
      const base = facts({ participantCode: code, roomCodes });
      base.group!.firstMode = 'MULTI';
      return nextStudyStep(base);
    };
    expect(multiFirst('P001')).toMatchObject({ step: 'GAME', isHost: true, roomCode: null, study: { mode: 'MULTI' } });
    expect(multiFirst('P003')).toMatchObject({ step: 'GAME', isHost: false, roomCode: null });
    expect(multiFirst('P003', { 1: 'ABC234' })).toMatchObject({ isHost: false, roomCode: 'ABC234' });
  });

  it('uses a group of three as it is', () => {
    const three = facts();
    three.group!.members = ['P001', 'P002', 'P003'];
    three.group!.trainedCount = 3;
    expect(nextStudyStep(three)).toMatchObject({ step: 'GAME', study: { groupSize: 3 } });
  });
});

describe('seats in a study game', () => {
  it('gives both modes the same number of opponents', () => {
    for (const groupSize of [3, 4] as const) {
      const solo = requiredSeats(settings({ mode: 'SOLO', groupSize }));
      const multi = requiredSeats(settings({ mode: 'MULTI', groupSize }));
      expect(solo).toEqual({ pupils: 1, bots: groupSize - 1 });
      expect(multi).toEqual({ pupils: groupSize, bots: 0 });
      // One pupil's opponents: the bots in SOLO, the other pupils in MULTI.
      expect(solo.bots).toBe(multi.pupils - 1);
    }
  });

  it('starts a single-player game only with one pupil and a full table of bots', () => {
    const solo = settings({ mode: 'SOLO', groupSize: 4 });
    expect(studySeatProblem(solo, 1, 3)).toBeNull();
    expect(studySeatProblem(solo, 1, 2)).toBe('This game needs 3 computer players.');
    expect(studySeatProblem(solo, 1, 0)).toBe('This game needs 3 computer players.');
    expect(studySeatProblem(solo, 2, 2)).toBe('A single-player study game has one pupil only.');
  });

  it('starts a classmates game only with the whole group and no bots', () => {
    const multi = settings({ mode: 'MULTI', groupSize: 3 });
    expect(studySeatProblem(multi, 3, 0)).toBeNull();
    expect(studySeatProblem(multi, 2, 0)).toBe('This game needs all 3 pupils in the group.');
    expect(studySeatProblem(multi, 2, 1)).toBe('A classmates study game has no computer players.');
  });
});
