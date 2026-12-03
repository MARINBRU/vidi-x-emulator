// Host-side stand-in for the Arduino-ESP32 NVS preferences helper.
#pragma once
#include "Arduino.h"

class Preferences {
public:
  bool begin(const char *, bool = false) { return true; }
  void end() {}
  size_t putString(const char *, const String &) { return 0; }
  String getString(const char *, const String & = String()) { return String(); }
  void clear() {}
};
