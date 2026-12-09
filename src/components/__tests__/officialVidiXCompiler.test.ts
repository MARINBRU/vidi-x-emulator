// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OFFICIAL_VIDI_X_COMPILE_URL,
  submitToOfficialVidiXCompiler,
} from '../officialVidiXCompiler';

describe('official VIDI X compiler handoff', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('posts the hardware sketch and filename as a new-tab form submission', () => {
    let submittedForm: HTMLFormElement | null = null;
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
      submittedForm = this;
    });

    const sketch = 'void setup() {\n  Serial.begin(115200);\n}\n';
    submitToOfficialVidiXCompiler(sketch, 'My_Sketch.ino');

    expect(submittedForm).not.toBeNull();
    expect(submittedForm!.method).toBe('post');
    expect(submittedForm!.action).toBe(OFFICIAL_VIDI_X_COMPILE_URL);
    expect(submittedForm!.target).toBe('_blank');
    expect(new FormData(submittedForm!).get('code')).toBe(sketch);
    expect(new FormData(submittedForm!).get('filename')).toBe('My_Sketch.ino');
    expect(document.body.querySelector('form')).toBeNull();
  });
});
