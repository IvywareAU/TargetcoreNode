// Node-API binding over Msgcore_c.h.
//
// JavaScript never holds a native field handle. Any mutation can move the heap, which
// invalidates live handles, so JavaScript holds an inode and every call resolves it
// again. Msgcore refuses the inode of a deleted node. Inode 0 stands for the root.
#include <napi.h>
#include <cmath>
#include <memory>
#include <string>
#include "../../../../Msgcore/Msgcore_c.h"
#include "convert.h"

namespace {

template <void (*Destroy)(void*)>
struct Closer { void operator()(void* h) const { if (h) Destroy(h); } };
using FieldPtr = std::unique_ptr<void, Closer<msgcore_field_destroy>>;
using ListPtr = std::unique_ptr<void, Closer<msgcore_list_destroy>>;
using VectPtr = std::unique_ptr<void, Closer<msgcore_vect_destroy>>;
using AttrPtr = std::unique_ptr<void, Closer<msgcore_attr_destroy>>;
using DescPtr = std::unique_ptr<void, Closer<msgcore_desc_destroy>>;
using CursPtr = std::unique_ptr<void, Closer<msgcore_curs_destroy>>;

// wchar_t is UTF-16 on Windows and UTF-32 elsewhere.
std::wstring ToWide(const Napi::Value& v)
{
    const std::u16string s = v.As<Napi::String>().Utf16Value();
    if (s.find(u'\0') != std::u16string::npos)
        throw Napi::TypeError::New(v.Env(), "Msgcore strings cannot contain a NUL character");
    std::wstring out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        char32_t c = s[i];
        if (sizeof(wchar_t) == 4 && c >= 0xD800 && c < 0xDC00 && i + 1 < s.size() &&
            s[i + 1] >= 0xDC00 && s[i + 1] < 0xE000)
            c = 0x10000 + ((c - 0xD800) << 10) + (s[++i] - 0xDC00);
        out.push_back(static_cast<wchar_t>(c));
    }
    return out;
}

Napi::String FromWide(Napi::Env env, const wchar_t* w)
{
    std::u16string out;
    for (; w && *w; ++w) {
        char32_t c = static_cast<char32_t>(*w);
        if (c >= 0x10000) {
            c -= 0x10000;
            out.push_back(static_cast<char16_t>(0xD800 + (c >> 10)));
            out.push_back(static_cast<char16_t>(0xDC00 + (c & 0x3FF)));
        } else {
            out.push_back(static_cast<char16_t>(c));
        }
    }
    return Napi::String::New(env, out);
}

bool IsInt(unsigned char t) { return t >= MSGCORE_DATA_INT08 && t <= MSGCORE_DATA_UINT64; }

Napi::Value ReadField(Napi::Env env, void* f)
{
    const unsigned char type = msgcore_field_get_data_type(f);
    if (type == MSGCORE_DATA_NULL || msgcore_field_is_null(f)) return env.Null();
    if (type == MSGCORE_DATA_BOOL) return Napi::Boolean::New(env, msgcore_field_get_bool(f) != 0);
    if (IsInt(type)) {
        long long value = 0;
        int isUnsigned = 0;
        if (!msgcore_field_get_int_any(f, &value, &isUnsigned))
            throw Napi::Error::New(env, "Msgcore could not read an integer field");
        if (type == MSGCORE_DATA_INT64) return Napi::BigInt::New(env, static_cast<int64_t>(value));
        if (type == MSGCORE_DATA_UINT64) return Napi::BigInt::New(env, static_cast<uint64_t>(value));
        return Napi::Number::New(env, static_cast<double>(value));
    }
    if (type == MSGCORE_DATA_DOUBLE) return Napi::Number::New(env, msgcore_field_get_double(f));
    if (type == MSGCORE_DATA_FLOAT) return Napi::Number::New(env, msgcore_field_get_float(f));
    if (type == MSGCORE_DATA_WSTR16) return FromWide(env, msgcore_field_get_wstr(f));
    if (type == MSGCORE_DATA_GUID) return FromWide(env, msgcore_field_get_guid_str(f));
    int size = 0;
    if (const void* p = msgcore_field_get_blob(f, &size))
        return Napi::Buffer<uint8_t>::Copy(env, static_cast<const uint8_t*>(p), size);
    if (type >= MSGCORE_DATA_BLOB08 && type <= MSGCORE_DATA_BLOB32 && size == 0)
        return Napi::Buffer<uint8_t>::New(env, 0);
    throw Napi::TypeError::New(env, "Msgcore type " + std::to_string(type) +
                                    " has no JavaScript form in this version");
}

