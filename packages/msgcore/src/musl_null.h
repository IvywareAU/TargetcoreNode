/* musl defines NULL as nullptr, and Msgcore compares integers with NULL. Include every
   musl header that defines it, so that none can define it again, then restore GCC's own
   __null, which is what glibc uses. */
#ifdef __cplusplus
#include <locale.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <wchar.h>
#undef NULL
#define NULL __null
#endif
