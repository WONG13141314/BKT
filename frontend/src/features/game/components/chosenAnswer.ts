import { createContext } from 'react';

/**
 * The answer the pupil picked, shared by the question card with the verdict
 * stamped onto it, so a wrong pick can be named ("You chose 320").
 * Null when nothing was picked (time ran out) or outside a question card.
 */
export const ChosenAnswerContext = createContext<string | null>(null);
