#!/bin/sh
# Build a static libcrypto in /opt/openssl, for build-linux.sh. The systems it builds on
# have an OpenSSL that is too old, or only a shared one. Keep the version in
# packages/targetcore/NOTICE the same.
set -eu
version=3.5.10
sha256=809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03
mkdir -p /tmp/openssl && cd /tmp/openssl
curl -fsSL --retry 5 -o openssl.tar.gz \
  "https://github.com/openssl/openssl/releases/download/openssl-$version/openssl-$version.tar.gz"
echo "$sha256  openssl.tar.gz" | sha256sum -c -
tar xzf openssl.tar.gz --strip-components=1
./Configure --prefix=/opt/openssl --libdir=lib -fPIC \
  no-shared no-tests no-apps no-docs no-dso no-module no-legacy no-autoload-config > /dev/null
make -s -j"$(nproc)" build_libs > /dev/null
make -s install_dev > /dev/null