Napi::Value ReadList(Napi::Env env, void* list)
{
    const int count = msgcore_list_get_count(list);
    Napi::Array out = Napi::Array::New(env, count);
    for (int i = 0; i < count; ++i) {
        Napi::Value v;
        switch (const unsigned char type = msgcore_list_get_type_at(list, i)) {
        case MSGCORE_DATA_NULL:   v = env.Null(); break;
        case MSGCORE_DATA_BOOL:   v = Napi::Boolean::New(env, msgcore_list_get_bool_at(list, i) != 0); break;
        case MSGCORE_DATA_INT32:  v = Napi::Number::New(env, msgcore_list_get_int_at(list, i)); break;
        case MSGCORE_DATA_INT64:  v = Napi::BigInt::New(env, static_cast<int64_t>(msgcore_list_get_int64_at(list, i))); break;
        case MSGCORE_DATA_DOUBLE: v = Napi::Number::New(env, msgcore_list_get_double_at(list, i)); break;
        case MSGCORE_DATA_WSTR16: v = FromWide(env, msgcore_list_get_wstr_at(list, i)); break;
        default:
            throw Napi::TypeError::New(env, "Msgcore list element type " + std::to_string(type) +
                                            " has no JavaScript form in this version");
        }
        out.Set(static_cast<uint32_t>(i), v);
    }
    return out;
}

class Store : public Napi::ObjectWrap<Store> {
public:
    static Napi::Object Init(Napi::Env env, Napi::Object exports)
    {
        exports.Set("Store", DefineClass(env, "Store", {
            InstanceMethod<&Store::Guard<&Store::Load>>("load"),
            InstanceMethod<&Store::Guard<&Store::Save>>("save"),
            InstanceMethod<&Store::Guard<&Store::Rename>>("rename"),
            InstanceMethod<&Store::Guard<&Store::RootName>>("rootName"),
            InstanceMethod<&Store::Guard<&Store::Name>>("name"),
            InstanceMethod<&Store::Guard<&Store::Type>>("type"),
            InstanceMethod<&Store::Guard<&Store::Value>>("value"),
            InstanceMethod<&Store::Guard<&Store::Child>>("child"),
            InstanceMethod<&Store::Guard<&Store::Children>>("children"),
            InstanceMethod<&Store::Guard<&Store::List>>("list"),
            InstanceMethod<&Store::Guard<&Store::SetList>>("setList"),
            InstanceMethod<&Store::Guard<&Store::Set>>("set"),
            InstanceMethod<&Store::Guard<&Store::Delete>>("delete"),
            InstanceMethod<&Store::Guard<&Store::Attrs>>("attrs"),
            InstanceMethod<&Store::Guard<&Store::SetAttr>>("setAttr"),
            InstanceMethod<&Store::Guard<&Store::DeleteAttr>>("deleteAttr"),
            InstanceMethod<&Store::Guard<&Store::Render>>("render"),
            InstanceMethod<&Store::Guard<&Store::Parse>>("parse"),
            InstanceMethod<&Store::Close>("close"),
        }));
        return exports;
    }

    explicit Store(const Napi::CallbackInfo& info) : Napi::ObjectWrap<Store>(info)
    {
        m_mgr = msgcore_mgr_create();
        if (!m_mgr) throw Napi::Error::New(info.Env(), "Msgcore could not create a message");
    }
    ~Store() override { Destroy(); }

private:
    using Info = const Napi::CallbackInfo&;
    void* m_mgr = nullptr;

    void Destroy() { if (m_mgr) msgcore_mgr_destroy(m_mgr); m_mgr = nullptr; }
    void Close(Info) { Destroy(); }

    // Msgcore throws its own types. None of them may cross into Node.
    template <Napi::Value (Store::*Method)(Info)>
    Napi::Value Guard(Info info)
    {
        if (!m_mgr) throw Napi::Error::New(info.Env(), "The message is closed");
        try {
            return (this->*Method)(info);
        } catch (const Napi::Error&) {
            throw;
        } catch (const std::exception& e) {
            throw Napi::Error::New(info.Env(), e.what());
        } catch (...) {
            throw Napi::Error::New(info.Env(), "Msgcore refused the operation");
        }
    }

