// Conversions that need the Msgcore C++ API. addon.cpp uses only the flat C API;
// this header keeps the Msgcore C++ headers out of it.
#pragma once
#include <string>

enum class Format { Json, Xml };

// Render a whole store as text.
std::wstring RenderText(void* mgr, Format format, int indent, bool rooted);

// Replace a store with a parsed document. Returns an empty string on success, or
// the reason. A document that fails to parse leaves the store as it was.
std::wstring ParseText(void* mgr, Format format, const std::wstring& text, bool rooted);

// Rename the root node. msgcore_mgr_rename is not this: it renames the file on disk.
void SetRootName(void* mgr, const wchar_t* name);

// Create or update a child with no value of its own.
bool DeclareNull(void* field, const wchar_t* name);
