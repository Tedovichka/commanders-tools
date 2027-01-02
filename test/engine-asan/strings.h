/* For the build with AddressSanitizer: strlcpy and strlcat byte by byte (musl's read whole words past the end). */
#pragma once
#include <string.h>
#ifdef __cplusplus
extern "C" {
#endif
static inline size_t asan_strlcpy(char* d, const char* s, size_t n) { size_t l = strlen(s); if (n) { size_t c = l < n - 1 ? l : n - 1; memmove(d, s, c); d[c] = 0; } return l; }
static inline size_t asan_strlcat(char* d, const char* s, size_t n) { size_t l = strnlen(d, n); return l == n ? l + strlen(s) : l + asan_strlcpy(d + l, s, n - l); }
#ifdef __cplusplus
}
#endif
#define strlcpy asan_strlcpy
#define strlcat asan_strlcat
