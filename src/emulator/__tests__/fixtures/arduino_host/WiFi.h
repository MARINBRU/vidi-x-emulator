#pragma once
#include "Arduino.h"
// The real Arduino Wi-Fi library pulls the ESP-IDF Wi-Fi types in through
// WiFiType.h, so the station types are visible right after <WiFi.h>.
#include "esp_wifi.h"

#define WIFI_AP 2

class WiFiClass {
public:
  bool mode(int) { return true; }
  bool softAPConfig(IPAddress, IPAddress, IPAddress) { return true; }
  bool softAP(const char *, const char *, int = 1, int = 0, int = 4) { return true; }
  IPAddress softAPIP() { return IPAddress(192, 168, 4, 1); }
  uint8_t softAPgetStationNum() { return 0; }
};

extern WiFiClass WiFi;
