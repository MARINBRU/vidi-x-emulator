export const OFFICIAL_VIDI_X_COMPILE_URL = 'https://code.vidi-x.org/compile';

/**
 * Submit an Arduino sketch through the same URL-encoded form used by the
 * official VIDI X compiler. Its response is an HTML page containing the
 * official compile report and ESP Web Tools upload button, so keep the result
 * in a new tab rather than trying to read it as JSON in this app.
 */
export function submitToOfficialVidiXCompiler(code: string, filename: string): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = OFFICIAL_VIDI_X_COMPILE_URL;
  form.target = '_blank';
  form.enctype = 'application/x-www-form-urlencoded';
  form.acceptCharset = 'UTF-8';
  form.hidden = true;

  const codeField = document.createElement('textarea');
  codeField.name = 'code';
  codeField.value = code;

  const filenameField = document.createElement('input');
  filenameField.type = 'hidden';
  filenameField.name = 'filename';
  filenameField.value = filename;

  form.append(codeField, filenameField);
  document.body.append(form);
  form.submit();
  form.remove();
}
