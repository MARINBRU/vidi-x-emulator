// Host-side stand-in for the ESP-IDF version header.
// The test harness compiles the router sketch for several IDF generations, so
// the version is chosen with -DVIDI_X_HOST_IDF_VERSION_MAJOR/MINOR.
#pragma once

#ifndef VIDI_X_HOST_IDF_VERSION_MAJOR
#define VIDI_X_HOST_IDF_VERSION_MAJOR 5
#endif

#ifndef VIDI_X_HOST_IDF_VERSION_MINOR
#define VIDI_X_HOST_IDF_VERSION_MINOR 1
#endif

#define ESP_IDF_VERSION_MAJOR VIDI_X_HOST_IDF_VERSION_MAJOR
#define ESP_IDF_VERSION_MINOR VIDI_X_HOST_IDF_VERSION_MINOR
#define ESP_IDF_VERSION_PATCH 0
