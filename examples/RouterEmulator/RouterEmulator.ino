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
// The Arduino IDE and the VIDI X compiler generate function prototypes and
// inject them into the sketch before the first function. A type that is only
// declared further down makes the generated prototype fail to compile, so
// every type used in a function signature is declared here, above every
// include. These types only use built-in C types, so they do not depend on
// any header.
struct RouterStationDetails {
  char ip[16];
  char mac[18];
  int rssi;
  int aid;
  char phy[16];
};

// What the router knows about one device, kept even after it disconnects.
struct RouterClientProfile {
  bool used;
  bool connected;
  char mac[18];
  char ip[16];
  char os[24];
  char platform[24];
  char browser[24];
  char language[16];
  char agent[96];
  int rssi;
  int aid;
  char phy[16];
  bool touch;
  unsigned long firstSeen;
  unsigned long lastSeen;
  int requests;
};

// One served HTTP request, so the page can show what each device asked for.
struct RouterRequestRecord {
  bool used;
  unsigned long at;
  char method[8];
  char path[48];
  char ip[16];
  char os[24];
  char agent[64];
};

// Connected-client summary shared between the on-board screen and the
// physical router block further down. Only the physical block can observe real
// Wi-Fi clients, so the browser simulator keeps this list empty.
struct RouterDeviceSummary {
  char ip[16];
  char mac[18];
  int rssi;
  char os[24];
};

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
// These are only the defaults used on the first boot: the network name and the
// password can be changed at runtime from the router page or from the serial
// console, and the new values are remembered across restarts.
const char *ROUTER_SSID = "VIDI-X-Router";
const char *ROUTER_PASSWORD = "vidix-demo";

// Live access-point identity. The physical router block further down keeps
// these in sync with the radio, so the screen and the web page always show the
// name the network really uses.
String routerApSsid = ROUTER_SSID;
String routerApPassword = ROUTER_PASSWORD;

const int ROUTER_MAX_CLIENTS = 4;
RouterDeviceSummary routerDeviceSummaries[ROUTER_MAX_CLIENTS] = {};
int routerDeviceSummaryCount = 0;
int routerRequestTotal = 0;

// Prototypes for the router helpers. They are repeated here so the sketch also
// compiles when the compiler does not generate prototypes at all.
int readRouterStations(RouterStationDetails *stations, int capacity);
void updateRouterClientProfiles(const RouterStationDetails *stations, int stationCount);
void refreshRouterDeviceSummaries(const RouterStationDetails *stations, int stationCount);
void appendRouterDeviceJson(String &body, const RouterClientProfile &profile);
void appendRouterRequestJson(String &body, const RouterRequestRecord &record);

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
  char line[64];
  snprintf(line, sizeof(line), "SSID: %s", routerApSsid.c_str());
  printAt(8, 32, COLOR_WHITE, COLOR_BG, line);
  snprintf(line, sizeof(line), "KEY: %s", routerApPassword != "" ? routerApPassword.c_str() : "(open network)");
  printAt(8, 51, COLOR_WHITE, COLOR_BG, line);
  printAt(8, 70, COLOR_WHITE, COLOR_BG, "GATEWAY: 192.168.4.1");
  printAt(8, 96, COLOR_GREEN, COLOR_BG, "LIVE CONNECTED CLIENTS:");
  lcd.setTextColor(COLOR_YELLOW, COLOR_BG);
  lcd.setCursor(178, 96);
  lcd.printf("%d", clientCount);
  printAt(8, 122, COLOR_CYAN, COLOR_BG, "PHONE PORTAL:");
  printAt(8, 139, COLOR_WHITE, COLOR_BG, "http://192.168.4.1/");
  printAt(8, 171, COLOR_MUTED, COLOR_BG, "RENAME THE NETWORK ON THAT PAGE");
  printAt(8, 189, COLOR_MUTED, COLOR_BG, "NO INTERNET UPLINK");
  printAt(8, 226, COLOR_MUTED, COLOR_BG, "A DETAILS  B BACK  TOUCH TO OPEN");
}