    // Argument 0 of every field method is an inode.
    FieldPtr Resolve(Info info)
    {
        bool lossless = false;
        const uint64_t inode = info[0].As<Napi::BigInt>().Uint64Value(&lossless);
        FieldPtr f(inode ? msgcore_mgr_inode2field(m_mgr, inode) : msgcore_mgr_root(m_mgr));
        if (!f) {
            Napi::Error e = Napi::Error::New(info.Env(), "The field no longer exists in this message");
            e.Set("code", "ERR_MSGCORE_STALE_FIELD");
            throw e;
        }
        return f;
    }

    static Napi::Value Inode(Napi::Env env, void* f)
    {
        const uint64_t inode = msgcore_field_get_inode(f);
        if (!inode) throw Napi::Error::New(env, "Msgcore gave no inode for the field");
        return Napi::BigInt::New(env, inode);
    }

    static Napi::Error Refused(Napi::Env env, const char* what, const Napi::Value& name)
    {
        return Napi::Error::New(env, std::string("Msgcore refused the ") + what + " \"" +
                                     name.As<Napi::String>().Utf8Value() + "\"");
    }

    Napi::Value Load(Info info)
    {
        return Napi::Boolean::New(info.Env(), msgcore_mgr_load(m_mgr, ToWide(info[0]).c_str()) != 0);
    }
    Napi::Value Save(Info info)
    {
        return Napi::Boolean::New(info.Env(), msgcore_mgr_save(m_mgr, ToWide(info[0]).c_str()) != 0);
    }
    Napi::Value Rename(Info info)
    {
        SetRootName(m_mgr, ToWide(info[0]).c_str());
        return info.Env().Undefined();
    }
    Napi::Value RootName(Info info) { return FromWide(info.Env(), msgcore_mgr_get_rootname(m_mgr)); }
    Napi::Value Name(Info info) { return FromWide(info.Env(), msgcore_field_get_name(Resolve(info).get())); }
    Napi::Value Type(Info info)
    {
        return Napi::Number::New(info.Env(), msgcore_field_get_data_type(Resolve(info).get()));
    }
    Napi::Value Value(Info info) { return ReadField(info.Env(), Resolve(info).get()); }

    // The inode of a child field, or undefined. Lists and vectors are not fields.
    Napi::Value Child(Info info)
    {
        FieldPtr f = Resolve(info);
        FieldPtr c(msgcore_field_child(f.get(), ToWide(info[1]).c_str()));
        return c ? Inode(info.Env(), c.get()) : info.Env().Undefined();
    }

    // [name, kind, inode] in stored order.
    Napi::Value Children(Info info)
    {
        Napi::Env env = info.Env();
        Napi::Array out = Napi::Array::New(env);
        FieldPtr f = Resolve(info);
        const int count = msgcore_field_child_count(f.get());
        if (!count) return out;
        DescPtr desc(msgcore_desc_from_field(f.get(), 0));
        CursPtr curs(msgcore_curs_from_desc(desc.get()));
        for (int i = 0; i < count; ++i) {
            if (!msgcore_curs_goto_index(curs.get(), i)) break;
            Napi::Array entry = Napi::Array::New(env, 3);
            entry.Set(0u, FromWide(env, msgcore_curs_get_name(curs.get())));
            const bool list = msgcore_curs_is_list(curs.get()) != 0;
            const bool vect = !list && msgcore_curs_is_vect(curs.get()) != 0;
            entry.Set(1u, Napi::String::New(env, list ? "list" : vect ? "vector" : "field"));
            if (!list && !vect) {
                FieldPtr c(msgcore_field_child_at(f.get(), i));
                if (!c) throw Napi::Error::New(env, "Msgcore could not open a child field");
                entry.Set(2u, Inode(env, c.get()));
            }
            out.Set(static_cast<uint32_t>(i), entry);
        }
        return out;
    }

    Napi::Value List(Info info)
    {
        Napi::Env env = info.Env();
        FieldPtr f = Resolve(info);
        const std::wstring name = ToWide(info[1]);
        if (ListPtr list{msgcore_field_select_list(f.get(), name.c_str())}) return ReadList(env, list.get());
        if (VectPtr vect{msgcore_field_select_vect(f.get(), name.c_str())})
            throw Napi::TypeError::New(env, "Vectors have no JavaScript form in this version; use toJSONText()");
        return env.Undefined();
    }

