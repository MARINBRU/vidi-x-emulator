#pragma once
#include "Arduino.h"

enum HTTPMethod {
  HTTP_ANY = 0,
  HTTP_GET,
  HTTP_POST,
  HTTP_PUT,
  HTTP_DELETE,
  HTTP_HEAD,
};

class FakeWebClient {
public:
  IPAddress remoteIP() const { return IPAddress(192, 168, 4, 2); }
};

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
  void collectHeaders(const char *[], const size_t) {}
  String header(const String &) const { return String(); }
  String uri() const { return String("/"); }
  HTTPMethod method() const { return HTTP_GET; }
  String arg(const String &) const { return String(); }
  bool hasArg(const String &) const { return false; }
  FakeWebClient client() const { return FakeWebClient(); }
};
