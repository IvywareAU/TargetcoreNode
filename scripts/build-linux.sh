#!/bin/sh
# Build and test the Linux binaries inside a container, so that they run on older systems
# than the build machine. Run from the directory that holds all the checkouts:
#   TargetcoreNode/scripts/build-linux.sh glibc|musl
set -eu
libc=$1
work=$(pwd)
steps='sh /work/TargetcoreNode/scripts/build-openssl.sh
  export OPENSSL_ROOT_DIR=/opt/openssl
  cd /work/TargetcoreNode && npm ci && npm run build && npm test && npm run prebuild-binary'
case $libc in
  glibc)
    # glibc 2.28 is the oldest that the official Node.js builds support.
    node_dir=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")
    docker run --rm -v "$work:/work" -v "$node_dir:/opt/node:ro" \
      "quay.io/pypa/manylinux_2_28_$(uname -m)" \
      bash -ec "export PATH=\$PATH:/opt/node/bin; cmake --version; g++ --version
        dnf install -yq perl-IPC-Cmd perl-Time-Piece; $steps" ;;
  musl)
    docker run --rm -v "$work:/work" node:24-alpine \
      sh -ec "apk add --no-cache bash build-base cmake curl linux-headers perl; $steps" ;;
  *) echo "Use glibc or musl" >&2; exit 2 ;;
esac
