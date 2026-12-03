// Host-side stand-in for the ESP-IDF 3.3/4.0 station list API.
#pragma once
#include "esp_err.h"
#include "esp_netif_types.h"
#include "esp_wifi.h"

typedef struct {
  uint8_t mac[6];
  esp_ip4_addr_t ip;
} tcpip_adapter_sta_info_t;

typedef struct {
  tcpip_adapter_sta_info_t sta[ESP_WIFI_MAX_CONN_NUM];
  int num;
} tcpip_adapter_sta_list_t;

int tcpip_adapter_get_sta_list(const wifi_sta_list_t *wifi_sta_list,
                               tcpip_adapter_sta_list_t *tcpip_sta_list);
