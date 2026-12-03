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

// Connected-client summary shared between the on-board screen and the
// physical router block further down. Only the physical block can observe real
// Wi-Fi clients, so the browser simulator keeps this list empty.
struct RouterDeviceSummary {
  char ip[16];
  char mac[18];
  int rssi;
  char os[24];
};

const int ROUTER_MAX_CLIENTS = 4;
RouterDeviceSummary routerDeviceSummaries[ROUTER_MAX_CLIENTS] = {};
int routerDeviceSummaryCount = 0;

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

  // Real client details come from the physical router block; the browser
  // simulator has no radio, so this list stays empty there.
  if (routerDeviceSummaryCount > 0) {
    printAt(13, 172, COLOR_MUTED, COLOR_BG, "CLIENTS DETAIL");
    const int listed = routerDeviceSummaryCount < 2 ? routerDeviceSummaryCount : 2;
    for (int i = 0; i < listed; ++i) {
      char line[48];
      snprintf(line, sizeof(line), "%s %s", routerDeviceSummaries[i].ip, routerDeviceSummaries[i].mac);
      printAt(13, 186 + i * 12, COLOR_WHITE, COLOR_BG, line);
    }
  } else {
    printAt(13, 172, COLOR_MUTED, COLOR_BG, "NO CLIENT DETAILS YET");
  }

  lcd.fillRect(8, 210, 118, 24, COLOR_SELECTED);
  printAt(19, 217, COLOR_WHITE, COLOR_SELECTED, "< BACK TO ROUTER");
  printAt(145, 221, COLOR_MUTED, COLOR_BG, "B OR TOUCH BACK");
}

// BEGIN VIDI X PHYSICAL ROUTER NETWORK
// This block is compiled on the ESP32. The browser emulator removes it because
// a JavaScript sketch cannot create a Wi-Fi access point or accept phone sockets.
#include <DNSServer.h>
#include <WebServer.h>
#include <esp_idf_version.h>
#include <esp_wifi.h>
#if ESP_IDF_VERSION_MAJOR >= 5
#include <esp_wifi_ap_get_sta_list.h>
#elif ESP_IDF_VERSION_MAJOR > 4 || (ESP_IDF_VERSION_MAJOR == 4 && ESP_IDF_VERSION_MINOR >= 1)
#include <esp_netif_sta_list.h>
#else
#include <tcpip_adapter.h>
#endif
#include <string.h>

const uint16_t DNS_PORT = 53;
const IPAddress ROUTER_IP(192, 168, 4, 1);
const IPAddress ROUTER_SUBNET(255, 255, 255, 0);
DNSServer routerDns;
WebServer routerHttp(80);
unsigned long nextRouterSummaryRefreshAt = 0;

struct RouterStationDetails {
  IPAddress ip;
  char mac[18];
  int rssi;
};

struct RouterClientProfile {
  bool active;
  String ip;
  String os;
};

RouterClientProfile routerClientProfiles[ROUTER_MAX_CLIENTS] = {};

