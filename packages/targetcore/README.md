# @ivyware/targetcore

Not implemented yet. Planned as the second release, after `@ivyware/msgcore` 1.0.

- Binds `Targetcore_c.h`: hubs, messages, TCP connections and named pipes. The `_u8` functions keep strings portable.
- Hub sinks run on native pump threads. Each one must reach JavaScript through a Node-API thread-safe function, and copy its strings and data before the sink returns.
- `@ivyware/msgcore` links its own static copy of Msgcore, so a native Msgcore handle must not cross between the two addons. Settle how message bodies are passed before writing this binding.
