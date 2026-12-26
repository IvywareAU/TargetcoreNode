#include "body.h"
#include "Msgcore_c.h"
#include "Targetcore_c.h"
#include <cmath>
#include <memory>

namespace {

template <void (*Destroy)(void*)>
struct Closer { void operator()(void* h) const { if (h) Destroy(h); } };
using FieldPtr = std::unique_ptr<void, Closer<msgcore_field_destroy>>;
using ListPtr = std::unique_ptr<void, Closer<msgcore_list_destroy>>;
using AttrPtr = std::unique_ptr<void, Closer<msgcore_attr_destroy>>;
using DescPtr = std::unique_ptr<void, Closer<msgcore_desc_destroy>>;
using CursPtr = std::unique_ptr<void, Closer<msgcore_curs_destroy>>;

std::string Text(const char* s) { return s ? s : ""; }

// ── Reading ────────────────────────────────────────────────────────────────

void ReadValue(void* f, Body& out)
{
    const int type = out.type = msgcore_field_get_data_type(f);
    if (type == MSGCORE_DATA_NULL || msgcore_field_is_null(f)) {
        out.type = MSGCORE_DATA_NULL;
    } else if (type == MSGCORE_DATA_BOOL) {
        out.value = msgcore_field_get_bool(f) != 0;
    } else if (type >= MSGCORE_DATA_INT08 && type <= MSGCORE_DATA_UINT64) {
        long long n = 0;
        int isUnsigned = 0;
        if (!msgcore_field_get_int_any(f, &n, &isUnsigned)) out.type = Body::UNSUPPORTED;
        else if (type == MSGCORE_DATA_INT64) out.value = static_cast<int64_t>(n);
        else if (type == MSGCORE_DATA_UINT64) out.value = static_cast<uint64_t>(n);
        else out.value = static_cast<double>(n);
    } else if (type == MSGCORE_DATA_DOUBLE) {
        out.value = msgcore_field_get_double(f);
    } else if (type == MSGCORE_DATA_FLOAT) {
        out.value = msgcore_field_get_float(f);
    } else if (type == MSGCORE_DATA_WSTR16) {
        out.value = Text(msgcore_field_get_wstr_u8(f));
    } else if (type == MSGCORE_DATA_GUID) {
        out.value = Text(msgcore_field_get_guid_str_u8(f));
    } else {
        int size = 0;
        const auto* p = static_cast<const uint8_t*>(msgcore_field_get_blob(f, &size));
        if (p || (type >= MSGCORE_DATA_BLOB08 && type <= MSGCORE_DATA_BLOB32))
            out.value = p ? std::vector<uint8_t>(p, p + size) : std::vector<uint8_t>();
        else
            out.type = Body::UNSUPPORTED;
    }
}

void ReadList(void* list, Body& out)
{
    out.type = Body::LIST;
    const int count = msgcore_list_get_count(list);
    for (int i = 0; i < count; ++i) {
        switch (msgcore_list_get_type_at(list, i)) {
        case MSGCORE_DATA_NULL:   out.items.emplace_back(); break;
        case MSGCORE_DATA_BOOL:   out.items.emplace_back(msgcore_list_get_bool_at(list, i) != 0); break;
        case MSGCORE_DATA_INT32:  out.items.emplace_back(static_cast<double>(msgcore_list_get_int_at(list, i))); break;
        case MSGCORE_DATA_INT64:  out.items.emplace_back(static_cast<int64_t>(msgcore_list_get_int64_at(list, i))); break;
        case MSGCORE_DATA_DOUBLE: out.items.emplace_back(msgcore_list_get_double_at(list, i)); break;
        case MSGCORE_DATA_WSTR16: out.items.emplace_back(Text(msgcore_list_get_wstr_at_u8(list, i))); break;
        default: out.type = Body::UNSUPPORTED; return;
        }
    }
}

void ReadNode(void* f, Body& out)
{
    ReadValue(f, out);
    if (msgcore_field_is_attributed(f)) {
        AttrPtr attr(msgcore_attr_from_field(f, 0));
        CursPtr curs(msgcore_curs_from_attr(attr.get()));
        const int count = msgcore_attr_get_count(attr.get());
        for (int i = 0; i < count && msgcore_curs_goto_index(curs.get(), i); ++i) {
            Body a;
            a.name = Text(msgcore_curs_get_name_u8(curs.get()));
            if (FieldPtr value{msgcore_curs_get_field(curs.get())}) ReadValue(value.get(), a);
            else a.type = Body::UNSUPPORTED;
            out.attributes.push_back(std::move(a));
        }
    }
    const int count = msgcore_field_child_count(f);
    if (!count) return;
    DescPtr desc(msgcore_desc_from_field(f, 0));
    CursPtr curs(msgcore_curs_from_desc(desc.get()));
    for (int i = 0; i < count && msgcore_curs_goto_index(curs.get(), i); ++i) {
        Body child;
        child.name = Text(msgcore_curs_get_name_u8(curs.get()));
        if (msgcore_curs_is_list(curs.get())) {
            if (ListPtr list{msgcore_field_select_list_u8(f, child.name.c_str())}) ReadList(list.get(), child);
            else child.type = Body::UNSUPPORTED;
        } else if (FieldPtr c{msgcore_field_child_at(f, i)}) {
            ReadNode(c.get(), child);
        } else {
            child.type = Body::UNSUPPORTED;     // a vector
        }
        out.children.push_back(std::move(child));
    }
}

Napi::Value ValueToJs(Napi::Env env, const Body::Value& value)
{
    if (const auto* b = std::get_if<bool>(&value)) return Napi::Boolean::New(env, *b);
    if (const auto* d = std::get_if<double>(&value)) return Napi::Number::New(env, *d);
    if (const auto* i = std::get_if<int64_t>(&value)) return Napi::BigInt::New(env, *i);
    if (const auto* u = std::get_if<uint64_t>(&value)) return Napi::BigInt::New(env, *u);
    if (const auto* s = std::get_if<std::string>(&value)) return Napi::String::New(env, *s);
    if (const auto* v = std::get_if<std::vector<uint8_t>>(&value))
        return Napi::Buffer<uint8_t>::Copy(env, v->data(), v->size());
    return env.Null();
}

template <class T, class F>
Napi::Array ArrayOf(Napi::Env env, const std::vector<T>& from, F convert)
{
    Napi::Array out = Napi::Array::New(env, from.size());
    for (size_t i = 0; i < from.size(); ++i) out.Set(static_cast<uint32_t>(i), convert(env, from[i]));
    return out;
}

// ── Writing ────────────────────────────────────────────────────────────────

// Any write can move the message's heap and invalidate every handle into it, so a node
// is found again from the root, by position, for each write.
using Path = std::vector<int>;

FieldPtr Resolve(void* message, const Path& path)
{
    FieldPtr f(p2peermsg_body(message));
    for (const int i : path) if (f) f.reset(msgcore_field_child_at(f.get(), i));
    return f;
}

struct Writer {
    Napi::Env env;
    void* message;