void formatRouterMac(const uint8_t *mac, char *output, size_t outputSize) {
  snprintf(output, outputSize, "%02X:%02X:%02X:%02X:%02X:%02X",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

// Reads the stations associated with the access point. MAC address and signal
// come from the Wi-Fi driver; the IPv4 address comes from the DHCP server
// lease table, so it only appears once a client has taken a lease.
int readRouterStations(RouterStationDetails *stations, int capacity) {
  wifi_sta_list_t wifiStations = {};
  if (esp_wifi_ap_get_sta_list(&wifiStations) != ESP_OK) return 0;

  int stationCount = (int)wifiStations.num;
  if (stationCount < 0) stationCount = 0;
  if (stationCount > capacity) stationCount = capacity;
  for (int i = 0; i < stationCount; ++i) {
    stations[i].ip = IPAddress(0, 0, 0, 0);
    stations[i].rssi = wifiStations.sta[i].rssi;
    formatRouterMac(wifiStations.sta[i].mac, stations[i].mac, sizeof(stations[i].mac));
  }

#if ESP_IDF_VERSION_MAJOR >= 5
  wifi_sta_mac_ip_list_t ipStations = {};
  if (esp_wifi_ap_get_sta_list_with_ip(&wifiStations, &ipStations) == ESP_OK) {
    for (int i = 0; i < stationCount; ++i) {
      for (int j = 0; j < ipStations.num; ++j) {
        if (memcmp(wifiStations.sta[i].mac, ipStations.sta[j].mac, 6) == 0) {
          stations[i].ip = IPAddress((uint32_t)ipStations.sta[j].ip.addr);
          break;
        }
      }
    }
  }
#elif ESP_IDF_VERSION_MAJOR > 4 || (ESP_IDF_VERSION_MAJOR == 4 && ESP_IDF_VERSION_MINOR >= 1)
  esp_netif_sta_list_t ipStations = {};
  if (esp_netif_get_sta_list(&wifiStations, &ipStations) == ESP_OK) {
    for (int i = 0; i < stationCount; ++i) {
      for (int j = 0; j < ipStations.num; ++j) {
        if (memcmp(wifiStations.sta[i].mac, ipStations.sta[j].mac, 6) == 0) {
          stations[i].ip = IPAddress((uint32_t)ipStations.sta[j].ip.addr);
          break;
        }
      }
    }
  }
#else
  tcpip_adapter_sta_list_t ipStations = {};
  if (tcpip_adapter_get_sta_list(&wifiStations, &ipStations) == ESP_OK) {
    for (int i = 0; i < stationCount; ++i) {
      for (int j = 0; j < ipStations.num; ++j) {
        if (memcmp(wifiStations.sta[i].mac, ipStations.sta[j].mac, 6) == 0) {
          stations[i].ip = IPAddress((uint32_t)ipStations.sta[j].ip.addr);
          break;
        }
      }
    }
  }
#endif

  return stationCount;
}

// The operating system cannot be read from the Wi-Fi association itself, so it
// is derived from the browser request the device makes to this page. The label
// stays "Not reported" when a device never asks for the status page.
const char *identifyRouterClientOs(const String &userAgent) {
  if (userAgent.length() == 0) return "Not reported";
  if (userAgent.indexOf("iPhone") >= 0 || userAgent.indexOf("iPad") >= 0 ||
      userAgent.indexOf("iPod") >= 0) return "iOS / iPadOS";
  if (userAgent.indexOf("Android") >= 0) return "Android";
  if (userAgent.indexOf("CrOS") >= 0) return "ChromeOS";
  if (userAgent.indexOf("Windows NT") >= 0) return "Windows";
  if (userAgent.indexOf("Macintosh") >= 0 || userAgent.indexOf("Mac OS X") >= 0) return "macOS";
  if (userAgent.indexOf("Linux") >= 0) return "Linux";
  return "Unknown";
}

void updateRouterClientProfiles(const RouterStationDetails *stations, int stationCount) {
  for (int profileIndex = 0; profileIndex < ROUTER_MAX_CLIENTS; ++profileIndex) {
    if (!routerClientProfiles[profileIndex].active) continue;
    bool stillConnected = false;
    for (int stationIndex = 0; stationIndex < stationCount; ++stationIndex) {
      if (stations[stationIndex].ip.toString() == routerClientProfiles[profileIndex].ip) {
        stillConnected = true;
        break;
      }
    }
    if (!stillConnected) routerClientProfiles[profileIndex].active = false;
  }

  const String requestIp = routerHttp.client().remoteIP().toString();
  if (requestIp == "0.0.0.0") return;
  bool requestIsStation = false;
  for (int i = 0; i < stationCount; ++i) {
    if (stations[i].ip.toString() == requestIp) {
      requestIsStation = true;
      break;
    }
  }
  if (!requestIsStation) return;

  const char *detectedOs = identifyRouterClientOs(routerHttp.header("User-Agent"));
  if (strcmp(detectedOs, "Not reported") == 0) return;

  int profileIndex = -1;
  for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
    if (routerClientProfiles[i].active && routerClientProfiles[i].ip == requestIp) {
      profileIndex = i;
      break;
    }
  }
  if (profileIndex < 0) {
    for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
      if (!routerClientProfiles[i].active) {
        profileIndex = i;
        break;
      }
    }
  }
  if (profileIndex < 0) return;
  routerClientProfiles[profileIndex].active = true;
  routerClientProfiles[profileIndex].ip = requestIp;
  routerClientProfiles[profileIndex].os = detectedOs;
}

