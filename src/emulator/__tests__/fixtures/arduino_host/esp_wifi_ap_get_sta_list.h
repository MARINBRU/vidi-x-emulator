// Host-side stand-in for the ESP-IDF 5.x station list API with IPv4 addresses.
#pragma once
#include "esp_err.h"
#include "esp_netif_types.h"
#include "esp_wifi.h"

typedef struct {
  int num;
  esp_netif_pair_mac_ip_t sta[ESP_WIFI_MAX_CONN_NUM];
} wifi_sta_mac_ip_list_t;

int esp_wifi_ap_get_sta_list_with_ip(const wifi_sta_list_t *wifi_sta_list,
                                     wifi_sta_mac_ip_list_t *wifi_sta_ip_mac_list);
