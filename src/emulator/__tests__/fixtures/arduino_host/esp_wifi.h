// Host-side stand-in for the ESP-IDF Wi-Fi station list and AP configuration API.
#pragma once
#include <stdint.h>
#include "esp_err.h"
#include "esp_idf_version.h"

#define ESP_WIFI_MAX_CONN_NUM 10

#define WIFI_IF_NULL 0
#define WIFI_IF_STA 1
#define WIFI_IF_AP 2

typedef enum {
  WIFI_AUTH_OPEN = 0,
  WIFI_AUTH_WEP,
  WIFI_AUTH_WPA_PSK,
  WIFI_AUTH_WPA2_PSK,
} wifi_auth_mode_t;

typedef struct {
  uint8_t ssid[32];
  uint8_t password[64];
  uint8_t ssid_len;
  uint8_t channel;
  wifi_auth_mode_t authmode;
  uint8_t ssid_hidden;
  uint8_t max_connection;
  uint16_t beacon_interval;
} wifi_ap_config_t;

typedef union {
  wifi_ap_config_t ap;
} wifi_config_t;

typedef struct {
  uint8_t mac[6];
  int8_t rssi;
  uint32_t phy_11b : 1;
  uint32_t phy_11g : 1;
  uint32_t phy_11n : 1;
  uint32_t phy_11lr : 1;
  uint32_t phy_11ax : 1;
  uint32_t is_mesh_child : 1;
  uint32_t reserved : 26;
} wifi_sta_info_t;

typedef struct {
  wifi_sta_info_t sta[ESP_WIFI_MAX_CONN_NUM];
  int num;
} wifi_sta_list_t;

int esp_wifi_ap_get_sta_list(wifi_sta_list_t *sta);
int esp_wifi_ap_get_sta_aid(const uint8_t mac[6], uint16_t *aid);
int esp_wifi_set_config(int interface, wifi_config_t *config);
int esp_wifi_get_config(int interface, wifi_config_t *config);
int esp_wifi_get_mac(int interface, uint8_t mac[6]);
// ESP-IDF 5.4 added the second (5 GHz) channel to this call.
#if ESP_IDF_VERSION_MAJOR > 5 || (ESP_IDF_VERSION_MAJOR == 5 && ESP_IDF_VERSION_MINOR >= 4)
typedef enum {
  WIFI_SECOND_CHAN_NONE = 0,
  WIFI_SECOND_CHAN_36 = 36,
  WIFI_SECOND_CHAN_40 = 40,
  WIFI_SECOND_CHAN_44 = 44,
  WIFI_SECOND_CHAN_48 = 48,
} wifi_second_chan_t;
int esp_wifi_get_channel(uint8_t *primary, wifi_second_chan_t *second);
#else
int esp_wifi_get_channel(uint8_t *primary);
#endif