    [[noreturn]] void Refuse(const std::string& name) const
    {
        TooLarge(env, "The message body is too large, at \"" + name + "\"");
    }

    void* Append(void* f, const char* name, int type, const Napi::Value& v) const
    {
        switch (type) {
        case MSGCORE_DATA_NULL:   return msgcore_field_append_null_u8(f, name);
        case MSGCORE_DATA_BOOL:   return msgcore_field_append_bool_u8(f, name, v.As<Napi::Boolean>() ? 1 : 0);
        case MSGCORE_DATA_FLOAT:
        case MSGCORE_DATA_DOUBLE: return msgcore_field_append_double_u8(f, name, v.As<Napi::Number>().DoubleValue());
        case MSGCORE_DATA_WSTR16: return msgcore_field_append_wstr_u8(f, name, v.As<Napi::String>().Utf8Value().c_str());
        case MSGCORE_DATA_GUID:   return msgcore_field_declare_guid_str_u8(f, name, v.As<Napi::String>().Utf8Value().c_str(), 1);
        }
        if (v.IsTypedArray()) {
            const auto b = v.As<Napi::Uint8Array>();
            static const uint8_t none = 0;
            return msgcore_field_append_blob_u8(f, name, b.ByteLength() ? b.Data() : &none, static_cast<int>(b.ByteLength()));
        }
        bool lossless = false;
        const long long n = v.IsBigInt() ? v.As<Napi::BigInt>().Int64Value(&lossless) : v.As<Napi::Number>().Int64Value();
        return msgcore_field_append_int_typed_u8(f, name, n, static_cast<unsigned char>(type));
    }

