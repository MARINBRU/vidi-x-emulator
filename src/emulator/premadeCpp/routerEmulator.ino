// VIDI X Router Emulator — physical C++ variant creates a real local Wi-Fi AP.
// Flash this sketch to a VIDI X to let a phone join the AP and open its local
// router page at http://192.168.4.1/. The browser simulator cannot broadcast Wi-Fi.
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
#include <WiFi.h>

#define BTN_UP_DOWN 35
#define BTN_A       32
#define BTN_B       33

#define COLOR_BG        0x0842
#define COLOR_HEADER    0x112A
#define COLOR_SELECTED  0x2A6B
#define COLOR_WHITE     0xFFFF
#define COLOR_CYAN      0x07FF
#define COLOR_GREEN     0x07E0
#define COLOR_YELLOW    0xFFE0
#define COLOR_MUTED     0xBDF7

// Demo credentials: change ROUTER_PASSWORD before using this AP outside a
// classroom or lab. The VIDI X provides a local network, not internet access.
const char *ROUTER_SSID = "VIDI-X-Router";
const char *ROUTER_PASSWORD = "vidix-demo";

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

int previousA = HIGH;
int previousB = HIGH;
bool showingDetails = false;
bool wasTouchPressed = false;
int lastDrawnScreen = -1;
int lastDrawnClientCount = -1;
unsigned long nextNavigationAt = 0;
unsigned long nextStatusRefreshAt = 0;

void printAt(int x, int y, uint16_t foreground, uint16_t background, const char *text) {
  lcd.setTextColor(foreground, background);
  lcd.setCursor(x, y);
  lcd.print(text);
}

void drawRouterDashboard(int clientCount) {
  lcd.fillScreen(COLOR_BG);
  lcd.fillRect(0, 0, 320, 23, COLOR_HEADER);
  printAt(8, 6, COLOR_CYAN, COLOR_HEADER, "VIDI X WI-FI ROUTER / AP");
  printAt(8, 32, COLOR_WHITE, COLOR_BG, "SSID: VIDI-X-Router");
  printAt(8, 51, COLOR_WHITE, COLOR_BG, "KEY: vidix-demo  (CHANGE IN SKETCH)");
  printAt(8, 70, COLOR_WHITE, COLOR_BG, "GATEWAY: 192.168.4.1");
  printAt(8, 96, COLOR_GREEN, COLOR_BG, "LIVE CONNECTED CLIENTS:");
  lcd.setTextColor(COLOR_YELLOW, COLOR_BG);
  lcd.setCursor(178, 96);
  lcd.printf("%d", clientCount);
  printAt(8, 122, COLOR_CYAN, COLOR_BG, "PHONE PORTAL:");
  printAt(8, 139, COLOR_WHITE, COLOR_BG, "http://192.168.4.1/");
  printAt(8, 171, COLOR_MUTED, COLOR_BG, "2.4 GHz WPA2 / LOCAL ONLY");
  printAt(8, 189, COLOR_MUTED, COLOR_BG, "NO INTERNET UPLINK");
  printAt(8, 226, COLOR_MUTED, COLOR_BG, "A DETAILS  B BACK  TOUCH TO OPEN");
}

void drawNetworkDetails(int clientCount) {
  lcd.fillScreen(COLOR_BG);
  lcd.fillRect(0, 0, 320, 24, COLOR_HEADER);
  printAt(8, 6, COLOR_CYAN, COLOR_HEADER, "LIVE NETWORK STATUS");
  printAt(13, 38, COLOR_MUTED, COLOR_BG, "SSID");
  printAt(124, 38, COLOR_WHITE, COLOR_BG, "VIDI-X-Router");
  printAt(13, 61, COLOR_MUTED, COLOR_BG, "SECURITY");
  printAt(124, 61, COLOR_WHITE, COLOR_BG, "WPA2 / 2.4 GHz");
  printAt(13, 84, COLOR_MUTED, COLOR_BG, "GATEWAY");
  printAt(124, 84, COLOR_WHITE, COLOR_BG, "192.168.4.1");
  printAt(13, 107, COLOR_MUTED, COLOR_BG, "CLIENTS");
  lcd.setTextColor(COLOR_GREEN, COLOR_BG);
  lcd.setCursor(124, 107);
  lcd.printf("%d connected", clientCount);
  printAt(13, 130, COLOR_MUTED, COLOR_BG, "PORTAL");
  printAt(124, 130, COLOR_WHITE, COLOR_BG, "http://192.168.4.1/");
  printAt(13, 153, COLOR_MUTED, COLOR_BG, "INTERNET");
  printAt(124, 153, COLOR_YELLOW, COLOR_BG, "Not provided");
  lcd.fillRect(8, 210, 118, 24, COLOR_SELECTED);
  printAt(19, 217, COLOR_WHITE, COLOR_SELECTED, "< BACK TO ROUTER");
  printAt(145, 221, COLOR_MUTED, COLOR_BG, "B OR TOUCH BACK");
}

