// The real rules, in the shape the handler takes them. Tests pass a fake in its place.

import { applyCommand, createGame, nextBotMove, viewFor } from '@dykm/engine';
import type { Engine } from './handler.js';

export const engine: Engine = { createGame, applyCommand, viewFor, nextBotMove };