void drawNetworkDetails(int clientCount) {
  lcd.fillScreen(COLOR_BG);
  lcd.fillRect(0, 0, 320, 24, COLOR_HEADER);
  printAt(8, 6, COLOR_CYAN, COLOR_HEADER, "LIVE NETWORK STATUS");
  printAt(13, 38, COLOR_MUTED, COLOR_BG, "SSID");
  printAt(124, 38, COLOR_WHITE, COLOR_BG, routerApSsid.c_str());
  printAt(13, 58, COLOR_MUTED, COLOR_BG, "SECURITY");
  printAt(124, 58, COLOR_WHITE, COLOR_BG, routerApPassword != "" ? "WPA2 / 2.4 GHz" : "Open / 2.4 GHz");
  printAt(13, 78, COLOR_MUTED, COLOR_BG, "GATEWAY");
  printAt(124, 78, COLOR_WHITE, COLOR_BG, "192.168.4.1");
  printAt(13, 98, COLOR_MUTED, COLOR_BG, "CLIENTS");
  lcd.setTextColor(COLOR_GREEN, COLOR_BG);
  lcd.setCursor(124, 98);
  lcd.printf("%d connected", clientCount);
  printAt(13, 118, COLOR_MUTED, COLOR_BG, "REQUESTS");
  lcd.setTextColor(COLOR_GREEN, COLOR_BG);
  lcd.setCursor(124, 118);
  lcd.printf("%d served", routerRequestTotal);
  printAt(13, 138, COLOR_MUTED, COLOR_BG, "PORTAL");
  printAt(124, 138, COLOR_WHITE, COLOR_BG, "http://192.168.4.1/");
  printAt(13, 158, COLOR_MUTED, COLOR_BG, "INTERNET");
  printAt(124, 158, COLOR_YELLOW, COLOR_BG, "Not provided");

  // Real client details come from the physical router block; the browser
  // simulator has no radio, so this list stays empty there.
  if (routerDeviceSummaryCount > 0) {
    printAt(13, 176, COLOR_MUTED, COLOR_BG, "CLIENTS DETAIL");
    const int listed = routerDeviceSummaryCount < 2 ? routerDeviceSummaryCount : 2;
    for (int i = 0; i < listed; ++i) {
      char line[48];
      snprintf(line, sizeof(line), "%s %s", routerDeviceSummaries[i].ip, routerDeviceSummaries[i].mac);
      printAt(13, 188 + i * 11, COLOR_WHITE, COLOR_BG, line);
    }
  } else {
    printAt(13, 176, COLOR_MUTED, COLOR_BG, "NO CLIENT DETAILS YET");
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
#include <Preferences.h>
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
const size_t ROUTER_MAX_SSID_LENGTH = 31;
const size_t ROUTER_MAX_PASSWORD_LENGTH = 63;
const int ROUTER_REQUEST_LOG_SIZE = 48;
const int ROUTER_STATUS_REQUEST_LIMIT = 12;

DNSServer routerDns;
WebServer routerHttp(80);
unsigned long nextRouterSummaryRefreshAt = 0;
uint8_t routerApChannel = 1;
char routerApMac[18] = "";
bool routerApplyPending = false;
unsigned long routerApplyNotBefore = 0;
String routerPendingSsid = "";
String routerPendingPassword = "";
String routerSettingsError = "";

RouterClientProfile routerClientProfiles[ROUTER_MAX_CLIENTS] = {};
RouterRequestRecord routerRequestLog[ROUTER_REQUEST_LOG_SIZE] = {};
int routerRequestLogNext = 0;
int routerRequestLogCount = 0;

void copyRouterText(char *destination, size_t destinationSize, const String &value) {
  if (destinationSize == 0) return;
  size_t length = value.length();
  if (length > destinationSize - 1) length = destinationSize - 1;
  memcpy(destination, value.c_str(), length);
  destination[length] = '\0';
}

void copyRouterText(char *destination, size_t destinationSize, const char *value) {
  if (destinationSize == 0) return;
  size_t length = strlen(value);
  if (length > destinationSize - 1) length = destinationSize - 1;
  memcpy(destination, value, length);
  destination[length] = '\0';
}

// Browser-supplied text has to be escaped before it goes into the JSON page.
void appendRouterJsonString(String &output, const String &value) {
  output += '"';
  for (size_t index = 0; index < value.length(); ++index) {
    const char character = value[index];
    if (character == '"' || character == '\\') {
      output += '\\';
      output += character;
    } else if ((unsigned char)character < 0x20) {
      output += ' ';
    } else {
      output += character;
    }
  }
  output += '"';
}

void formatRouterMac(const uint8_t *mac, char *output, size_t outputSize) {
  snprintf(output, outputSize, "%02X:%02X:%02X:%02X:%02X:%02X",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

// The Wi-Fi generation a station negotiated with the access point. The
// capabilities are passed as plain flags, so the signature only uses built-in
// types and the generated prototype compiles wherever the builder injects it.
void formatRouterPhyMode(bool phy11ax, bool phy11n, bool phy11g, bool phy11b,
                          char *output, size_t outputSize) {
  if (phy11ax) { snprintf(output, outputSize, "802.11ax"); return; }
  if (phy11n) { snprintf(output, outputSize, "802.11n"); return; }
  if (phy11g) { snprintf(output, outputSize, "802.11g"); return; }
  if (phy11b) { snprintf(output, outputSize, "802.11b"); return; }
  snprintf(output, outputSize, "Unknown");
}

// The operating system cannot be read from the Wi-Fi association itself, so it
// is derived from what the device's browser reports. The label stays
// "Not reported" when a device never talks to this page.
const char *identifyRouterClientOs(const String &userAgent, const String &platform) {
  if (platform == "iPhone" || platform == "iPad" || platform == "iPod") return "iOS / iPadOS";
  if (userAgent.indexOf("iPhone") >= 0 || userAgent.indexOf("iPad") >= 0 ||
      userAgent.indexOf("iPod") >= 0) return "iOS / iPadOS";
  if (userAgent.indexOf("Android") >= 0) return "Android";
  if (platform == "Linux armv8l" || platform == "Linux aarch64") return "Android";
  if (userAgent.indexOf("CrOS") >= 0) return "ChromeOS";
  if (userAgent.indexOf("Windows NT") >= 0 || platform == "Win32" || platform == "Win64") return "Windows";
  if (userAgent.indexOf("Macintosh") >= 0 || userAgent.indexOf("Mac OS X") >= 0 ||
      platform == "MacIntel") return "macOS";
  if (userAgent.indexOf("Linux") >= 0 || platform.indexOf("Linux") >= 0) return "Linux";
  if (userAgent.length() == 0 && platform.length() == 0) return "Not reported";
  return "Unknown";
}

const char *identifyRouterBrowser(const String &userAgent) {
  if (userAgent.length() == 0) return "Not reported";
  if (userAgent.indexOf("Edg/") >= 0) return "Edge";
  if (userAgent.indexOf("OPR/") >= 0 || userAgent.indexOf("Opera") >= 0) return "Opera";
  if (userAgent.indexOf("SamsungBrowser") >= 0) return "Samsung Internet";
  if (userAgent.indexOf("Firefox") >= 0) return "Firefox";
  if (userAgent.indexOf("Chrome") >= 0) return "Chrome";
  if (userAgent.indexOf("Safari") >= 0) return "Safari";
  return "Unknown";
}

// ESP-IDF hands out the client address in network byte order, so the first
// octet is the lowest byte of the raw value. The address is rebuilt from
// explicit bytes, which reads the same on every Arduino core and ESP-IDF
// version instead of depending on how a raw address is reinterpreted.
IPAddress routerIpFromRawAddress(uint32_t raw) {
  return IPAddress((uint8_t)(raw & 0xFF), (uint8_t)((raw >> 8) & 0xFF),
                   (uint8_t)((raw >> 16) & 0xFF), (uint8_t)((raw >> 24) & 0xFF));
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
  if (stationCount > ROUTER_MAX_CLIENTS) stationCount = ROUTER_MAX_CLIENTS;
  IPAddress assignedIps[ROUTER_MAX_CLIENTS];
  for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) assignedIps[i] = IPAddress(0, 0, 0, 0);
  for (int i = 0; i < stationCount; ++i) {
    stations[i].rssi = wifiStations.sta[i].rssi;
    stations[i].aid = -1;
    formatRouterMac(wifiStations.sta[i].mac, stations[i].mac, sizeof(stations[i].mac));
#if ESP_IDF_VERSION_MAJOR >= 5
    const bool phy11ax = wifiStations.sta[i].phy_11ax;
#else
    const bool phy11ax = false;
#endif
    formatRouterPhyMode(phy11ax, wifiStations.sta[i].phy_11n, wifiStations.sta[i].phy_11g,
                        wifiStations.sta[i].phy_11b, stations[i].phy, sizeof(stations[i].phy));
    uint16_t aid = 0;
    if (esp_wifi_ap_get_sta_aid(wifiStations.sta[i].mac, &aid) == ESP_OK) stations[i].aid = (int)aid;
  }

#if ESP_IDF_VERSION_MAJOR >= 5
  wifi_sta_mac_ip_list_t ipStations = {};
  if (esp_wifi_ap_get_sta_list_with_ip(&wifiStations, &ipStations) == ESP_OK) {
    for (int i = 0; i < stationCount; ++i) {
      for (int j = 0; j < ipStations.num; ++j) {
        if (memcmp(wifiStations.sta[i].mac, ipStations.sta[j].mac, 6) == 0) {
          assignedIps[i] = routerIpFromRawAddress((uint32_t)ipStations.sta[j].ip.addr);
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
          assignedIps[i] = routerIpFromRawAddress((uint32_t)ipStations.sta[j].ip.addr);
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
          assignedIps[i] = routerIpFromRawAddress((uint32_t)ipStations.sta[j].ip.addr);
          break;
        }
      }
    }
  }
#endif

  for (int i = 0; i < stationCount; ++i) {
    snprintf(stations[i].ip, sizeof(stations[i].ip), "%s", assignedIps[i].toString().c_str());
  }

  return stationCount;
}

// Refreshes what is known about each device that joined the network.
void updateRouterClientProfiles(const RouterStationDetails *stations, int stationCount) {
  const unsigned long now = millis();
  for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
    if (routerClientProfiles[i].used) routerClientProfiles[i].connected = false;
  }

  for (int stationIndex = 0; stationIndex < stationCount; ++stationIndex) {
    const RouterStationDetails &station = stations[stationIndex];
    int profileIndex = -1;
    for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
      if (routerClientProfiles[i].used && strcmp(routerClientProfiles[i].mac, station.mac) == 0) {
        profileIndex = i;
        break;
      }
    }
    if (profileIndex < 0) {
      for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
        if (!routerClientProfiles[i].used) {
          profileIndex = i;
          break;
        }
      }
    }
    if (profileIndex < 0) continue;

    RouterClientProfile &profile = routerClientProfiles[profileIndex];
    if (!profile.used) {
      memset(&profile, 0, sizeof(profile));
      profile.used = true;
      profile.firstSeen = now;
      copyRouterText(profile.mac, sizeof(profile.mac), station.mac);
      copyRouterText(profile.ip, sizeof(profile.ip), "Not assigned");
      copyRouterText(profile.os, sizeof(profile.os), "Not reported");
      copyRouterText(profile.platform, sizeof(profile.platform), "Not reported");
      copyRouterText(profile.browser, sizeof(profile.browser), "Not reported");
      copyRouterText(profile.language, sizeof(profile.language), "Not reported");
    }
    profile.connected = true;
    profile.lastSeen = now;
    profile.rssi = station.rssi;
    profile.aid = station.aid;
    copyRouterText(profile.phy, sizeof(profile.phy), station.phy);
    const String stationIp = String(station.ip);
    copyRouterText(profile.ip, sizeof(profile.ip), stationIp == "0.0.0.0" ? "Not assigned" : stationIp);
  }
}

