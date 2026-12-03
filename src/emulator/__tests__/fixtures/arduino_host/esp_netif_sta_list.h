// Host-side stand-in for the ESP-IDF 4.1-4.4 station list API.
#pragma once
#include "esp_err.h"
#include "esp_netif_types.h"
#include "esp_wifi.h"

typedef struct {
  esp_netif_pair_mac_ip_t sta[ESP_WIFI_MAX_CONN_NUM];
  int num;
} esp_netif_sta_list_t;

int esp_netif_get_sta_list(const wifi_sta_list_t *wifi_sta_list, esp_netif_sta_list_t *netif_sta_list);