// BEGIN VIDI X PHYSICAL ROUTER NETWORK
// This block is compiled on the ESP32. The browser emulator removes it because
// a JavaScript sketch cannot create a Wi-Fi access point or accept phone sockets.
#include <DNSServer.h>
#include <WebServer.h>

const uint16_t DNS_PORT = 53;
const IPAddress ROUTER_IP(192, 168, 4, 1);
const IPAddress ROUTER_SUBNET(255, 255, 255, 0);
DNSServer routerDns;
WebServer routerHttp(80);

const char ROUTER_PORTAL_PAGE[] = R"VIDIXHTML(
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#101827">
<title>VIDI X Local Router</title>
<style>
:root{color-scheme:dark;font:16px system-ui,sans-serif;background:#0b1220;color:#e6edf7}
body{max-width:620px;margin:0 auto;padding:24px}
header,section{border:1px solid #263650;background:#121c2c;border-radius:14px;padding:18px;margin:14px 0}
h1{font-size:1.35rem;margin:0 0 6px}.muted{color:#a8b8cd;font-size:.9rem}
.grid{display:grid;grid-template-columns:1fr auto;gap:12px 20px;align-items:center}
.value{font-weight:700;text-align:right}.count{font-size:2rem;color:#42e0a1}
.badge{display:inline-block;border:1px solid #4d6c8d;border-radius:999px;padding:4px 10px;font-size:.78rem}
footer{color:#a8b8cd;font-size:.82rem;line-height:1.5}
</style>
</head>
<body>
<header><span class="badge">VIDI X · LOCAL NETWORK</span><h1>Router status</h1>
<div class="muted">A real phone connected to this VIDI X access point can view this page.</div></header>
<section class="grid">
<span>Network name</span><span class="value" id="ssid">VIDI-X-Router</span>
<span>Gateway</span><span class="value" id="ip">192.168.4.1</span>
<span>Connected devices</span><span class="value count" id="clients">—</span>
<span>Uptime</span><span class="value" id="uptime">—</span>
</section>
<footer>This is an isolated local Wi-Fi network. It does not provide internet access or forward traffic to another router. If your phone reports “No internet,” choose to stay connected and open <b>http://192.168.4.1/</b>.</footer>
<script>
async function refreshStatus(){
  try{
    const response=await fetch('/api/status',{cache:'no-store'});
    if(!response.ok)throw new Error('status unavailable');
    const status=await response.json();
    document.getElementById('ssid').textContent=status.ssid;
    document.getElementById('ip').textContent=status.ip;
    document.getElementById('clients').textContent=status.connectedClients;
    document.getElementById('uptime').textContent=status.uptimeSeconds+' s';
  }catch(_error){document.getElementById('clients').textContent='offline';}
}
refreshStatus();setInterval(refreshStatus,2000);
</script>
</body>
</html>
)VIDIXHTML";

void sendRouterPortal() {
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "text/html; charset=utf-8", ROUTER_PORTAL_PAGE);
}

void redirectToRouterPortal() {
  routerHttp.sendHeader("Location", "http://192.168.4.1/", true);
  routerHttp.send(302, "text/plain", "Open the VIDI X router page at http://192.168.4.1/");
}

void sendRouterStatus() {
  String body;
  body.reserve(128);
  body += "{\"ssid\":\"";
  body += ROUTER_SSID;
  body += "\",\"ip\":\"";
  body += WiFi.softAPIP().toString();
  body += "\",\"connectedClients\":";
  body += String(WiFi.softAPgetStationNum());
  body += ",\"uptimeSeconds\":";
  body += String(millis() / 1000);
  body += "}";
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "application/json; charset=utf-8", body);
}

void startRouterNetwork() {
  WiFi.mode(WIFI_AP);
  const bool ipConfigured = WiFi.softAPConfig(ROUTER_IP, ROUTER_IP, ROUTER_SUBNET);
  const bool apStarted = WiFi.softAP(ROUTER_SSID, ROUTER_PASSWORD, 1, 0, 4);
  if (!ipConfigured || !apStarted) {
    Serial.println("[Router] Could not start the Wi-Fi access point.");
    return;
  }

  routerDns.start(DNS_PORT, "*", WiFi.softAPIP());
  routerHttp.on("/", sendRouterPortal);
  routerHttp.on("/api/status", sendRouterStatus);
  routerHttp.on("/generate_204", redirectToRouterPortal);
  routerHttp.on("/hotspot-detect.html", redirectToRouterPortal);
  routerHttp.on("/connecttest.txt", redirectToRouterPortal);
  routerHttp.on("/ncsi.txt", redirectToRouterPortal);
  routerHttp.onNotFound(redirectToRouterPortal);
  routerHttp.begin();

  Serial.printf("[Router] AP ready: %s at http://%s/\n",
                ROUTER_SSID, WiFi.softAPIP().toString().c_str());
}

void serviceRouterNetwork() {
  routerDns.processNextRequest();
  routerHttp.handleClient();
}
// END VIDI X PHYSICAL ROUTER NETWORK

void openNetworkDetails() {
  showingDetails = true;
  Serial.printf("[Router] Network details opened; %u client(s) connected.\n",
                (unsigned)WiFi.softAPgetStationNum());
}

void handleTouch(int x, int y) {
  if (x >= 320) return;
  if (showingDetails) {
    if (y >= 205 || y < 28) showingDetails = false;
    return;
  }
  if (y >= 52) openNetworkDetails();
}

void setup() {
  Serial.begin(115200);
  pinMode(BTN_UP_DOWN, INPUT);
  pinMode(BTN_A, INPUT_PULLUP);
  pinMode(BTN_B, INPUT_PULLUP);
  lcd.init();
  lcd.setRotation(0);
  lcd.setTextSize(1);

  // BEGIN VIDI X PHYSICAL ROUTER NETWORK
  startRouterNetwork();
  // END VIDI X PHYSICAL ROUTER NETWORK

  Serial.println("[Router] A physical VIDI X runs the AP; the browser simulator has no Wi-Fi radio.");
}

void loop() {
  // BEGIN VIDI X PHYSICAL ROUTER NETWORK
  serviceRouterNetwork();
  // END VIDI X PHYSICAL ROUTER NETWORK

  bool changed = false;
  uint16_t touchX = 0;
  uint16_t touchY = 0;
  const bool touchPressed = lcd.getTouch(&touchX, &touchY);
  if (touchPressed && !wasTouchPressed) {
    handleTouch(touchX, touchY);
    changed = true;
  }
  wasTouchPressed = touchPressed;

  const int aNow = digitalRead(BTN_A);
  const int bNow = digitalRead(BTN_B);
  if (aNow == LOW && previousA == HIGH && !showingDetails) {
    openNetworkDetails();
    changed = true;
  }
  if (bNow == LOW && previousB == HIGH && showingDetails) {
    showingDetails = false;
    changed = true;
  }
  previousA = aNow;
  previousB = bNow;

  const unsigned long now = millis();
  const int upDown = analogRead(BTN_UP_DOWN);
  int direction = 0;
  if (upDown > 3800) direction = -1;
  else if (upDown > 1500 && upDown < 2600) direction = 1;
  if (direction != 0 && now >= nextNavigationAt) {
    const bool nextDetails = direction < 0;
    if (nextDetails != showingDetails) {
      showingDetails = nextDetails;
      changed = true;
    }
    nextNavigationAt = now + 180;
  }

  const int clientCount = (int)WiFi.softAPgetStationNum();
  if (clientCount != lastDrawnClientCount || now >= nextStatusRefreshAt) {
    changed = true;
    nextStatusRefreshAt = now + 1000;
  }

  if (changed || lastDrawnScreen != (showingDetails ? 1 : 0)) {
    if (showingDetails) drawNetworkDetails(clientCount);
    else drawRouterDashboard(clientCount);
    lastDrawnScreen = showingDetails ? 1 : 0;
    lastDrawnClientCount = clientCount;
  }
  delay(20);
}
