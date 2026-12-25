#include "../../../../MsgcoreUtils/stdafx.h"
#include "../../../../Msgcore/P2PmsgMgr.h"
#include "../../../../MsgcoreUtils/PrintJson.h"
#include "../../../../MsgcoreUtils/PrintXML.h"
#include "convert.h"

// Msgcore_c.h: a handle is the C++ object cast to void*.
static P2PmsgMgr& Mgr(void* mgr) { return *static_cast<P2PmsgMgr*>(mgr); }

static std::wstring Render(MsgPrint& printer, void* mgr, int indent)
{
    printer.SetIndent(indent);
    printer.Render(Mgr(mgr));
    return printer.c_str();
}

static std::wstring Parse(MsgPrint& printer, void* mgr)
{
    printer.Parse(Mgr(mgr));
    std::wstring error = printer.GetError();
    if (!error.empty() && printer.GetErrorLine() > 0)
        error += L" (line " + std::to_wstring(printer.GetErrorLine()) + L")";
    return error;
}

std::wstring RenderText(void* mgr, Format format, int indent, bool rooted)
{
    if (format == Format::Xml) {
        PrintXML xml;
        return Render(xml, mgr, indent);
    }
    PrintJson json;
    json.SetRooted(rooted);
    return Render(json, mgr, indent);
}

std::wstring ParseText(void* mgr, Format format, const std::wstring& text, bool rooted)
{
    if (format == Format::Xml) {
        PrintXML xml(text.c_str());
        return Parse(xml, mgr);
    }
    PrintJson json(text.c_str());
    json.SetRooted(rooted);
    return Parse(json, mgr);
}

void SetRootName(void* mgr, const wchar_t* name)
{
    Mgr(mgr).r_name() = P3PmsgName(name);
}

bool DeclareNull(void* field, const wchar_t* name)
{
    try {
        static_cast<P3PmsgField*>(field)->DeclareItem(name, P3PmsgData(), TRUE);
        return true;
    } catch (...) {
        return false;
    }
}