// Folds what a device reports about itself into its profile.
void noteRouterClientDetails(const String &ip, const String &userAgent, const String &platform,
                             const String &language, bool touch) {
  for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
    RouterClientProfile &profile = routerClientProfiles[i];
    if (!profile.used) continue;
    if (strcmp(profile.ip, ip.c_str()) != 0) continue;
    profile.lastSeen = millis();
    if (userAgent.length() > 0) {
      copyRouterText(profile.agent, sizeof(profile.agent), userAgent);
      copyRouterText(profile.os, sizeof(profile.os), identifyRouterClientOs(userAgent, platform));
      copyRouterText(profile.browser, sizeof(profile.browser), identifyRouterBrowser(userAgent));
    }
    if (platform.length() > 0) copyRouterText(profile.platform, sizeof(profile.platform), platform);
    if (language.length() > 0) copyRouterText(profile.language, sizeof(profile.language), language);
    profile.touch = touch;
    return;
  }
}

// Keeps the most recent requests so the page can show what devices asked for.
void recordRouterRequest() {
  RouterRequestRecord &record = routerRequestLog[routerRequestLogNext];
  routerRequestLogNext = (routerRequestLogNext + 1) % ROUTER_REQUEST_LOG_SIZE;
  if (routerRequestLogCount < ROUTER_REQUEST_LOG_SIZE) routerRequestLogCount++;
  routerRequestTotal++;
  record.used = true;
  record.at = millis();

  const String uri = routerHttp.uri();
  copyRouterText(record.path, sizeof(record.path), uri.length() ? uri : String("/"));
  const HTTPMethod method = routerHttp.method();
  copyRouterText(record.method, sizeof(record.method),
                 method == HTTP_POST ? "POST" : (method == HTTP_GET ? "GET" : "OTHER"));
  const String remoteIp = routerHttp.client().remoteIP().toString();
  copyRouterText(record.ip, sizeof(record.ip), remoteIp);
  const String userAgent = routerHttp.header("User-Agent");
  copyRouterText(record.agent, sizeof(record.agent), userAgent);
  copyRouterText(record.os, sizeof(record.os), identifyRouterClientOs(userAgent, String("")));

  for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
    RouterClientProfile &profile = routerClientProfiles[i];
    if (!profile.used) continue;
    if (strcmp(profile.ip, remoteIp.c_str()) != 0) continue;
    profile.requests++;
    profile.lastSeen = millis();
    if (userAgent.length() > 0) {
      copyRouterText(profile.agent, sizeof(profile.agent), userAgent);
      copyRouterText(profile.os, sizeof(profile.os), identifyRouterClientOs(userAgent, profile.platform));
      copyRouterText(profile.browser, sizeof(profile.browser), identifyRouterBrowser(userAgent));
    }
    break;
  }
}

