// VIDI X Router Emulator — a touchscreen demo with simulated client records.
// It does not connect to Wi-Fi, scan networks, or read real router clients.
/*
 * Display configuration adapted from VIDI X v1.1 Demo.
 * Copyright (c) 2026 VIDI X
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
#define LGFX_USE_V1
#include <Arduino.h>
#include <LovyanGFX.hpp>

#define BTN_UP_DOWN 35
#define BTN_A       32
#define BTN_B       33

#define DEVICE_COUNT 6
#define COLOR_BG        0x0842
#define COLOR_HEADER    0x112A
#define COLOR_PANEL     0x18E3
#define COLOR_SELECTED  0x2A6B
#define COLOR_ROW       0x10A3
#define COLOR_RULE      0x39C7
#define COLOR_WHITE     0xFFFF
#define COLOR_CYAN      0x07FF
#define COLOR_GREEN     0x07E0
#define COLOR_YELLOW    0xFFE0
#define COLOR_MUTED     0xBDF7

// LovyanGFX VIDI X v1.1 ILI9341 + shared-SPI XPT2046 touchscreen.
class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ILI9341 panel;
  lgfx::Bus_SPI bus;
  lgfx::Touch_XPT2046 touch;

public:
  LGFX(void) {
    {
      auto cfg = bus.config();
      cfg.spi_host = VSPI_HOST;
      cfg.spi_mode = 0;
      cfg.freq_write = 40000000;
      cfg.freq_read = 16000000;
      cfg.spi_3wire = true;
      cfg.use_lock = true;
      cfg.dma_channel = 1;
      cfg.pin_sclk = 18;
      cfg.pin_mosi = 23;
      cfg.pin_miso = 19;
      cfg.pin_dc = 21;
      bus.config(cfg);
      panel.setBus(&bus);
    }
    {
      auto cfg = panel.config();
      cfg.pin_cs = 5;
      cfg.pin_rst = -1;
      cfg.pin_busy = -1;
      cfg.memory_width = 240;
      cfg.memory_height = 320;
      cfg.panel_width = 240;
      cfg.panel_height = 320;
      cfg.offset_x = 0;
      cfg.offset_y = 0;
      cfg.offset_rotation = 1;
      cfg.dummy_read_pixel = 8;
      cfg.dummy_read_bits = 1;
      cfg.readable = true;
      cfg.invert = false;
      cfg.rgb_order = false;
      cfg.dlen_16bit = false;
      cfg.bus_shared = true;
      panel.config(cfg);
    }
    {
      auto cfg = touch.config();
      cfg.spi_host = VSPI_HOST;
      cfg.freq = 2500000;
      cfg.pin_sclk = 18;
      cfg.pin_mosi = 23;
      cfg.pin_miso = 19;
      cfg.pin_cs = 4;
      cfg.pin_int = -1; // Poll touch; GPIO 12 is a boot-strapping pin.
      cfg.bus_shared = true;
      cfg.offset_rotation = 0;
      // Rough starting limits; add one-time lcd.calibrateTouch(...) if needed.
      cfg.x_min = 200;
      cfg.x_max = 3900;
      cfg.y_min = 200;
      cfg.y_max = 3900;
      touch.config(cfg);
      panel.setTouch(&touch);
    }
    setPanel(&panel);
  }
};

LGFX lcd;

// These are deliberately fictional records for the router-emulation demo.
const char *DEVICE_TYPES[DEVICE_COUNT] = { "PC", "LAPTOP", "PHONE", "VIDI X", "NAS", "PRINTER" };
const char *DEVICE_NAMES[DEVICE_COUNT] = { "Desktop PC", "Workshop Laptop", "Android Phone", "VIDI X #1", "Media NAS", "WiFi Printer" };
const char *DEVICE_IPS[DEVICE_COUNT] = { "192.168.4.101", "192.168.4.102", "192.168.4.103", "192.168.4.104", "192.168.4.105", "192.168.4.106" };
const char *DEVICE_MACS[DEVICE_COUNT] = { "02:11:22:33:44:01", "02:11:22:33:44:02", "02:11:22:33:44:03", "02:11:22:33:44:04", "02:11:22:33:44:05", "02:11:22:33:44:06" };
const char *DEVICE_LINKS[DEVICE_COUNT] = { "5 GHz Wi-Fi", "5 GHz Wi-Fi", "2.4 GHz Wi-Fi", "2.4 GHz Wi-Fi", "Ethernet", "2.4 GHz Wi-Fi" };
const char *DEVICE_RSSI[DEVICE_COUNT] = { "-42 dBm", "-55 dBm", "-61 dBm", "-48 dBm", "Wired", "-70 dBm" };
const char *DEVICE_TRAFFIC[DEVICE_COUNT] = { "12.4 Mbps", "3.1 Mbps", "0.8 Mbps", "0.2 Mbps", "28.0 Mbps", "Idle" };

int selectedDevice = 0;
bool showingDetails = false;
bool wasTouchPressed = false;
int previousA = HIGH;
int previousB = HIGH;
int lastDrawnScreen = -1;
int lastDrawnDevice = -1;
unsigned long nextNavigationAt = 0;

void printAt(int x, int y, uint16_t foreground, uint16_t background, const char *text) {
  lcd.setTextColor(foreground, background);
  lcd.setCursor(x, y);
  lcd.print(text);
}

void drawDeviceList() {
  lcd.fillScreen(COLOR_BG);
  lcd.fillRect(0, 0, 320, 23, COLOR_HEADER);
  printAt(8, 6, COLOR_CYAN, COLOR_HEADER, "ROUTER EMULATOR");
  printAt(8, 28, COLOR_WHITE, COLOR_BG, "SSID: VIDI-X-LAB   ROUTER: 192.168.4.1");
  printAt(8, 40, COLOR_MUTED, COLOR_BG, "6 SIMULATED CLIENTS  |  TOUCH A ROW FOR INFO");

  for (int i = 0; i < DEVICE_COUNT; i++) {
    int y = 52 + i * 28;
    uint16_t rowColor = (i == selectedDevice) ? COLOR_SELECTED : ((i % 2) ? COLOR_ROW : COLOR_PANEL);
    lcd.fillRect(5, y, 310, 27, rowColor);
    lcd.fillRect(5, y + 26, 310, 1, COLOR_RULE);
    lcd.setTextColor((i == selectedDevice) ? COLOR_YELLOW : COLOR_CYAN, rowColor);
    lcd.setCursor(11, y + 2);
    lcd.printf("%d  ", i + 1);
    lcd.print(DEVICE_TYPES[i]);
    lcd.print("  ");
    lcd.print(DEVICE_NAMES[i]);
    lcd.setTextColor(COLOR_WHITE, rowColor);
    lcd.setCursor(30, y + 15);
    lcd.print(DEVICE_IPS[i]);
    lcd.setTextColor(COLOR_GREEN, rowColor);
    lcd.setCursor(220, y + 15);
    lcd.print("CONNECTED");
  }
  printAt(8, 226, COLOR_MUTED, COLOR_BG, "D-PAD SELECT  A OPEN  B BACK");
}

void drawDeviceDetails() {
  lcd.fillScreen(COLOR_BG);
  lcd.fillRect(0, 0, 320, 24, COLOR_HEADER);
  printAt(8, 6, COLOR_CYAN, COLOR_HEADER, "DEVICE DETAILS");
  lcd.fillRect(6, 30, 308, 27, COLOR_SELECTED);
  printAt(13, 38, COLOR_YELLOW, COLOR_SELECTED, DEVICE_NAMES[selectedDevice]);
  printAt(13, 66, COLOR_MUTED, COLOR_BG, "TYPE");
  printAt(124, 66, COLOR_WHITE, COLOR_BG, DEVICE_TYPES[selectedDevice]);
  printAt(13, 86, COLOR_MUTED, COLOR_BG, "IP ADDRESS");
  printAt(124, 86, COLOR_WHITE, COLOR_BG, DEVICE_IPS[selectedDevice]);
  printAt(13, 106, COLOR_MUTED, COLOR_BG, "MAC ADDRESS");
  printAt(124, 106, COLOR_WHITE, COLOR_BG, DEVICE_MACS[selectedDevice]);
  printAt(13, 126, COLOR_MUTED, COLOR_BG, "LINK");
  printAt(124, 126, COLOR_WHITE, COLOR_BG, DEVICE_LINKS[selectedDevice]);
  printAt(13, 146, COLOR_MUTED, COLOR_BG, "SIGNAL");
  printAt(124, 146, COLOR_WHITE, COLOR_BG, DEVICE_RSSI[selectedDevice]);
  printAt(13, 166, COLOR_MUTED, COLOR_BG, "TRAFFIC");
  printAt(124, 166, COLOR_WHITE, COLOR_BG, DEVICE_TRAFFIC[selectedDevice]);
  printAt(13, 186, COLOR_MUTED, COLOR_BG, "STATUS");
  printAt(124, 186, COLOR_GREEN, COLOR_BG, "CONNECTED (SIMULATED)");
  lcd.fillRect(8, 210, 118, 24, COLOR_SELECTED);
  printAt(19, 217, COLOR_WHITE, COLOR_SELECTED, "< BACK TO LIST");
  printAt(145, 221, COLOR_MUTED, COLOR_BG, "TAP BACK OR PRESS B");
}

void openSelectedDevice() {
  showingDetails = true;
  Serial.printf("[Router Emulator] Selected: %s (%s)\n", DEVICE_NAMES[selectedDevice], DEVICE_IPS[selectedDevice]);
}

void handleTouch(int x, int y) {
  if (showingDetails) {
    if (y >= 205 || y < 28) showingDetails = false;
    return;
  }

  if (y >= 52 && y < 220) {
    int index = (y - 52) / 28;
    if (index >= 0 && index < DEVICE_COUNT) {
      selectedDevice = index;
      openSelectedDevice();
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(BTN_UP_DOWN, INPUT);
  pinMode(BTN_A, INPUT_PULLUP);
  pinMode(BTN_B, INPUT_PULLUP);
  lcd.init();
  lcd.setRotation(0);
  lcd.setTextSize(1);
  Serial.println("[Router Emulator] Fictional router and six simulated clients; no Wi-Fi scan or network access.");
}

void loop() {
  bool changed = false;
  uint16_t touchX = 0;
  uint16_t touchY = 0;
  bool touchPressed = lcd.getTouch(&touchX, &touchY);
  if (touchPressed && !wasTouchPressed) {
    handleTouch(touchX, touchY);
    changed = true;
  }
  wasTouchPressed = touchPressed;

  int aNow = digitalRead(BTN_A);
  int bNow = digitalRead(BTN_B);
  if (aNow == LOW && previousA == HIGH && !showingDetails) {
    openSelectedDevice();
    changed = true;
  }
  if (bNow == LOW && previousB == HIGH && showingDetails) {
    showingDetails = false;
    changed = true;
  }
  previousA = aNow;
  previousB = bNow;

  unsigned long now = millis();
  int upDown = analogRead(BTN_UP_DOWN);
  int direction = 0;
  if (upDown > 3800) direction = -1;
  else if (upDown > 1500 && upDown < 2600) direction = 1;
  if (!showingDetails && direction != 0 && now >= nextNavigationAt) {
    selectedDevice = (selectedDevice + direction + DEVICE_COUNT) % DEVICE_COUNT;
    nextNavigationAt = now + 180;
    changed = true;
  }

  if (changed || lastDrawnScreen != (showingDetails ? 1 : 0) || lastDrawnDevice != selectedDevice) {
    if (showingDetails) drawDeviceDetails();
    else drawDeviceList();
    lastDrawnScreen = showingDetails ? 1 : 0;
    lastDrawnDevice = selectedDevice;
  }
  delay(20);
}
