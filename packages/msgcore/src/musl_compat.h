/* Included ahead of every C++ file in a musl build. Covers two places where Msgcore relies
   on glibc behaviour. */
#ifdef __cplusplus

/* 1. musl defines NULL as nullptr, and Msgcore compares integers with NULL. Include every
   musl header that defines it, so that none can define it again, then restore GCC's own
   __null, which is what glibc uses. */
#include <locale.h>
#include <stdarg.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <wchar.h>
#include <cwchar>
#undef NULL
#define NULL __null

/* 2. musl's wide printf converts text through the locale, and Node.js runs in the C locale,
   where any character above 127 fails. Msgcore builds file paths this way. Switch this
   thread, and only for the call, because the locale belongs to the host program. */
inline int msgcore_vswprintf(wchar_t *s, size_t n, const wchar_t *format, va_list args)
{
    static const locale_t utf8 = newlocale(LC_CTYPE_MASK, "C.UTF-8", (locale_t)0);
    const locale_t before = utf8 ? uselocale(utf8) : (locale_t)0;
    const int written = vswprintf(s, n, format, args);
    if (before) uselocale(before);
    return written;
}
#define vswprintf msgcore_vswprintf

#endif