// Refreshes the shared summary so the on-board screen shows the same devices
// as the web page.
void refreshRouterDeviceSummaries(const RouterStationDetails *stations, int stationCount) {
  routerDeviceSummaryCount = stationCount;
  for (int i = 0; i < stationCount; ++i) {
    const String deviceIp = String(stations[i].ip);
    const bool hasAddress = deviceIp != "0.0.0.0";
    snprintf(routerDeviceSummaries[i].ip, sizeof(routerDeviceSummaries[i].ip), "%s",
             hasAddress ? deviceIp.c_str() : "no IP yet");
    snprintf(routerDeviceSummaries[i].mac, sizeof(routerDeviceSummaries[i].mac), "%s", stations[i].mac);
    routerDeviceSummaries[i].rssi = stations[i].rssi;
    const char *detectedOs = "Not reported";
    for (int profileIndex = 0; profileIndex < ROUTER_MAX_CLIENTS; ++profileIndex) {
      if (!routerClientProfiles[profileIndex].used) continue;
      if (strcmp(routerClientProfiles[profileIndex].mac, stations[i].mac) != 0) continue;
      detectedOs = routerClientProfiles[profileIndex].os;
      break;
    }
    snprintf(routerDeviceSummaries[i].os, sizeof(routerDeviceSummaries[i].os), "%s", detectedOs);
  }
}

// --- Live network settings -------------------------------------------------
// The access point can be renamed while it is running: the new configuration
// is pushed into the Wi-Fi driver, which also stores it in NVS.
void loadRouterApSettings() {
  Preferences preferences;
  if (!preferences.begin("vidix-net", true)) return;
  const String savedSsid = preferences.getString("ssid", "");
  const String savedPassword = preferences.getString("pass", "");
  preferences.end();
  if (savedSsid.length() > 0 && savedSsid.length() <= ROUTER_MAX_SSID_LENGTH) {
    routerApSsid = savedSsid;
  }
  if (savedPassword.length() == 0 ||
      (savedPassword.length() >= 8 && savedPassword.length() <= ROUTER_MAX_PASSWORD_LENGTH)) {
    routerApPassword = savedPassword;
  }
}

void saveRouterApSettings() {
  Preferences preferences;
  if (!preferences.begin("vidix-net", false)) return;
  preferences.putString("ssid", routerApSsid.c_str());
  preferences.putString("pass", routerApPassword.c_str());
  preferences.end();
}

bool applyRouterApSettings(const char *ssid, const char *password) {
  wifi_config_t config;
  memset(&config, 0, sizeof(config));
  config.ap.channel = routerApChannel;
  config.ap.max_connection = ROUTER_MAX_CLIENTS;
  config.ap.beacon_interval = 100;
  config.ap.ssid_hidden = 0;

  size_t ssidLength = strlen(ssid);
  if (ssidLength > ROUTER_MAX_SSID_LENGTH) ssidLength = ROUTER_MAX_SSID_LENGTH;
  memcpy(config.ap.ssid, ssid, ssidLength);
  config.ap.ssid[ssidLength] = '\0';
  config.ap.ssid_len = (uint8_t)ssidLength;

  const size_t passwordLength = strlen(password);
  if (passwordLength > 0) {
    config.ap.authmode = WIFI_AUTH_WPA2_PSK;
    memcpy(config.ap.password, password, passwordLength);
    config.ap.password[passwordLength] = '\0';
  } else {
    config.ap.authmode = WIFI_AUTH_OPEN;
  }

  return esp_wifi_set_config(WIFI_IF_AP, &config) == ESP_OK;
}

// Queues a rename. The radio is changed a moment later so the answer to the
// request still reaches the device that asked for it.
void queueRouterApSettings(const String &ssid, const String &password) {
  routerPendingSsid = ssid;
  routerPendingPassword = password;
  routerApplyPending = true;
  routerApplyNotBefore = millis() + 800;
}