    void List(const Path& path, const std::string& name, const Napi::Array& items) const
    {
        ListPtr list(msgcore_field_declare_list_u8(Resolve(message, path).get(), name.c_str()));
        for (uint32_t i = 0; list && i < items.Length(); ++i) {
            list.reset();
            FieldPtr f = Resolve(message, path);
            list.reset(msgcore_field_select_list_u8(f.get(), name.c_str()));
            const Napi::Value v = items.Get(i);
            if (v.IsBoolean()) msgcore_list_add_tail_bool(list.get(), v.As<Napi::Boolean>() ? 1 : 0);
            else if (v.IsBigInt()) {
                bool lossless = false;
                msgcore_list_add_tail_int64(list.get(), v.As<Napi::BigInt>().Int64Value(&lossless));
            } else if (v.IsString()) {
                msgcore_list_add_tail_wstr_u8(list.get(), v.As<Napi::String>().Utf8Value().c_str());
            } else {
                const double d = v.As<Napi::Number>().DoubleValue();
                // As @ivyware/msgcore chooses: whole numbers in the 32-bit range are int32.
                if (d >= -2147483648.0 && d <= 2147483647.0 && std::floor(d) == d && !(d == 0 && std::signbit(d)))
                    msgcore_list_add_tail_int(list.get(), static_cast<int>(d));
                else msgcore_list_add_tail_double(list.get(), d);
            }
        }
        list.reset(msgcore_field_select_list_u8(Resolve(message, path).get(), name.c_str()));
        if (!list || msgcore_list_get_count(list.get()) != static_cast<int>(items.Length())) Refuse(name);
    }

    // The contents of a node that exists already: its attributes and children.
    void Contents(Path& path, const std::string& name, const Napi::Array& node) const
    {
        const auto attributes = node.Get(3u).As<Napi::Array>();
        for (uint32_t i = 0; i < attributes.Length(); ++i) {
            const auto a = attributes.Get(i).As<Napi::Array>();
            const std::string key = a.Get(0u).As<Napi::String>();
            const Napi::Value v = a.Get(2u);
            FieldPtr f = Resolve(message, path);
            AttrPtr attr(f ? msgcore_attr_from_field(f.get(), 1) : nullptr);
            FieldPtr done(!attr ? nullptr
                : v.IsString() ? msgcore_attr_declare_wstr_u8(attr.get(), key.c_str(), v.As<Napi::String>().Utf8Value().c_str(), 1)
                : a.Get(1u).As<Napi::Number>().Int32Value() == MSGCORE_DATA_DOUBLE
                    ? msgcore_attr_declare_double_u8(attr.get(), key.c_str(), v.As<Napi::Number>().DoubleValue(), 1)
                    : msgcore_attr_declare_int_u8(attr.get(), key.c_str(), v.As<Napi::Number>().Int32Value(), 1));
            if (!done) Refuse(name);
        }
        const auto children = node.Get(4u).As<Napi::Array>();
        for (uint32_t i = 0; i < children.Length(); ++i) {
            const auto child = children.Get(i).As<Napi::Array>();
            const std::string key = child.Get(0u).As<Napi::String>();
            const int type = child.Get(1u).As<Napi::Number>().Int32Value();
            if (type == Body::LIST) {
                List(path, key, child.Get(2u).As<Napi::Array>());
                continue;
            }
            FieldPtr f = Resolve(message, path);
            if (!f || !FieldPtr(Append(f.get(), key.c_str(), type, child.Get(2u)))) Refuse(key);
            path.push_back(static_cast<int>(i));
            Contents(path, key, child);
            path.pop_back();
        }
    }
};

}  // namespace

Body ReadBody(void* message)
{
    Body out;
    if (FieldPtr f{p2peermsg_body(message)}) ReadNode(f.get(), out);
    return out;
}

Napi::Value BodyToJs(Napi::Env env, const Body& body)
{
    Napi::Array out = Napi::Array::New(env, 5);
    out.Set(0u, Napi::String::New(env, body.name));
    out.Set(1u, Napi::Number::New(env, body.type));
    out.Set(2u, body.type == Body::LIST ? ArrayOf(env, body.items, ValueToJs) : ValueToJs(env, body.value));
    out.Set(3u, ArrayOf(env, body.attributes, BodyToJs));
    out.Set(4u, ArrayOf(env, body.children, BodyToJs));
    return out;
}

void WriteBody(Napi::Env env, void* message, const Napi::Array& node)
{
    Path path;
    Writer{env, message}.Contents(path, node.Get(0u).As<Napi::String>(), node);
}

void TooLarge(Napi::Env env, const std::string& text)
{
    Napi::Error e = Napi::RangeError::New(env, text);
    e.Set("code", "ERR_TARGETCORE_TOO_LARGE");
    throw e;
}