    // Replaces the child. lib/index.js has already checked every element.
    Napi::Value SetList(Info info)
    {
        Napi::Env env = info.Env();
        FieldPtr f = Resolve(info);
        const std::wstring name = ToWide(info[1]);
        const Napi::Array items = info[2].As<Napi::Array>();
        msgcore_field_delete_item(f.get(), name.c_str());
        ListPtr list(msgcore_field_declare_list(f.get(), name.c_str()));
        if (!list) throw Refused(env, "list", info[1]);
        for (uint32_t i = 0; i < items.Length(); ++i) {
            // Adding can move the heap, so take the list again for each element.
            list.reset(msgcore_field_select_list(f.get(), name.c_str()));
            const Napi::Value v = items.Get(i);
            if (v.IsBoolean()) msgcore_list_add_tail_bool(list.get(), v.As<Napi::Boolean>() ? 1 : 0);
            else if (v.IsBigInt()) {
                bool lossless = false;
                msgcore_list_add_tail_int64(list.get(), v.As<Napi::BigInt>().Int64Value(&lossless));
            } else if (v.IsNumber()) {
                const double d = v.As<Napi::Number>().DoubleValue();
                const bool isInt = d >= -2147483648.0 && d <= 2147483647.0 && std::floor(d) == d &&
                                   !(d == 0 && std::signbit(d));
                if (isInt) msgcore_list_add_tail_int(list.get(), static_cast<int>(d));
                else msgcore_list_add_tail_double(list.get(), d);
            } else msgcore_list_add_tail_wstr(list.get(), ToWide(v).c_str());
        }
        list.reset(msgcore_field_select_list(f.get(), name.c_str()));
        if (msgcore_list_get_count(list.get()) != static_cast<int>(items.Length()))
            throw Refused(env, "contents of list", info[1]);
        return env.Undefined();
    }

    static void* Declare(void* f, const wchar_t* name, const Napi::Value& v, int type)
    {
        if (type == MSGCORE_DATA_BOOL) return msgcore_field_declare_bool(f, name, v.As<Napi::Boolean>() ? 1 : 0, 1);
        if (type == MSGCORE_DATA_DOUBLE) return msgcore_field_declare_double(f, name, v.As<Napi::Number>().DoubleValue(), 1);
        if (type == MSGCORE_DATA_WSTR16) return msgcore_field_declare_wstr(f, name, ToWide(v).c_str(), 1);
        if (type == MSGCORE_DATA_GUID) return msgcore_field_declare_guid_str(f, name, ToWide(v).c_str(), 1);
        if (type == MSGCORE_DATA_BLOB16) {
            const auto b = v.As<Napi::Uint8Array>();
            static const uint8_t none = 0;
            return msgcore_field_declare_blob(f, name, b.ByteLength() ? b.Data() : &none, static_cast<int>(b.ByteLength()), 1);
        }
        bool lossless = false;
        const long long n = v.As<Napi::BigInt>().Int64Value(&lossless);   // the bits, for uint64
        return msgcore_field_declare_int_typed(f, name, n, static_cast<unsigned char>(type), 1);
    }

    // set(inode, name, value, type) -> inode of the child
    Napi::Value Set(Info info)
    {
        Napi::Env env = info.Env();
        FieldPtr f = Resolve(info);
        const std::wstring name = ToWide(info[1]);
        const int type = info[3].As<Napi::Number>().Int32Value();
        // A list or vector under this name is replaced; a field is updated in place.
        if (ListPtr list{msgcore_field_select_list(f.get(), name.c_str())}) {
            list.reset();
            msgcore_field_delete_item(f.get(), name.c_str());
        } else if (VectPtr vect{msgcore_field_select_vect(f.get(), name.c_str())}) {
            vect.reset();
            msgcore_field_delete_item(f.get(), name.c_str());
        }
        if (type == MSGCORE_DATA_NULL) {
            if (!DeclareNull(f.get(), name.c_str())) throw Refused(env, "field", info[1]);
        } else {
            FieldPtr declared(Declare(f.get(), name.c_str(), info[2], type));
            if (!declared) throw Refused(env, "field", info[1]);
        }
        FieldPtr c(msgcore_field_child(f.get(), name.c_str()));
        if (!c) throw Refused(env, "field", info[1]);
        return Inode(env, c.get());
    }