String routerClientOsForIp(const String &ip) {
  for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
    if (routerClientProfiles[i].active && routerClientProfiles[i].ip == ip) {
      return routerClientProfiles[i].os;
    }
  }
  return String("Not reported");
}

// Refreshes the shared summary so the on-board screen shows the same devices
// as the web page.
void refreshRouterDeviceSummaries(const RouterStationDetails *stations, int stationCount) {
  routerDeviceSummaryCount = stationCount;
  for (int i = 0; i < stationCount; ++i) {
    const String deviceIp = stations[i].ip.toString();
    const bool hasAddress = deviceIp != "0.0.0.0";
    snprintf(routerDeviceSummaries[i].ip, sizeof(routerDeviceSummaries[i].ip), "%s",
             hasAddress ? deviceIp.c_str() : "no IP yet");
    snprintf(routerDeviceSummaries[i].mac, sizeof(routerDeviceSummaries[i].mac), "%s", stations[i].mac);
    routerDeviceSummaries[i].rssi = stations[i].rssi;
    const String detectedOs = routerClientOsForIp(deviceIp);
    snprintf(routerDeviceSummaries[i].os, sizeof(routerDeviceSummaries[i].os), "%s", detectedOs.c_str());
  }
}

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
h1{font-size:1.35rem;margin:0 0 6px}h2{font-size:1.05rem;margin:0 0 12px}.muted{color:#a8b8cd;font-size:.9rem}
.grid{display:grid;grid-template-columns:1fr auto;gap:12px 20px;align-items:center}
.value{font-weight:700;text-align:right}.count{font-size:2rem;color:#42e0a1}
.badge{display:inline-block;border:1px solid #4d6c8d;border-radius:999px;padding:4px 10px;font-size:.78rem}
.device-list{display:grid;gap:10px}.device{border:1px solid #263650;background:#0b1220;border-radius:10px;padding:12px}
.device-title{font-weight:700;color:#42e0a1}.device-grid{display:grid;grid-template-columns:105px minmax(0,1fr);gap:7px 10px;margin-top:10px}
.device-key{color:#a8b8cd}.device-value{text-align:right;overflow-wrap:anywhere;font-weight:600}
.note,footer{color:#a8b8cd;font-size:.82rem;line-height:1.5}.note{margin:12px 0 0}
@media(max-width:420px){body{padding:14px}.device-grid{grid-template-columns:88px minmax(0,1fr)}}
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
<section>
<h2>Connected devices</h2>
<div class="device-list" id="deviceList"><div class="muted">Loading device details…</div></div>
<p class="note">IP address, Wi-Fi MAC, and signal come from the access point. OS is a best-effort label from that device’s browser request; it appears after the device opens this page. Wi-Fi alone cannot identify an operating system.</p>
</section>
<footer>This is an isolated local Wi-Fi network. It does not provide internet access or forward traffic to another router. If your phone reports “No internet,” choose to stay connected and open <b>http://192.168.4.1/</b>.</footer>
<script>
function addDeviceField(grid,label,value){
  const key=document.createElement('span');key.className='device-key';key.textContent=label;
  const data=document.createElement('span');data.className='device-value';data.textContent=value;
  grid.append(key,data);
}
function renderDevices(devices){
  const list=document.getElementById('deviceList');
  list.replaceChildren();
  if(!Array.isArray(devices)||devices.length===0){
    const empty=document.createElement('div');empty.className='muted';empty.textContent='No Wi-Fi devices are connected.';list.append(empty);return;
  }
  devices.forEach((device,index)=>{
    const card=document.createElement('article');card.className='device';
    const title=document.createElement('div');title.className='device-title';title.textContent='Device '+(index+1);card.append(title);
    const fields=document.createElement('div');fields.className='device-grid';
    addDeviceField(fields,'IPv4 address',device.ip||'Not assigned');
    addDeviceField(fields,'Wi-Fi MAC',device.mac||'Not available');
    addDeviceField(fields,'Signal',Number.isFinite(device.rssi)?device.rssi+' dBm':'Not available');
    addDeviceField(fields,'OS',device.os||'Not reported');
    card.append(fields);list.append(card);
  });
}
async function refreshStatus(){
  try{
    const response=await fetch('/api/status',{cache:'no-store'});
    if(!response.ok)throw new Error('status unavailable');
    const status=await response.json();
    document.getElementById('ssid').textContent=status.ssid;
    document.getElementById('ip').textContent=status.ip;
    document.getElementById('clients').textContent=status.connectedClients;
    document.getElementById('uptime').textContent=status.uptimeSeconds+' s';
    renderDevices(status.devices);
  }catch(_error){document.getElementById('clients').textContent='offline';}
}
refreshStatus();setInterval(refreshStatus,2000);
</script>
</body>
</html>
)VIDIXHTML";

void sendRouterPortal() {
  RouterStationDetails devices[ROUTER_MAX_CLIENTS] = {};
  const int deviceCount = readRouterStations(devices, ROUTER_MAX_CLIENTS);
  updateRouterClientProfiles(devices, deviceCount);
  refreshRouterDeviceSummaries(devices, deviceCount);
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "text/html; charset=utf-8", ROUTER_PORTAL_PAGE);
}

void redirectToRouterPortal() {
  routerHttp.sendHeader("Location", "http://192.168.4.1/", true);
  routerHttp.send(302, "text/plain", "Open the VIDI X router page at http://192.168.4.1/");
}

void sendRouterStatus() {
  RouterStationDetails devices[ROUTER_MAX_CLIENTS] = {};
  const int deviceCount = readRouterStations(devices, ROUTER_MAX_CLIENTS);
  updateRouterClientProfiles(devices, deviceCount);
  refreshRouterDeviceSummaries(devices, deviceCount);

  String body;
  body.reserve(640);
  body += "{\"ssid\":\"";
  body += ROUTER_SSID;
  body += "\",\"ip\":\"";
  body += WiFi.softAPIP().toString();
  body += "\",\"connectedClients\":";
  body += String(deviceCount);
  body += ",\"uptimeSeconds\":";
  body += String(millis() / 1000);
  body += ",\"devices\":[";
  for (int i = 0; i < deviceCount; ++i) {
    if (i > 0) body += ",";
    const String deviceIp = devices[i].ip.toString();
    body += "{\"ip\":\"";
    if (deviceIp == "0.0.0.0") body += "Not assigned";
    else body += deviceIp;
    body += "\",\"mac\":\"";
    body += devices[i].mac;
    body += "\",\"rssi\":";
    body += String(devices[i].rssi);
    body += ",\"os\":\"";
    body += routerClientOsForIp(deviceIp);
    body += "\"}";
  }
  body += "]}";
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
  const char *requestHeaders[] = {"User-Agent"};
  routerHttp.collectHeaders(requestHeaders, 1);
  routerHttp.begin();

  Serial.printf("[Router] AP ready: %s at http://%s/\n",
                ROUTER_SSID, WiFi.softAPIP().toString().c_str());
}

void serviceRouterNetwork() {
  routerDns.processNextRequest();
  routerHttp.handleClient();
  const unsigned long now = millis();
  if (now >= nextRouterSummaryRefreshAt) {
    nextRouterSummaryRefreshAt = now + 1000;
    RouterStationDetails devices[ROUTER_MAX_CLIENTS] = {};
    const int deviceCount = readRouterStations(devices, ROUTER_MAX_CLIENTS);
    refreshRouterDeviceSummaries(devices, deviceCount);
  }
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