void serviceRouterPendingSettings() {
  if (!routerApplyPending) return;
  if ((long)(millis() - routerApplyNotBefore) < 0) return;
  routerApplyPending = false;

  if (!applyRouterApSettings(routerPendingSsid.c_str(), routerPendingPassword.c_str())) {
    routerSettingsError = "The Wi-Fi driver refused the new network name.";
    Serial.println("[Router] Could not apply the new network settings.");
    return;
  }
  routerSettingsError = "";
  routerApSsid = routerPendingSsid;
  routerApPassword = routerPendingPassword;
  saveRouterApSettings();
  Serial.printf("[Router] Network renamed to \"%s\" (password %s).\n", routerApSsid.c_str(),
                routerApPassword.length() ? routerApPassword.c_str() : "none");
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
body{max-width:760px;margin:0 auto;padding:24px}
header,section{border:1px solid #263650;background:#121c2c;border-radius:14px;padding:18px;margin:14px 0}
h1{font-size:1.35rem;margin:0 0 6px}h2{font-size:1.05rem;margin:0 0 12px}.muted{color:#a8b8cd;font-size:.9rem}
.grid{display:grid;grid-template-columns:1fr auto;gap:12px 20px;align-items:center}
.value{font-weight:700;text-align:right}.count{font-size:2rem;color:#42e0a1}
.badge{display:inline-block;border:1px solid #4d6c8d;border-radius:999px;padding:4px 10px;font-size:.78rem}
.device-list{display:grid;gap:10px}.device{border:1px solid #263650;background:#0b1220;border-radius:10px;padding:12px}
.device-title{font-weight:700;color:#42e0a1}.device.left .device-title{color:#8b9bb3}
.device-grid{display:grid;grid-template-columns:135px minmax(0,1fr);gap:7px 10px;margin-top:10px}
.device-key{color:#a8b8cd}.device-value{text-align:right;overflow-wrap:anywhere;font-weight:600}
.note,footer{color:#a8b8cd;font-size:.82rem;line-height:1.5}.note{margin:12px 0 0}
label{display:block;font-size:.85rem;color:#a8b8cd;margin:12px 0 4px}
input{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #33486a;background:#0b1220;color:#e6edf7;font-size:1rem}
button{margin-top:14px;padding:11px 16px;border-radius:8px;border:1px solid #42e0a1;background:#14342a;color:#9df5cf;font-weight:700;font-size:1rem}
.banner{display:none;margin-top:14px;border:1px solid #4d6c8d;border-radius:10px;padding:10px 12px;font-size:.9rem}
.banner.show{display:block}
table{width:100%;border-collapse:collapse;font-size:.82rem}
th,td{text-align:left;padding:6px 4px;border-bottom:1px solid #22304a;vertical-align:top;overflow-wrap:anywhere}
th{color:#a8b8cd;font-weight:600}
.toggle{display:flex;align-items:center;gap:8px;font-size:.82rem;color:#a8b8cd;margin-top:10px}
@media(max-width:460px){body{padding:14px}.device-grid{grid-template-columns:100px minmax(0,1fr)}}
</style>
</head>
<body>
<header><span class="badge">VIDI X · LOCAL NETWORK</span><h1>Router status</h1>
<div class="muted">A real phone connected to this VIDI X access point can view this page and rename the network.</div></header>

<section class="grid">
<span>Network name</span><span class="value" id="ssid">VIDI-X-Router</span>
<span>Gateway / DNS</span><span class="value" id="ip">192.168.4.1</span>
<span>Channel</span><span class="value" id="channel">—</span>
<span>Security</span><span class="value" id="security">—</span>
<span>Access point MAC</span><span class="value" id="bssid">—</span>
<span>Connected devices</span><span class="value count" id="clients">—</span>
<span>Requests served</span><span class="value" id="requests">—</span>
<span>Uptime</span><span class="value" id="uptime">—</span>
</section>

<section>
<h2>Rename this network</h2>
<label for="ssidInput">Network name (SSID, up to 31 characters)</label>
<input id="ssidInput" maxlength="31" autocomplete="off" placeholder="VIDI-X-Router">
<label for="passwordInput">Password (8-63 characters, empty keeps the current one)</label>
<input id="passwordInput" maxlength="63" autocomplete="off" placeholder="current password">
<button id="applyButton" type="button">Apply now</button>
<div class="banner" id="settingsBanner"></div>
<div class="banner" id="errorBanner"></div>
<p class="note">The new name is pushed into the Wi-Fi radio straight away. Connected devices normally drop off and have to join again with the new name. The name and the password are remembered across restarts.</p>
</section>

<section>
<h2>Devices</h2>
<div class="device-list" id="deviceList"><div class="muted">Loading device details…</div></div>
<p class="note">IP address, Wi-Fi MAC, signal, Wi-Fi generation, and association ID come from the access point. The operating system, platform, browser, and language are a best-effort report the device's own browser sends when it opens this page. Wi-Fi alone cannot identify an operating system.</p>
</section>

<section>
<h2>Recent requests</h2>
<table><thead><tr><th>Time</th><th>Method</th><th>Path</th><th>Client</th><th>OS</th></tr></thead><tbody id="requestRows"><tr><td colspan="5" class="muted">No requests recorded yet.</td></tr></tbody></table>
<label class="toggle"><input type="checkbox" id="hidePolls" checked> Hide the status polling of this page</label>
</section>

<footer>This is an isolated local Wi-Fi network. It does not provide internet access or forward traffic to another router. If your phone reports “No internet,” choose to stay connected and open <b>http://192.168.4.1/</b>.</footer>
<script>
function byId(id){return document.getElementById(id);}
function addField(grid,label,value){
  const key=document.createElement('span');key.className='device-key';key.textContent=label;
  const data=document.createElement('span');data.className='device-value';data.textContent=value;
  grid.append(key,data);
}
function renderDevices(devices){
  const list=byId('deviceList');list.replaceChildren();
  if(!Array.isArray(devices)||devices.length===0){
    const empty=document.createElement('div');empty.className='muted';
    empty.textContent='No device has used this network yet.';list.append(empty);return;
  }
  devices.forEach(function(device,index){
    const card=document.createElement('article');
    card.className='device'+(device.connected?'':' left');
    const title=document.createElement('div');title.className='device-title';
    title.textContent='Device '+(index+1)+(device.connected?' · connected':' · left '+device.lastSeen+' s ago');
    card.append(title);
    const grid=document.createElement('div');grid.className='device-grid';
    addField(grid,'IPv4 address',device.ip||'Not assigned');
    addField(grid,'Wi-Fi MAC',device.mac||'Not available');
    addField(grid,'Signal',Number.isFinite(device.rssi)?device.rssi+' dBm':'Not available');
    addField(grid,'Wi-Fi mode',device.phy||'Unknown');
    addField(grid,'Association ID',Number.isFinite(device.aid)&&device.aid>=0?String(device.aid):'Not available');
    addField(grid,'OS',device.os||'Not reported');
    addField(grid,'Platform',device.platform||'Not reported');
    addField(grid,'Browser',device.browser||'Not reported');
    addField(grid,'Language',device.language||'Not reported');
    addField(grid,'Touch input',device.touch?'Yes':'No');
    addField(grid,'First seen',device.firstSeen+' s');
    addField(grid,'Last seen',device.lastSeen+' s');
    addField(grid,'Requests',String(device.requests));
    addField(grid,'User agent',device.agent||'Not reported');
    card.append(grid);list.append(card);
  });
}
function renderRequests(requests){
  const body=byId('requestRows');body.replaceChildren();
  const hidePolls=byId('hidePolls').checked;
  const rows=(Array.isArray(requests)?requests:[]).filter(function(request){
    return !(hidePolls&&request.path==='/api/status');
  }).slice().reverse();
  if(rows.length===0){
    const row=document.createElement('tr');const cell=document.createElement('td');
    cell.colSpan=5;cell.className='muted';cell.textContent='No requests recorded yet.';
    row.append(cell);body.append(row);return;
  }
  rows.forEach(function(request){
    const row=document.createElement('tr');
    [request.at+' s',request.method,request.path,request.ip,request.os].forEach(function(text){
      const cell=document.createElement('td');cell.textContent=text;row.append(cell);
    });
    body.append(row);
  });
}
async function refreshStatus(){
  try{
    const response=await fetch('/api/status',{cache:'no-store'});
    if(!response.ok)throw new Error('status unavailable');
    const status=await response.json();
    byId('ssid').textContent=status.ssid;
    byId('ip').textContent=status.ip;
    byId('channel').textContent=status.channel;
    byId('security').textContent=status.security+' · 2.4 GHz';
    byId('bssid').textContent=status.bssid;
    byId('clients').textContent=status.connectedClients;
    byId('requests').textContent=status.requestsServed;
    byId('uptime').textContent=status.uptimeSeconds+' s';
    if(status.settingsError){
      const errorBanner=byId('errorBanner');
      errorBanner.textContent=status.settingsError;
      errorBanner.classList.add('show');
    }
    if(document.activeElement!==byId('ssidInput'))byId('ssidInput').value=status.ssid;
    renderDevices(status.devices);
    renderRequests(status.requests);
  }catch(error){byId('clients').textContent='offline';}
}
async function reportClientDetails(){
  try{
    const params=new URLSearchParams();
    params.set('platform',navigator.platform||'');
    params.set('language',navigator.language||'');
    params.set('touch',(navigator.maxTouchPoints>0||'ontouchstart' in window)?'1':'0');
    await fetch('/api/client?'+params.toString(),{cache:'no-store'});
  }catch(error){}
}
async function applySettings(){
  const banner=byId('settingsBanner');
  const ssid=byId('ssidInput').value.trim();
  const password=byId('passwordInput').value;
  try{
    const response=await fetch('/api/settings',{
      method:'POST',
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:'ssid='+encodeURIComponent(ssid)+'&password='+encodeURIComponent(password)
    });
    const result=await response.json();
    banner.textContent=result.message||'';
    banner.classList.add('show');
  }catch(error){
    banner.textContent='Could not reach the router. The phone may have lost the connection.';
    banner.classList.add('show');
  }
}
byId('applyButton').addEventListener('click',applySettings);
byId('hidePolls').addEventListener('change',refreshStatus);
reportClientDetails();
refreshStatus();
setInterval(function(){if(!document.hidden)refreshStatus();},3000);
</script>
</body>
</html>
)VIDIXHTML";

void sendRouterPortal() {
  recordRouterRequest();
  RouterStationDetails devices[ROUTER_MAX_CLIENTS] = {};
  const int deviceCount = readRouterStations(devices, ROUTER_MAX_CLIENTS);
  updateRouterClientProfiles(devices, deviceCount);
  refreshRouterDeviceSummaries(devices, deviceCount);
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "text/html; charset=utf-8", ROUTER_PORTAL_PAGE);
}

void redirectToRouterPortal() {
  recordRouterRequest();
  routerHttp.sendHeader("Location", "http://192.168.4.1/", true);
  routerHttp.send(302, "text/plain", "Open the VIDI X router page at http://192.168.4.1/");
}

void appendRouterDeviceJson(String &body, const RouterClientProfile &profile) {
  body += "{\"mac\":";
  appendRouterJsonString(body, String(profile.mac));
  body += ",\"ip\":";
  appendRouterJsonString(body, String(profile.ip));
  body += ",\"rssi\":";
  body += String(profile.rssi);
  body += ",\"phy\":";
  appendRouterJsonString(body, String(profile.phy));
  body += ",\"aid\":";
  body += String(profile.aid);
  body += ",\"connected\":";
  body += profile.connected ? "true" : "false";
  body += ",\"os\":";
  appendRouterJsonString(body, String(profile.os));
  body += ",\"platform\":";
  appendRouterJsonString(body, String(profile.platform));
  body += ",\"browser\":";
  appendRouterJsonString(body, String(profile.browser));
  body += ",\"language\":";
  appendRouterJsonString(body, String(profile.language));
  body += ",\"touch\":";
  body += profile.touch ? "true" : "false";
  body += ",\"firstSeen\":";
  body += String((unsigned long)(profile.firstSeen / 1000));
  body += ",\"lastSeen\":";
  body += String((unsigned long)(profile.lastSeen / 1000));
  body += ",\"requests\":";
  body += String(profile.requests);
  body += ",\"agent\":";
  appendRouterJsonString(body, String(profile.agent));
  body += "}";
}

void appendRouterRequestJson(String &body, const RouterRequestRecord &record) {
  body += "{\"at\":";
  body += String((unsigned long)(record.at / 1000));
  body += ",\"method\":";
  appendRouterJsonString(body, String(record.method));
  body += ",\"path\":";
  appendRouterJsonString(body, String(record.path));
  body += ",\"ip\":";
  appendRouterJsonString(body, String(record.ip));
  body += ",\"os\":";
  appendRouterJsonString(body, String(record.os));
  body += ",\"agent\":";
  appendRouterJsonString(body, String(record.agent));
  body += "}";
}

void sendRouterStatus() {
  recordRouterRequest();
  RouterStationDetails devices[ROUTER_MAX_CLIENTS] = {};
  const int deviceCount = readRouterStations(devices, ROUTER_MAX_CLIENTS);
  updateRouterClientProfiles(devices, deviceCount);
  refreshRouterDeviceSummaries(devices, deviceCount);

  String body;
  body.reserve(3072);
  body += "{\"ssid\":";
  appendRouterJsonString(body, routerApSsid);
  body += ",\"ip\":";
  appendRouterJsonString(body, WiFi.softAPIP().toString());
  body += ",\"channel\":";
  body += String((int)routerApChannel);
  body += ",\"security\":";
  appendRouterJsonString(body, String(routerApPassword.length() ? "WPA2" : "Open"));
  body += ",\"band\":\"2.4 GHz\"";
  body += ",\"bssid\":";
  appendRouterJsonString(body, String(routerApMac));
  body += ",\"connectedClients\":";
  body += String(deviceCount);
  body += ",\"maxClients\":";
  body += String(ROUTER_MAX_CLIENTS);
  body += ",\"requestsServed\":";
  body += String(routerRequestTotal);
  body += ",\"uptimeSeconds\":";
  body += String((unsigned long)(millis() / 1000));
  body += ",\"settingsError\":";
  appendRouterJsonString(body, routerSettingsError);
  body += ",\"devices\":[";
  bool firstDevice = true;
  for (int i = 0; i < ROUTER_MAX_CLIENTS; ++i) {
    if (!routerClientProfiles[i].used) continue;
    if (!firstDevice) body += ",";
    firstDevice = false;
    appendRouterDeviceJson(body, routerClientProfiles[i]);
  }
  body += "],\"requests\":[";
  bool firstRequest = true;
  int emitted = 0;
  for (int offset = 0; offset < routerRequestLogCount; ++offset) {
    if (emitted >= ROUTER_STATUS_REQUEST_LIMIT) break;
    const int index = (routerRequestLogNext - 1 - offset + ROUTER_REQUEST_LOG_SIZE * 2) % ROUTER_REQUEST_LOG_SIZE;
    if (!routerRequestLog[index].used) continue;
    if (!firstRequest) body += ",";
    firstRequest = false;
    appendRouterRequestJson(body, routerRequestLog[index]);
    emitted++;
  }
  body += "]}";
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "application/json; charset=utf-8", body);
}

void sendRouterRequestLog() {
  recordRouterRequest();
  String body;
  body.reserve(1024);
  body += "{\"requests\":[";
  bool firstRequest = true;
  for (int offset = 0; offset < routerRequestLogCount; ++offset) {
    const int index = (routerRequestLogNext - 1 - offset + ROUTER_REQUEST_LOG_SIZE * 2) % ROUTER_REQUEST_LOG_SIZE;
    if (!routerRequestLog[index].used) continue;
    if (!firstRequest) body += ",";
    firstRequest = false;
    appendRouterRequestJson(body, routerRequestLog[index]);
  }
  body += "]}";
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "application/json; charset=utf-8", body);
}

// The device describes itself here, so the page can show more than the Wi-Fi
// association can tell.
void sendRouterClientReport() {
  recordRouterRequest();
  const String remoteIp = routerHttp.client().remoteIP().toString();
  const String platform = routerHttp.hasArg("platform") ? routerHttp.arg("platform") : String("");
  const String language = routerHttp.hasArg("language") ? routerHttp.arg("language") : String("");
  const bool touch = routerHttp.hasArg("touch") && routerHttp.arg("touch") == "1";
  const String userAgent = routerHttp.header("User-Agent");
  noteRouterClientDetails(remoteIp, userAgent, platform, language, touch);

  String body;
  body += "{\"ok\":true,\"ip\":";
  appendRouterJsonString(body, remoteIp);
  body += ",\"os\":";
  appendRouterJsonString(body, String(identifyRouterClientOs(userAgent, platform)));
  body += "}";
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "application/json; charset=utf-8", body);
}

// Renames the network while the access point keeps running.
void sendRouterSettings() {
  recordRouterRequest();
  if (routerHttp.method() != HTTP_POST) {
    String body;
    body += "{\"ssid\":";
    appendRouterJsonString(body, routerApSsid);
    body += ",\"hasPassword\":";
    body += routerApPassword.length() ? "true" : "false";
    body += ",\"channel\":";
    body += String((int)routerApChannel);
    body += "}";
    routerHttp.sendHeader("Cache-Control", "no-store");
    routerHttp.send(200, "application/json; charset=utf-8", body);
    return;
  }

  const String requestedSsid = routerHttp.hasArg("ssid") ? routerHttp.arg("ssid") : String("");
  const String requestedPassword = routerHttp.hasArg("password") ? routerHttp.arg("password") : String("");
  String message;
  bool accepted = false;
  if (requestedSsid.length() == 0) {
    message = "The network name cannot be empty.";
  } else if (requestedSsid.length() > ROUTER_MAX_SSID_LENGTH) {
    message = "The network name must be 31 characters or fewer.";
  } else if (requestedPassword.length() > 0 && requestedPassword.length() < 8) {
    message = "The password must be at least 8 characters. Leave it empty to keep the current one.";
  } else if (requestedPassword.length() > ROUTER_MAX_PASSWORD_LENGTH) {
    message = "The password must be 63 characters or fewer.";
  } else {
    const String passwordToApply = requestedPassword.length() ? requestedPassword : routerApPassword;
    queueRouterApSettings(requestedSsid, passwordToApply);
    accepted = true;
    message = "The network is being renamed to \"";
    message += requestedSsid;
    message += "\". This phone usually drops off and has to join the network again with the new name.";
  }

  String body;
  body += "{\"ok\":";
  body += accepted ? "true" : "false";
  body += ",\"ssid\":";
  appendRouterJsonString(body, routerApSsid);
  body += ",\"message\":";
  appendRouterJsonString(body, message);
  body += "}";
  routerHttp.sendHeader("Cache-Control", "no-store");
  routerHttp.send(200, "application/json; charset=utf-8", body);
}

// Serial console commands: ssid <name>, pass <password>, clients, help.
void handleRouterConsoleCommand(const char *line) {
  if (strcmp(line, "ssid") == 0) {
    Serial.printf("[Router] The network is called \"%s\".\n", routerApSsid.c_str());
    return;
  }
  if (strncmp(line, "ssid ", 5) == 0) {
    const char *value = line + 5;
    if (strlen(value) == 0 || strlen(value) > ROUTER_MAX_SSID_LENGTH) {
      Serial.println("[Router] The network name must be 1-31 characters.");
      return;
    }
    queueRouterApSettings(String(value), routerApPassword);
    Serial.printf("[Router] Renaming to \"%s\"...\n", value);
    return;
  }
  if (strncmp(line, "pass ", 5) == 0) {
    const char *value = line + 5;
    if (strlen(value) > 0 && strlen(value) < 8) {
      Serial.println("[Router] The password must be at least 8 characters.");
      return;
    }
    queueRouterApSettings(routerApSsid, String(value));
    Serial.println("[Router] Updating the password...");
    return;
  }
  if (strcmp(line, "clients") == 0) {
    RouterStationDetails devices[ROUTER_MAX_CLIENTS] = {};
    const int deviceCount = readRouterStations(devices, ROUTER_MAX_CLIENTS);
    Serial.printf("[Router] %d client(s) connected.\n", deviceCount);
    for (int i = 0; i < deviceCount; ++i) {
      Serial.printf("  %s  %s  %d dBm  %s\n", devices[i].ip, devices[i].mac,
                    devices[i].rssi, devices[i].phy);
    }
    return;
  }
  if (strcmp(line, "help") == 0) {
    Serial.println("[Router] Commands: ssid <name>, pass <password>, clients, help");
    return;
  }
  Serial.println("[Router] Unknown command. Try: help");
}

void serviceRouterConsole() {
  static char line[80];
  static size_t length = 0;
  while (Serial.available() > 0) {
    const int character = Serial.read();
    if (character == '\r' || character == '\n') {
      if (length > 0) {
        line[length] = '\0';
        handleRouterConsoleCommand(line);
        length = 0;
      }
    } else if (length < sizeof(line) - 1) {
      line[length] = (char)character;
      length++;
    }
  }
}

void startRouterNetwork() {
  loadRouterApSettings();
  WiFi.mode(WIFI_AP);
  const bool ipConfigured = WiFi.softAPConfig(ROUTER_IP, ROUTER_IP, ROUTER_SUBNET);
  const bool apStarted = WiFi.softAP(routerApSsid.c_str(), routerApPassword.c_str(), 1, 0, ROUTER_MAX_CLIENTS);
  if (!ipConfigured || !apStarted) {
    Serial.println("[Router] Could not start the Wi-Fi access point.");
    return;
  }

  // esp_wifi_get_channel() changed its signature in ESP-IDF 5.4, so the
  // channel is read from the access point configuration instead.
  wifi_config_t apConfig;
  memset(&apConfig, 0, sizeof(apConfig));
  if (esp_wifi_get_config(WIFI_IF_AP, &apConfig) == ESP_OK && apConfig.ap.channel > 0) {
    routerApChannel = apConfig.ap.channel;
  }
  uint8_t apMac[6] = {0};
  if (esp_wifi_get_mac(WIFI_IF_AP, apMac) == ESP_OK) {
    formatRouterMac(apMac, routerApMac, sizeof(routerApMac));
  }

  routerDns.start(DNS_PORT, "*", WiFi.softAPIP());
  routerHttp.on("/", sendRouterPortal);
  routerHttp.on("/api/status", sendRouterStatus);
  routerHttp.on("/api/requests", sendRouterRequestLog);
  routerHttp.on("/api/settings", sendRouterSettings);
  routerHttp.on("/api/client", sendRouterClientReport);
  routerHttp.on("/generate_204", redirectToRouterPortal);
  routerHttp.on("/hotspot-detect.html", redirectToRouterPortal);
  routerHttp.on("/connecttest.txt", redirectToRouterPortal);
  routerHttp.on("/ncsi.txt", redirectToRouterPortal);
  routerHttp.onNotFound(redirectToRouterPortal);
  const char *requestHeaders[] = {"User-Agent"};
  routerHttp.collectHeaders(requestHeaders, 1);
  routerHttp.begin();

  Serial.printf("[Router] AP ready: %s at http://%s/\n",
                routerApSsid.c_str(), WiFi.softAPIP().toString().c_str());
  Serial.println("[Router] Console commands: ssid <name>, pass <password>, clients, help");
}

void serviceRouterNetwork() {
  routerDns.processNextRequest();
  routerHttp.handleClient();
  serviceRouterConsole();
  serviceRouterPendingSettings();
  const unsigned long now = millis();
  if (now >= nextRouterSummaryRefreshAt) {
    nextRouterSummaryRefreshAt = now + 1000;
    RouterStationDetails devices[ROUTER_MAX_CLIENTS] = {};
    const int deviceCount = readRouterStations(devices, ROUTER_MAX_CLIENTS);
    updateRouterClientProfiles(devices, deviceCount);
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