    Napi::Value Delete(Info info)
    {
        FieldPtr f = Resolve(info);
        return Napi::Boolean::New(info.Env(), msgcore_field_delete_item(f.get(), ToWide(info[1]).c_str()) != 0);
    }

    // [[name, value], ...]
    Napi::Value Attrs(Info info)
    {
        Napi::Env env = info.Env();
        Napi::Array out = Napi::Array::New(env);
        FieldPtr f = Resolve(info);
        if (!msgcore_field_is_attributed(f.get())) return out;
        AttrPtr attr(msgcore_attr_from_field(f.get(), 0));
        const int count = msgcore_attr_get_count(attr.get());
        CursPtr curs(msgcore_curs_from_attr(attr.get()));
        for (int i = 0; i < count && msgcore_curs_goto_index(curs.get(), i); ++i) {
            Napi::Array entry = Napi::Array::New(env, 2);
            entry.Set(0u, FromWide(env, msgcore_curs_get_name(curs.get())));
            FieldPtr a(msgcore_curs_get_field(curs.get()));
            if (!a) throw Napi::TypeError::New(env, "List and vector attributes have no JavaScript form in this version");
            entry.Set(1u, ReadField(env, a.get()));
            out.Set(static_cast<uint32_t>(i), entry);
        }
        return out;
    }

    Napi::Value SetAttr(Info info)
    {
        Napi::Env env = info.Env();
        FieldPtr f = Resolve(info);
        const std::wstring name = ToWide(info[1]);
        AttrPtr attr(msgcore_attr_from_field(f.get(), 1));
        // The C API declares three attribute types. Delete first so a type change is exact.
        if (msgcore_attr_exists(attr.get(), name.c_str())) msgcore_attr_delete(attr.get(), name.c_str());
        attr.reset(msgcore_attr_from_field(f.get(), 1));
        const int type = info[3].As<Napi::Number>().Int32Value();
        FieldPtr a(type == MSGCORE_DATA_WSTR16
                       ? msgcore_attr_declare_wstr(attr.get(), name.c_str(), ToWide(info[2]).c_str(), 1)
                   : type == MSGCORE_DATA_DOUBLE
                       ? msgcore_attr_declare_double(attr.get(), name.c_str(), info[2].As<Napi::Number>().DoubleValue(), 1)
                       : msgcore_attr_declare_int(attr.get(), name.c_str(), info[2].As<Napi::Number>().Int32Value(), 1));
        if (!a) throw Refused(env, "attribute", info[1]);
        return env.Undefined();
    }

    Napi::Value DeleteAttr(Info info)
    {
        FieldPtr f = Resolve(info);
        if (!msgcore_field_is_attributed(f.get())) return Napi::Boolean::New(info.Env(), false);
        AttrPtr attr(msgcore_attr_from_field(f.get(), 0));
        const std::wstring name = ToWide(info[1]);
        const bool found = msgcore_attr_exists(attr.get(), name.c_str()) != 0;
        if (found) msgcore_attr_delete(attr.get(), name.c_str());
        return Napi::Boolean::New(info.Env(), found);
    }

    static Format FormatOf(const Napi::Value& v)
    {
        return v.As<Napi::String>().Utf8Value() == "xml" ? Format::Xml : Format::Json;
    }
    // render(format, indent, rooted) -> text
    Napi::Value Render(Info info)
    {
        return FromWide(info.Env(), RenderText(m_mgr, FormatOf(info[0]), info[1].As<Napi::Number>().Int32Value(),
                                               info[2].As<Napi::Boolean>()).c_str());
    }
    // parse(format, text, rooted) -> error text, empty on success
    Napi::Value Parse(Info info)
    {
        return FromWide(info.Env(), ParseText(m_mgr, FormatOf(info[0]), ToWide(info[1]),
                                              info[2].As<Napi::Boolean>()).c_str());
    }
};

Napi::Object Init(Napi::Env env, Napi::Object exports)
{
    exports.Set("version", Napi::String::New(env, MSGCORE_VERSION_STRING));
    return Store::Init(env, exports);
}

}  // namespace

NODE_API_MODULE(msgcore, Init)
