import { describe, expect, it } from 'vitest';
import { compileSketchForEmulator } from '../../emulator/arduinoRuntime';
import { VidiXClusterManager } from '../../emulator/clusterManager';
import { getVidiXCompletions } from '../vidiXCompletions';

describe('VIDI X Code Studio build helpers', () => {
  it('compiles a VIDI X C++ sketch for the local emulator target', () => {
    const result = compileSketchForEmulator(`
void setup() {
  Serial.begin(115200);
}
void loop() {
  delay(16);
}
`);

    expect(result.language).toBe('cpp');
    expect(result.userFunctions).toEqual(expect.arrayContaining(['setup', 'loop']));
    expect(result.jsCode).toContain('async function setup');
  });

  it('compiles CircuitPython through the existing emulator transpiler', () => {
    const result = compileSketchForEmulator(`# VIDI X CircuitPython (.py)
import time
while True:
    time.sleep(0.05)
`);

    expect(result.language).toBe('python');
    expect(result.userFunctions).toEqual(expect.arrayContaining(['setup', 'loop']));
    expect(result.jsCode).toContain('async function setup');
  });

  it('reports malformed code and sketches without an emulator entry point', () => {
    expect(() => compileSketchForEmulator(`
void setup() {
  int value = ;
}
void loop() {}
`)).toThrow(/Generated emulator code is invalid/);

    expect(() => compileSketchForEmulator('int helper() { return 1; }')).toThrow(/must define void setup/);
  });

  it('offers language-specific VIDI X completions', () => {
    expect(getVidiXCompletions('cpp').map(({ label }) => label)).toContain('BTN_A');
    expect(getVidiXCompletions('cpp').map(({ label }) => label)).toContain('VIDI X loop skeleton');
    expect(getVidiXCompletions('python').map(({ label }) => label)).toContain('board.DISPLAY');
    expect(getVidiXCompletions('python').map(({ label }) => label)).toContain('VIDI X analog D-pad');
  });

  it('clears a stale emulator compile error when the source is rechecked', () => {
    const cluster = new VidiXClusterManager();
    const board = cluster.getBoards()[0];
    expect(board).toBeDefined();
    board!.state.compileError = 'previous error';

    cluster.clearCompileError(board!.state.id);

    expect(board!.state.compileError).toBeNull();
    cluster.stopBoard(board!.state.id);
  });
});
