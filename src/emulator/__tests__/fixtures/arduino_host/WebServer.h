#pragma once
#include "Arduino.h"

class WebServer {
public:
  using Handler = void (*)();
  explicit WebServer(uint16_t) {}
  void on(const char *, Handler) {}
  void onNotFound(Handler) {}
  void sendHeader(const char *, const char *, bool = false) {}
  void send(int, const char *, const char *) {}
  void send(int, const char *, const String &) {}
  void begin() {}
  void handleClient() {}
};
