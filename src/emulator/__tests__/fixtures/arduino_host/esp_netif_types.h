// Host-side stand-in for the ESP-IDF netif address types.
#pragma once
#include <stdint.h>

struct esp_ip4_addr {
  uint32_t addr;
};
typedef struct esp_ip4_addr esp_ip4_addr_t;

typedef struct {
  uint8_t mac[6];
  esp_ip4_addr_t ip;
} esp_netif_pair_mac_ip_t;
