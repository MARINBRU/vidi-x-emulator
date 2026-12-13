import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEME_HINTS } from '../themes.js';

/**
 * The tests of the themes the visitor can pick.
 *
 * Lichess does not know every name. When the page asks for a theme that
 * does not exist, the puzzles come back at random and the filter of the
 * visitor is quietly ignored. These tests hold the names of the page to
 * the names that Lichess knows.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');

/**
 * The themes Lichess knows, with the names as they are written in
 * `translation/source/puzzleTheme.xml` of the source of Lichess.
 */
const LICHESS_THEMES = new Set([
  'advancedPawn', 'advantage', 'anastasiaMate', 'arabianMate', 'attackingF2F7',
  'attraction', 'backRankMate', 'balestraMate', 'bishopEndgame', 'blindSwineMate',
  'bodenMate', 'capturingDefender', 'castling', 'clearance', 'collinearMove',
  'cornerMate', 'crushing', 'defensiveMove', 'deflection', 'discoveredAttack',
  'discoveredCheck', 'doubleBishopMate', 'doubleCheck', 'dovetailMate', 'enPassant',
  'endgame', 'epauletteMate', 'equality', 'exposedKing', 'fork', 'hangingPiece',
  'hookMate', 'interference', 'intermezzo', 'killBoxMate', 'kingsideAttack',
  'knightEndgame', 'long', 'master', 'masterVsMaster', 'mate', 'mateIn1',
  'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5', 'middlegame', 'mix', 'morphysMate',
  'oneMove', 'opening', 'operaMate', 'pawnEndgame', 'pillsburysMate', 'pin',
  'promotion', 'queenEndgame', 'queenRookEndgame', 'queensideAttack',
  'quietMove', 'rookEndgame', 'sacrifice', 'short', 'skewer', 'smotheredMate',
  'superGM', 'swallowstailMate', 'trappedPiece', 'triangleMate',
  'underPromotion', 'veryLong', 'vukovicMate', 'xRayAttack', 'zugzwang',
]);

/** The themes the page offers, with the labels that go with them. */
function offeredThemes() {
  const block = html.match(/<select id="theme">([\s\S]*?)<\/select>/);
  expect(block).toBeTruthy();
  const options = [];
  for (const match of block[1].matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)) {
    options.push({ value: match[1], label: match[2] });
  }
  return options;
}

describe('the themes of the page', () => {
  it('offers a list of themes', () => {
    const options = offeredThemes();
    expect(options.length).toBeGreaterThan(10);
    // The first one is the one that asks for any theme.
    expect(options[0].value).toBe('');
  });

  it('offers only the themes Lichess knows', () => {
    for (const option of offeredThemes()) {
      if (option.value === '') continue;
      expect(LICHESS_THEMES.has(option.value), option.value).toBe(true);
    }
  });

  it('gives every theme it offers a hint', () => {
    for (const option of offeredThemes()) {
      if (option.value === '') continue;
      expect(THEME_HINTS[option.value], option.value).toBeTruthy();
    }
  });

  it('gives every hint the name of a theme Lichess knows', () => {
    for (const name of Object.keys(THEME_HINTS)) {
      expect(LICHESS_THEMES.has(name), name).toBe(true);
    }
  });
});
