export type VidiXLanguage = 'cpp' | 'python';
export type VidiXCompletionKind = 'function' | 'constant' | 'snippet' | 'module';

export interface VidiXCompletion {
  label: string;
  kind: VidiXCompletionKind;
  detail: string;
  documentation: string;
  insertText: string;
}

export const VIDI_X_CPP_COMPLETIONS: VidiXCompletion[] = [
  {
    label: 'VIDI X display setup',
    kind: 'snippet',
    detail: 'Initialize the built-in VIDI X LCD inside setup()',
    documentation: 'Uses the lcd object from the VIDI X LovyanGFX starter.',
    insertText: 'lcd.init();\nlcd.setRotation(0);\nlcd.setTextSize(1);',
  },
  {
    label: 'Serial.begin(115200)',
    kind: 'function',
    detail: 'Start the USB serial monitor',
    documentation: 'Use 115200 baud to match the emulator serial monitor.',
    insertText: 'Serial.begin(115200);',
  },
  {
    label: 'lcd.fillScreen(color)',
    kind: 'function',
    detail: 'Clear the VIDI X display',
    documentation: 'LovyanGFX fillScreen accepts a 16-bit RGB565 color.',
    insertText: 'lcd.fillScreen(${1:0x0000});',
  },
  {
    label: 'lcd.setCursor(x, y)',
    kind: 'function',
    detail: 'Set the display text cursor',
    documentation: 'The built-in screen is 320 × 240 pixels in landscape.',
    insertText: 'lcd.setCursor(${1:8}, ${2:8});',
  },
  {
    label: 'lcd.print(text)',
    kind: 'function',
    detail: 'Print text on the display',
    documentation: 'Use after lcd.setCursor() and setTextColor().',
    insertText: 'lcd.print(${1:"Hello, VIDI X!"});',
  },
  {
    label: 'lcd.getTouch(&x, &y)',
    kind: 'function',
    detail: 'Read the VIDI X touchscreen',
    documentation: 'Returns true when touched; x and y are screen coordinates.',
    insertText: 'uint16_t touchX = 0, touchY = 0;\nif (lcd.getTouch(&touchX, &touchY)) {\n\t$0\n}',
  },
  {
    label: 'VIDI X loop skeleton',
    kind: 'snippet',
    detail: 'Arduino setup() and loop() functions',
    documentation: 'Basic sketch structure for the VIDI X C++ simulator.',
    insertText: 'void setup() {\n\tSerial.begin(115200);\n\t$0\n}\n\nvoid loop() {\n\tdelay(16);\n}',
  },
  ...[
    ['BTN_LR', 'D-pad left/right analog ladder (GPIO 34)'],
    ['BTN_UD', 'D-pad up/down analog ladder (GPIO 35)'],
    ['BTN_A', 'Active-low A button (GPIO 32)'],
    ['BTN_B', 'Active-low B button (GPIO 33)'],
    ['SPEAKER_PIN', 'Speaker / IR receiver shared pin (GPIO 25)'],
    ['LED_PIN', 'RGB LED data pin (GPIO 26)'],
  ].map(([label, detail]) => ({
    label,
    kind: 'constant' as const,
    detail,
    documentation: 'VIDI X v1.1 board pin reference. Check switch/jumper configuration on hardware.',
    insertText: label,
  })),
];

export const VIDI_X_PYTHON_COMPLETIONS: VidiXCompletion[] = [
  {
    label: 'VIDI X display scene',
    kind: 'snippet',
    detail: 'Create a CircuitPython displayio scene',
    documentation: 'Uses the built-in VIDI X display and standard CircuitPython displayio APIs.',
    insertText: 'import board\nimport displayio\n\ndisplay = board.DISPLAY\nscene = displayio.Group()\ndisplay.root_group = scene\n$0',
  },
  {
    label: 'VIDI X button A',
    kind: 'snippet',
    detail: 'Configure the active-low A button',
    documentation: 'A and B share VIDIIC pins when an I2C device is connected.',
    insertText: 'button_a = digitalio.DigitalInOut(board.BTN_A)\nbutton_a.switch_to_input(pull=digitalio.Pull.UP)\n$0',
  },
  {
    label: 'VIDI X analog D-pad',
    kind: 'snippet',
    detail: 'Read the up/down analog button ladder',
    documentation: 'CircuitPython analog reads scale to 0–65535. Calibrate thresholds on hardware.',
    insertText: 'up_down = analogio.AnalogIn(board.BTN_UP_DOWN)\nif up_down.value > 60000:\n\t$0  # Up\nelif 25000 < up_down.value < 45000:\n\tpass  # Down',
  },
  {
    label: 'displayio.TileGrid',
    kind: 'function',
    detail: 'Draw a bitmap or font on a displayio.Group',
    documentation: 'TileGrids are positioned in screen pixels and appended to a Group.',
    insertText: 'displayio.TileGrid(${1:bitmap}, pixel_shader=${2:palette})',
  },
  {
    label: 'time.sleep(seconds)',
    kind: 'function',
    detail: 'Pause briefly and yield to the CircuitPython scheduler',
    documentation: 'Short sleeps keep the VIDI X UI responsive.',
    insertText: 'time.sleep(${1:0.025})',
  },
  {
    label: 'touch.get_coordinates()',
    kind: 'function',
    detail: 'Read optional XPT2046 touchscreen coordinates',
    documentation: 'Touch support depends on a compatible driver and shared-SPI setup.',
    insertText: 'x, y = touch.get_coordinates()\nif x is not None and y is not None:\n\t$0',
  },
  ...[
    ['board.DISPLAY', 'Built-in 320 × 240 ILI9341 display'],
    ['board.VIDIIC()', 'External I2C bus (SDA 33, SCL 32)'],
    ['board.BTN_A', 'Active-low action button A (GPIO 32)'],
    ['board.BTN_B', 'Active-low action button B (GPIO 33)'],
    ['board.BTN_UP_DOWN', 'Analog D-pad up/down ladder (GPIO 35)'],
    ['board.BTN_L_R', 'Analog D-pad left/right ladder (GPIO 34)'],
    ['board.TOUCH_CS', 'XPT2046 touchscreen chip select (GPIO 4)'],
  ].map(([label, detail]) => ({
    label,
    kind: label.startsWith('board.') ? 'constant' as const : 'module' as const,
    detail,
    documentation: 'VIDI X CircuitPython board module.',
    insertText: label,
  })),
];

export function getVidiXCompletions(language: VidiXLanguage): readonly VidiXCompletion[] {
  return language === 'python' ? VIDI_X_PYTHON_COMPLETIONS : VIDI_X_CPP_COMPLETIONS;
}
